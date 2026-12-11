// bb-plugin-delegate – backend entry.
//
// Stores the settings the delegate skill uses at three levels: all projects and one
// project (plugin key-value storage), and one thread (the thread's plugin
// metadata). The UI reads and changes them over RPC; the
// supervisor agent reads them with `bb delegate settings`.
import {
  PluginCliError,
  cliCommand,
  defineCli,
  defineRpcContract,
  type BbPluginApi,
} from "@get-bb/plugin-sdk";
import { z } from "zod";
import {
  DEFAULT_SETTINGS,
  PROFILE_KEYS,
  delegationInstructions,
  isSameAsThread,
  type ProfileRole,
  LEVEL_LABELS,
  SETTING_KEYS,
  SPLIT_VALUES,
  applyOverrides,
  isSettingKey,
  overridesSchema,
  parseSettingValue,
  readOverrides,
  resolveSettings,
  settingsSchema,
  summariseSettings,
  type DelegateSettings,
  type Level,
  type Overrides,
  type SettingKey,
} from "./settings.ts";

const levelSchema = z.enum(["global", "project", "thread"]);
const settingKeySchema = z.enum(SETTING_KEYS);
const targetSchema = z.object({
  threadId: z.string().min(1).optional(),
  projectId: z.string().min(1).optional(),
});

const profileViewSchema = z.object({
  provider: z.string(),
  model: z.string(),
  reasoning: z.string(),
  /** True when the profile uses the thread's own provider and model. */
  sameAsThread: z.boolean(),
  issue: z.string().nullable(),
});
const profileIssuesSchema = z.object({
  implement: z.string().nullable(),
  investigate: z.string().nullable(),
  review: z.string().nullable(),
});
const settingsViewSchema = z.object({
  projectId: z.string().nullable(),
  threadId: z.string().nullable(),
  values: settingsSchema,
  sources: z.record(settingKeySchema, levelSchema),
  levels: z.object({
    global: settingsSchema,
    project: overridesSchema,
    thread: overridesSchema,
  }),
  summary: z.string(),
  /**
   * The provider, model and reasoning each role uses, with empty profiles
   * filled in from the thread when there is one.
   */
  profiles: z.object({
    implement: profileViewSchema,
    investigate: profileViewSchema,
    review: profileViewSchema,
  }),
  /** Issues for each form level, without applying any higher overrides. */
  profileIssues: z.record(levelSchema, profileIssuesSchema),
});
export type SettingsView = z.infer<typeof settingsViewSchema>;

export const rpcContract = defineRpcContract({
  settings_get: { input: targetSchema, output: settingsViewSchema },
  settings_update: {
    input: targetSchema.extend({
      level: levelSchema,
      set: overridesSchema.default({}),
      unset: z.array(settingKeySchema).default([]),
    }),
    output: settingsViewSchema,
  },
  project_overrides_list: {
    input: z.null(),
    output: z.object({
      projects: z.array(
        z.object({
          projectId: z.string(),
          name: z.string(),
          overrides: overridesSchema,
        }),
      ),
    }),
  },
});

/** Realtime channel the UI listens on after any settings change. */
export const SETTINGS_CHANGED = "settings-changed";

const GLOBAL_KEY = "global";
const PROJECT_KEY_PREFIX = "project:";
const PROFILE_ROLES = Object.keys(PROFILE_KEYS) as ProfileRole[];
/** Key inside this plugin's thread metadata namespace. */
const THREAD_METADATA_KEY = "settings";

type Target = { threadId?: string; projectId?: string };

