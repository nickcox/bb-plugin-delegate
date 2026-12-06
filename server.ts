// bb-plugin-delegate – backend entry.
//
// Stores the settings the delegate skill uses (provider, model, reasoning,
// fix passes, landing and splitting) at three levels: all projects (plugin
// settings), one project (plugin key-value storage) and one thread (the
// thread's plugin metadata). The UI reads and changes them over RPC; the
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
  DELEGATION_VALUES,
  LAND_VALUES,
  REVIEW_VALUES,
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
   * filled in from the thread. Null when no thread is known.
   */
  profiles: z
    .object({
      implement: profileViewSchema,
      investigate: profileViewSchema,
      review: profileViewSchema,
    })
    .nullable(),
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

const PROJECT_KEY_PREFIX = "project:";
/** Key inside this plugin's thread metadata namespace. */
const THREAD_METADATA_KEY = "settings";

type Target = { threadId?: string; projectId?: string };

export default async function plugin(bb: BbPluginApi) {
  type NameKey =
    | "provider"
    | "model"
    | "reasoning"
    | "investigateProvider"
    | "investigateModel"
    | "investigateReasoning"
    | "reviewProvider"
    | "reviewModel"
    | "reviewReasoning";
  const nameSetting = (key: NameKey, label: string) => ({
    type: "string" as const,
    label,
    description: "Leave empty to use the supervisor thread's own.",
    default: DEFAULT_SETTINGS[key],
    experimental_schema: settingsSchema.shape[key],
  });

  const globalSettings = bb.settings.define({
    delegation: {
      type: "select",
      label: "Delegate by default",
      options: [...DELEGATION_VALUES],
      experimental_optionLabels: {
        off: "Off",
        prefer: "Prefer delegating investigation and implementation",
        strict: "Always; the supervisor never changes project files",
      },
      default: DEFAULT_SETTINGS.delegation,
    },
    provider: {
      type: "string",
      label: "Implementer provider",
      description: "Leave empty to use the supervisor thread's own.",
      default: DEFAULT_SETTINGS.provider,
      experimental_schema: settingsSchema.shape.provider,
    },
    model: {
      type: "string",
      label: "Implementer model",
      description: "Leave empty to use the supervisor thread's own.",
      default: DEFAULT_SETTINGS.model,
      experimental_schema: settingsSchema.shape.model,
    },
    reasoning: {
      type: "string",
      label: "Implementer reasoning level",
      description: "Leave empty to use the supervisor thread's own.",
      default: DEFAULT_SETTINGS.reasoning,
      experimental_schema: settingsSchema.shape.reasoning,
    },
    passes: {
      type: "number",
      label: "Most fix passes per task before asking you",
      default: DEFAULT_SETTINGS.passes,
      experimental_schema: settingsSchema.shape.passes,
    },
    land: {
      type: "select",
      label: "What to do with accepted work",
      options: [...LAND_VALUES],
      experimental_optionLabels: {
        none: "Leave the branch",
        ff: "Fast-forward the base branch",
        pr: "Open a pull request",
      },
      default: DEFAULT_SETTINGS.land,
    },
    split: {
      type: "select",
      label: "Divide work into several tasks",
      options: [...SPLIT_VALUES],
      experimental_optionLabels: {
        auto: "When parts are separate",
        off: "Never",
      },
      default: DEFAULT_SETTINGS.split,
    },
    parallel: {
      type: "number",
      label: "Most child threads running at once",
      default: DEFAULT_SETTINGS.parallel,
      experimental_schema: settingsSchema.shape.parallel,
    },
    investigateProvider: nameSetting("investigateProvider", "Investigator provider"),
    investigateModel: nameSetting("investigateModel", "Investigator model"),
    investigateReasoning: nameSetting(
      "investigateReasoning",
      "Investigator reasoning level",
    ),
    review: {
      type: "select",
      label: "Independent review",
      options: [...REVIEW_VALUES],
      experimental_optionLabels: {
        auto: "When the supervisor judges a change risky",
        supervisor: "Never; the supervisor reviews alone",
        independent: "For every implementation task",
      },
      default: DEFAULT_SETTINGS.review,
    },
    reviewProvider: nameSetting("reviewProvider", "Independent reviewer provider"),
    reviewModel: nameSetting("reviewModel", "Independent reviewer model"),
    reviewReasoning: nameSetting(
      "reviewReasoning",
      "Independent reviewer reasoning level",
    ),
  });

  // configure() runs synchronously, so the values it needs for all projects
  // and for each project are kept in memory and updated on every change.
  let globalCache: DelegateSettings = DEFAULT_SETTINGS;
  const projectCache = new Map<string, Overrides>();

  async function readGlobal(): Promise<DelegateSettings> {
    // A stored value that no longer validates falls back to the default for
    // that key only.
    globalCache = {
      ...DEFAULT_SETTINGS,
      ...readOverrides(await globalSettings.get()),
    };
    return globalCache;
  }

  async function readProject(projectId: string | null): Promise<Overrides> {
    if (projectId === null) return {};
    const overrides = readOverrides(
      await bb.storage.kv.get(PROJECT_KEY_PREFIX + projectId),
    );
    projectCache.set(projectId, overrides);
    return overrides;
  }

  await readGlobal();
  for (const key of await bb.storage.kv.list(PROJECT_KEY_PREFIX)) {
    await readProject(key.slice(PROJECT_KEY_PREFIX.length));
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
  ): Promise<SettingsView["profiles"]> {
    if (threadId === null) return null;
    let own: { provider: string; model: string; reasoning: string } | null = null;
    const ownProfile = async () => {
      if (own === null) {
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
      return own;
    };
    const profile = async (role: ProfileRole) => {
      const keys = PROFILE_KEYS[role];
      if (!isSameAsThread(values, role)) {
        return {
          provider: values[keys.provider] as string,
          model: values[keys.model] as string,
          reasoning:
            (values[keys.reasoning] as string) || (await ownProfile()).reasoning,
          sameAsThread: false,
        };
      }
      return { ...(await ownProfile()), sameAsThread: true };
    };
    return {
      implement: await profile("implement"),
      investigate: await profile("investigate"),
      review: await profile("review"),
    };
  }

  async function view(target: Target): Promise<SettingsView> {
    const { threadId, projectId } = await resolveTarget(target);
    const levels = {
      global: await readGlobal(),
      project: await readProject(projectId),
      thread: await readThread(threadId),
    };
    const resolved = resolveSettings(levels);
    return {
      projectId,
      threadId,
      ...resolved,
      levels,
      summary: summariseSettings(resolved.values),
      profiles: await resolveProfiles(threadId, resolved.values),
    };
  }

  async function update(
    target: Target,
    level: Level,
    change: { set: Overrides; unset: readonly SettingKey[] },
  ): Promise<SettingsView> {
    const { threadId, projectId } = await resolveTarget(target);
    if (level === "global") {
      // The value for all projects is never empty, so removing it restores
      // the plugin's default.
      const patch: Record<string, unknown> = { ...change.set };
      for (const key of change.unset) patch[key] = null;
      await globalSettings.experimental_set(
        patch as Parameters<typeof globalSettings.experimental_set>[0],
      );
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

  // Changes made on the Settings page reach open thread rows too.
  globalSettings.onChange(() => {
    void readGlobal();
    bb.realtime.publish(SETTINGS_CHANGED, { level: "global" });
  });

  // Ask top-level threads to delegate by default. Implementer threads (which
  // have a parent) and side chats do their own work, so they get no policy.
  bb.agents.configure((context) => {
    const isSupervisor =
      context.thread.parentThreadId === null && context.origin.kind !== "fork";
    if (!isSupervisor) return { tools: [], skills: ["delegate"] };
    const { values } = resolveSettings({
      global: globalCache,
      project: projectCache.get(context.project.id) ?? {},
      thread: readOverrides(context.pluginMetadata[THREAD_METADATA_KEY]),
    });
    const instructions = delegationInstructions(values.delegation);
    return {
      tools: [],
      skills: ["delegate"],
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

  function formatView(settingsView: SettingsView): string {
    const width = Math.max(...SETTING_KEYS.map((key) => key.length));
    return SETTING_KEYS.map(
      (key) =>
        `${key.padEnd(width)}  ${String(settingsView.values[key])}  (${LEVEL_LABELS[settingsView.sources[key]]})`,
    ).join("\n");
  }

  const reply = (settingsView: SettingsView, json: boolean) => ({
    exitCode: 0,
    stdout: json ? JSON.stringify(settingsView) : formatView(settingsView),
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
            { name: "value", description: "The new value", required: true },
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
            return reply(
              await update(target, options.level, {
                set: parsed.value,
                unset: [],
              }),
              options.json,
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