export default async function plugin(bb: BbPluginApi) {
  // configure() runs synchronously, so the values it needs for all projects
  // and for each project are kept in memory and updated on every change.
  let globalOverrides = readOverrides(await bb.storage.kv.get(GLOBAL_KEY));
  const globalValues = () => ({ ...DEFAULT_SETTINGS, ...globalOverrides });
  let globalWrite = Promise.resolve();
  const projectCache = new Map<string, Overrides>();

  async function readProject(projectId: string | null): Promise<Overrides> {
    if (projectId === null) return {};
    const overrides = readOverrides(
      await bb.storage.kv.get(PROJECT_KEY_PREFIX + projectId),
    );
    projectCache.set(projectId, overrides);
    return overrides;
  }

  for (const key of await bb.storage.kv.list(PROJECT_KEY_PREFIX)) {
    await readProject(key.slice(PROJECT_KEY_PREFIX.length));
  }

  type ModelCatalogue = Set<string> | "unknown" | null;
  const modelCatalogues = new Map<string, ModelCatalogue>();
  const modelRefreshes = new Map<string, Promise<void>>();
  const catalogueAbort = new AbortController();
  bb.onDispose(() => catalogueAbort.abort());

  async function loadModels(providerId: string): Promise<ModelCatalogue> {
    try {
      const { providers, models, selectedOnlyModels, modelLoadError } =
        await bb.sdk.providers.models({ providerId, signal: catalogueAbort.signal });
      const provider = providers.find(({ id }) => id === providerId);
      if (provider === undefined) {
        // A disabled provider may be absent from the model response but is
        // still listed in the provider directory.
        const directory = await bb.sdk.providers.catalog();
        return directory.some(({ id }) => id === providerId) ? null : "unknown";
      }
      if (!provider.available || modelLoadError !== null) return null;
      return new Set([...models, ...selectedOnlyModels].map(({ model }) => model));
    } catch {
      return null;
    }
  }

  function refreshModels(settings: DelegateSettings[]) {
    const providers = new Set(settings.flatMap((values) =>
      PROFILE_ROLES.map((role) => values[PROFILE_KEYS[role].provider]),
    ));
    providers.delete("");
    return Promise.all([...providers].map((providerId) => {
      const pending = modelRefreshes.get(providerId);
      if (pending !== undefined) return pending;
      const refresh = loadModels(providerId).then((catalogue) => {
        modelCatalogues.set(providerId, catalogue);
        modelRefreshes.delete(providerId);
      });
      modelRefreshes.set(providerId, refresh);
      return refresh;
    }));
  }

  // BB does not expose its model catalogue signal to server plugins. Refresh
  // the saved providers at startup and on each settings read instead.
  const initialGlobal = globalValues();
  void refreshModels([
    initialGlobal,
    ...[...projectCache.values()].map((project) => ({ ...initialGlobal, ...project })),
  ]);

  function profileIssues(values: DelegateSettings): z.infer<typeof profileIssuesSchema> {
    function issue(role: ProfileRole) {
      if (isSameAsThread(values, role)) return null;
      const keys = PROFILE_KEYS[role];
      const provider = values[keys.provider];
      const model = values[keys.model];
      if (provider === "" || model === "" || values[keys.reasoning] === "") {
        return "Choose a provider, model and reasoning level, or use the thread's own profile.";
      }
      const catalogue = modelCatalogues.get(provider);
      if (catalogue === "unknown") {
        return `Unknown provider "${provider}". Choose a provider from the picker.`;
      }
      if (catalogue && !catalogue.has(model)) {
        return `"${model}" isn't offered by "${provider}". Choose a model from the picker.`;
      }
      return null;
    }
    return {
      implement: issue("implement"),
      investigate: issue("investigate"),
      review: issue("review"),
    };
  }

  async function readThread(threadId: string | null): Promise<Overrides> {
    if (threadId === null) return {};
    const metadata = await bb.sdk.threads.getPluginMetadata({ threadId });
    return readOverrides(metadata?.[THREAD_METADATA_KEY]);
  }

  /** Fill in the project from the thread when only the thread is known. */
  async function resolveTarget(
    target: Target,
  ): Promise<{ threadId: string | null; projectId: string | null }> {
    const threadId = target.threadId ?? null;
    let projectId = target.projectId ?? null;
    if (projectId === null && threadId !== null) {
      projectId = (await bb.sdk.threads.get({ threadId })).projectId;
    }
    return { threadId, projectId };
  }

  /** Fill empty profiles from the thread's own provider, model and reasoning. */
  async function resolveProfiles(
    threadId: string | null,
    values: DelegateSettings,
    issues: z.infer<typeof profileIssuesSchema>,
  ): Promise<SettingsView["profiles"]> {
    let own: { provider: string; model: string; reasoning: string } | null = null;
    if (threadId !== null && PROFILE_ROLES.some((role) => isSameAsThread(values, role))) {
      const [thread, options] = await Promise.all([
        bb.sdk.threads.get({ threadId }),
        bb.sdk.threads.defaultExecutionOptions({ threadId }),
      ]);
      own = {
        provider: thread.providerId,
        model: options?.model ?? "",
        reasoning: options?.reasoningLevel ?? "",
      };
    }
    function profile(role: ProfileRole) {
      const keys = PROFILE_KEYS[role];
      const sameAsThread = isSameAsThread(values, role);
      return {
        ...(sameAsThread && own !== null ? own : {
          provider: values[keys.provider],
          model: values[keys.model],
          reasoning: values[keys.reasoning],
        }),
        sameAsThread,
        issue: issues[role],
      };
    }
    return {
      implement: profile("implement"),
      investigate: profile("investigate"),
      review: profile("review"),
    };
  }

  async function view(target: Target): Promise<SettingsView> {
    const { threadId, projectId } = await resolveTarget(target);
    const levels = {
      global: globalValues(),
      project: await readProject(projectId),
      thread: await readThread(threadId),
    };
    const resolved = resolveSettings(levels);
    const projectValues = { ...levels.global, ...levels.project };
    await refreshModels([levels.global, projectValues, resolved.values]);
    const issues = {
      global: profileIssues(levels.global),
      project: profileIssues(projectValues),
      thread: profileIssues(resolved.values),
    };
    return {
      projectId,
      threadId,
      ...resolved,
      levels,
      summary: summariseSettings(resolved.values),
      profiles: await resolveProfiles(threadId, resolved.values, issues.thread),
      profileIssues: issues,
    };
  }

  async function update(
    target: Target,
    level: Level,
    change: { set: Overrides; unset: readonly SettingKey[] },
  ): Promise<SettingsView> {
    const { threadId, projectId } = await resolveTarget(target);
    if (level === "global") {
      // Apply each patch to the latest saved values, even when writes overlap.
      const write = globalWrite.then(async () => {
        const next = applyOverrides(globalOverrides, change);
        if (Object.keys(next).length === 0) await bb.storage.kv.delete(GLOBAL_KEY);
        else await bb.storage.kv.set(GLOBAL_KEY, next);
        globalOverrides = next;
      });
      globalWrite = write.catch(() => {});
      await write;
    } else if (level === "project") {
      if (projectId === null) throw new Error("No project to change.");
      const key = PROJECT_KEY_PREFIX + projectId;
      const next = applyOverrides(await readProject(projectId), change);
      if (Object.keys(next).length === 0) await bb.storage.kv.delete(key);
      else await bb.storage.kv.set(key, next);
      projectCache.set(projectId, next);
    } else {
      if (threadId === null) throw new Error("No thread to change.");
      const next = applyOverrides(await readThread(threadId), change);
      await bb.sdk.threads.updatePluginMetadata({
        threadId,
        set: { [THREAD_METADATA_KEY]: next },
      });
    }
    bb.realtime.publish(SETTINGS_CHANGED, { level });
    return view({
      threadId: threadId ?? undefined,
      projectId: projectId ?? undefined,
    });
  }

  // Ask top-level threads to delegate by default. Implementer threads (which
  // have a parent) and side chats do their own work, so they get no policy.
  bb.agents.configure((context) => {
    const isSupervisor =
      context.thread.parentThreadId === null && context.origin.kind !== "fork";
    if (!isSupervisor) return { tools: [], skills: ["delegate"] };
    const { values } = resolveSettings({
      global: globalValues(),
      project: projectCache.get(context.project.id) ?? {},
      thread: readOverrides(context.pluginMetadata[THREAD_METADATA_KEY]),
    });
    const instructions = delegationInstructions(values.delegation);
    return {
      tools: [],
      skills: ["delegate", "catch-up"],
      ...(instructions === null ? {} : { instructions }),
    };
  });

  bb.rpc.register(rpcContract, {
    settings_get: (target) => view(target),
    settings_update: ({ level, set, unset, ...target }) =>
      update(target, level, { set, unset }),
    project_overrides_list: async () => {
      const keys = await bb.storage.kv.list(PROJECT_KEY_PREFIX);
      const projects = await bb.sdk.projects.list();
      const names = new Map(
        projects.map((project) => [project.id, project.name]),
      );
      const rows = await Promise.all(
        keys.map(async (key) => {
          const projectId = key.slice(PROJECT_KEY_PREFIX.length);
          return {
            projectId,
            name: names.get(projectId) ?? projectId,
            overrides: await readProject(projectId),
          };
        }),
      );
      return {
        projects: rows
          .filter((row) => Object.keys(row.overrides).length > 0)
          .sort((a, b) => a.name.localeCompare(b.name)),
      };
    },
  });

  const targetOptions = {
    thread: {
      type: "string",
      placeholder: "thread-id",
      description: "Thread to use (default: the thread running the command)",
    },
    project: {
      type: "string",
      placeholder: "project-id",
      description:
        "Project to use (default: the thread's project, or the current project)",
    },
    json: { type: "boolean", description: "Emit machine-readable JSON" },
  } as const;

  const levelOption = (description: string) =>
    ({
      type: "enum",
      values: ["thread", "project", "global"],
      required: true,
      description,
    }) as const;

  const keyPositional = {
    name: "key",
    description: `One of: ${SETTING_KEYS.join(", ")}`,
    required: true,
  } as const;

  /** `--project` alone means the project, not the calling thread. */
  function cliTarget(
    options: { thread?: string; project?: string },
    ctx: { threadId?: string; projectId?: string },
  ): Target {
    const threadId =
      options.thread ?? (options.project === undefined ? ctx.threadId : undefined);
    const projectId =
      options.project ?? (threadId === undefined ? ctx.projectId : undefined);
    return { threadId, projectId };
  }

  function requireKey(key: string): SettingKey {
    if (isSettingKey(key)) return key;
    throw new PluginCliError(`Unknown setting "${key}".`, {
      code: "unknown_setting",
      hint: `Settings: ${SETTING_KEYS.join(", ")}`,
    });
  }

  function requireLevelTarget(level: Level, target: Target) {
    if (level === "thread" && target.threadId === undefined) {
      throw new PluginCliError("No thread to change.", {
        code: "missing_thread",
        hint: "Run this from a thread, or add --thread <thread-id>.",
      });
    }
    if (
      level === "project" &&
      target.threadId === undefined &&
      target.projectId === undefined
    ) {
      throw new PluginCliError("No project to change.", {
        code: "missing_project",
        hint: "Run this from a thread, or add --project <project-id>.",
      });
    }
  }

  async function checkProvider(provider: string) {
    const directory = await bb.sdk.providers.catalog().catch(() => null);
    if (directory === null) {
      throw new PluginCliError(`Could not check provider "${provider}". Try again.`, {
        code: "provider_directory_unavailable",
      });
    }
    if (!directory.some(({ id }) => id === provider)) {
      throw new PluginCliError(`Unknown provider "${provider}".`, {
        code: "unknown_provider",
        hint: "Choose a provider from the Delegate settings picker.",
      });
    }
  }

  function formatView(settingsView: SettingsView, changedLevel?: Level): string {
    const width = Math.max(...SETTING_KEYS.map((key) => key.length));
    const lines = SETTING_KEYS.map(
      (key) =>
        `${key.padEnd(width)}  ${String(settingsView.values[key])}  (${LEVEL_LABELS[settingsView.sources[key]]})`,
    );
    for (const role of PROFILE_ROLES) {
      const { issue } = settingsView.profiles[role];
      if (issue !== null) lines.push(`Warning (${role}): ${issue}`);
      if (changedLevel === undefined) continue;
      const savedIssue = settingsView.profileIssues[changedLevel][role];
      if (savedIssue !== null && savedIssue !== issue) {
        lines.push(`Warning (${role}, ${LEVEL_LABELS[changedLevel]}): ${savedIssue}`);
      }
    }
    return lines.join("\n");
  }

  const reply = (settingsView: SettingsView, json: boolean, changedLevel?: Level) => ({
    exitCode: 0,
    stdout: json ? JSON.stringify(settingsView) : formatView(settingsView, changedLevel),
  });

  bb.cli.register(
    defineCli({
      name: "delegate",
      summary: "Read and change the settings the delegate skill uses",
      description:
        "A value set for one thread takes precedence over one set for its project, which takes precedence over the value for all projects.",
      commands: {
        settings: cliCommand({
          summary: "Show the settings that apply to a thread or project",
          options: targetOptions,
          async run({ options }, ctx) {
            return reply(await view(cliTarget(options, ctx)), options.json);
          },
        }),
        set: cliCommand({
          summary: "Change one setting for a thread, a project or all projects",
          positionals: [
            keyPositional,
            {
              name: "value",
              description: "The new value (for trackerGuide, a path resolved in the supervisor's repository)",
              required: true,
            },
          ],
          options: {
            ...targetOptions,
            level: levelOption(
              "thread: this thread only; project: every thread in the project; global: all projects",
            ),
          },
          async run({ options, positionals }, ctx) {
            const key = requireKey(positionals.key);
            const parsed = parseSettingValue(key, positionals.value);
            if (!parsed.ok) {
              throw new PluginCliError(parsed.error, { code: "invalid_value" });
            }
            const target = cliTarget(options, ctx);
            requireLevelTarget(options.level, target);
            const provider = parsed.value[key];
            if (
              typeof provider === "string" && provider !== "" &&
              PROFILE_ROLES.some((role) => PROFILE_KEYS[role].provider === key)
            ) {
              await checkProvider(provider);
            }
            return reply(
              await update(target, options.level, {
                set: parsed.value,
                unset: [],
              }),
              options.json,
              options.level,
            );
          },
        }),
        unset: cliCommand({
          summary:
            "Remove a thread or project setting so the level below applies, or restore the default for all projects",
          positionals: [keyPositional],
          options: {
            ...targetOptions,
            level: levelOption("Which level to remove the value from"),
          },
          async run({ options, positionals }, ctx) {
            const key = requireKey(positionals.key);
            const target = cliTarget(options, ctx);
            requireLevelTarget(options.level, target);
            return reply(
              await update(target, options.level, { set: {}, unset: [key] }),
              options.json,
            );
          },
        }),
      },
    }),
  );
}
