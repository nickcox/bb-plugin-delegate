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
import { changesInput, changesOutput, readChanges } from "./changes.ts";
import { hostContract } from "./taskmd-contract.ts";
import { discoverTasks, discoveryInput } from "./task-discovery.ts";
import { discoverySchema } from "./task-results.ts";
import {
  DEFAULT_SETTINGS,
  DEFAULT_TEAMS,
  teamsSchema,
  storedTeamsSchema,
  teamNameSchema,
  profileOverridesSchema,
  splitSettings,
  type Teams,
  type Team,
  PROFILE_KEYS,
  delegationInstructions,
  resolveProfile,
  type ProfileRole,
  LEVEL_LABELS,
  SETTING_KEYS,
  applyOverrides,
  isProfileKey,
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
  document: z.string().nullable(),
  investigate: z.string().nullable(),
  review: z.string().nullable(),
});
const teamId = z.string().min(1);
const teamChange = z.discriminatedUnion("action", [
  z.object({ action: z.literal("save"), name: teamNameSchema }).strict(),
  z.object({ action: z.literal("rename"), id: teamId, name: teamNameSchema }).strict(),
  z.object({ action: z.literal("delete"), id: teamId, confirm: z.literal(true), replacement: teamId.optional() }).strict(),
  z.object({ action: z.literal("edit"), id: teamId, set: profileOverridesSchema, unset: z.array(settingKeySchema.refine(isProfileKey)) }).strict(),
]);
export type TeamChange = z.infer<typeof teamChange>;
const settingsViewSchema = z.object({
  teams: z.array(z.object({ id: teamId, name: teamNameSchema })),
  selections: z.object({ global: teamId, project: teamId.nullable(), thread: teamId.nullable() }),
  teamId: teamId.optional(),
  preview: z.object({ values: settingsSchema, issues: profileIssuesSchema }).optional(),
  projectValues: settingsSchema,
  projectId: z.string().nullable(),
  threadId: z.string().nullable(),
  environmentId: z.string().nullable(),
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
    document: profileViewSchema,
    investigate: profileViewSchema,
    review: profileViewSchema,
  }),
  /** Issues for each form level, without applying any higher overrides. */
  profileIssues: z.record(levelSchema, profileIssuesSchema),
});
export type SettingsView = z.infer<typeof settingsViewSchema>;

export const rpcContract = defineRpcContract({
  changes: { input: changesInput, output: changesOutput },
  settings_get: { input: targetSchema.extend({ previewId: teamId.optional() }).strict(), output: settingsViewSchema },
  team_update: { input: teamChange, output: z.object({ id: teamId }) },
  task_discover: {
    input: discoveryInput,
    output: discoverySchema,
  },
  profile_pick: {
    input: targetSchema.extend({
      expectedEnvironmentId: z.string().nullable().optional(),
      provider: z.string().min(1), model: z.string().min(1), reasoning: z.string(),
    }),
    output: profileViewSchema,
  },
  settings_update: {
    input: targetSchema.extend({
      level: levelSchema,
      selection: teamId.nullable().optional(),
      expectedGlobal: teamId.optional(),
      set: overridesSchema.default({}),
      unset: z.array(settingKeySchema).default([]),
    }).strict(),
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
          team: z.string().optional(),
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
  async function readGlobal() {
    const stored = await bb.storage.kv.get<{ teams?: unknown }>(GLOBAL_KEY);
    const teams = stored?.teams === undefined ? DEFAULT_TEAMS : storedTeamsSchema.parse(stored.teams);
    const { behaviour } = splitSettings(readOverrides(stored));
    return { teams, behaviour };
  }
  let global = await readGlobal();
  const globalValues = () => ({ ...DEFAULT_SETTINGS, ...global.behaviour });

  async function saveGlobal(teams: Teams, behaviour: Overrides) {
    const stored = teams === DEFAULT_TEAMS ? behaviour : { ...behaviour, teams: teamsSchema.parse(teams) };
    if (Object.keys(stored).length === 0) await bb.storage.kv.delete(GLOBAL_KEY);
    else await bb.storage.kv.set(GLOBAL_KEY, stored);
    global = { teams, behaviour };
  }

  function requireTeam(teams: Teams, id: string) {
    const team = teams.items.find(item => item.id === id);
    if (!team) throw new PluginCliError("The selected team no longer exists.", { code: "unknown_team" });
    return team;
  }

  function namedTeam(name: string) {
    const team = global.teams.items.find(item => item.name.toLowerCase() === name.trim().toLowerCase());
    if (!team) throw new PluginCliError(`Unknown team "${name}".`, { code: "unknown_team" });
    return team;
  }
  const writes = new Map<string, Promise<unknown>>();

  // Lookups may finish out of order. Wait for the previous write even if
  // this lookup fails, so later saves cannot overtake it.
  async function serialise<T>(key: string, lookup: () => Promise<T>, save: (target: T) => Promise<void>) {
    const target = Promise.resolve().then(lookup);
    const write = Promise.allSettled([writes.get(key), target]).then(async ([, result]) => {
      if (result.status === "rejected") throw result.reason;
      await save(result.value);
      return result.value;
    });
    writes.set(key, write);
    try {
      return await write;
    } finally {
      if (writes.get(key) === write) writes.delete(key);
    }
  }
  const projectCache = new Map<string, Overrides>();

  function localSettings(stored: unknown, teams: Teams) {
    const data = stored as { profiles?: unknown; generation?: unknown; teamId?: unknown } | null;
    const { behaviour } = splitSettings(readOverrides(stored));
    const { profiles } = splitSettings(readOverrides(data?.profiles));
    const team = teams.items.length > 1 && data?.generation === teams.generation
      ? teams.items.find(item => item.id === data.teamId) : undefined;
    return { overrides: { ...behaviour, ...profiles }, team };
  }

  async function readProject(projectId: string | null, teams = global.teams) {
    return localSettings(projectId && await bb.storage.kv.get(PROJECT_KEY_PREFIX + projectId), teams);
  }

  for (const key of await bb.storage.kv.list(PROJECT_KEY_PREFIX)) {
    const id = key.slice(PROJECT_KEY_PREFIX.length);
    projectCache.set(id, (await readProject(id)).overrides);
  }

  type Scope = { environmentId: string } | { projectId?: string };
  type Models = Awaited<ReturnType<typeof bb.sdk.providers.models>>;
  type ModelCatalogue = Models["models"] | "unknown" | "unavailable" | null;
  const modelRefreshes = new Map<string, Promise<ModelCatalogue>>();
  const catalogueAbort = new AbortController();
  bb.onDispose(() => catalogueAbort.abort());

  async function loadModels(providerId: string, scope: Scope): Promise<ModelCatalogue> {
    try {
      const { providers, models, selectedOnlyModels, modelLoadError } =
        await bb.sdk.providers.models({ ...scope, providerId, signal: catalogueAbort.signal });
      if (modelLoadError?.providerId === providerId &&
          ["missing_executable", "provider_unavailable"].includes(modelLoadError.code)) {
        return "unavailable";
      }
      const provider = providers.find(({ id }) => id === providerId);
      if (provider) {
        if (provider.available === false) return "unavailable";
        if (!modelLoadError) return [...models, ...selectedOnlyModels];
      }
    } catch {
      // A provider missing from this workspace may also reject model discovery.
    }
    const directory = await bb.sdk.providers.catalog().catch(() => null);
    const entry = directory?.find(({ id }) => id === providerId);
    if (directory && !entry) return "unknown";
    if (entry?.enabled === false) return "unavailable";
    // The directory's availability is local to the default host. The SDK can
    // route list() to an environment, but not to a project alone.
    if ("environmentId" in scope) {
      const providers = await bb.sdk.providers.list({ ...scope, signal: catalogueAbort.signal })
        .catch(() => null);
      const scoped = providers?.find(({ id }) => id === providerId);
      return scoped?.available === false ? "unavailable" : null;
    }
    if (scope.projectId) return null;
    return entry?.available === false ? "unavailable" : null;
  }

  // Share only concurrent requests for the same workspace and provider.
  function refreshModels(provider: string, scope: Scope) {
    const key = JSON.stringify([scope, provider]);
    const pending = modelRefreshes.get(key);
    if (pending) return pending;
    const refresh = loadModels(provider, scope).finally(() => modelRefreshes.delete(key));
    modelRefreshes.set(key, refresh);
    return refresh;
  }

  type SpawnScope = { signal: AbortSignal } & ({ environmentId: string } | { hostId: string; projectId: string });

  // providers.models has no selectedModel option in the pinned SDK. A spawn
  // needs a fresh answer for this exact selection, not a picker catalogue.
  async function discoverSelected(providerId: string, selectedModel: string, scope: SpawnScope) {
    const result = await bb.sdk.system.executionOptions({
      ...scope, providerId, selectedModel, preferCached: false,
    });
    if (result.modelLoadError || !result.providers.find(({ id }) => id === providerId)?.available) {
      const destination = "environmentId" in scope ? scope.environmentId : scope.hostId;
      throw new PluginCliError(`Cannot verify ${providerId}/${selectedModel} on ${destination}.`, {
        code: "discovery_failed",
      });
    }
    return [...result.selectedOnlyModels, ...result.models];
  }

  async function checkProfile(resolved: ReturnType<typeof resolveProfile>, scope: Scope | SpawnScope) {
    const { inheritedReasoning, ...profile } = resolved;
    const { provider, model, reasoning, sameAsThread } = profile;
    const result = (issue: string | null) => ({ ...profile, issue });
    const incomplete = sameAsThread
      ? "Could not resolve the thread's own profile. Choose a provider, model and reasoning level."
      : "Choose a provider, model and reasoning level, or use the thread's own profile.";
    if (!provider || !model) return result(incomplete);
    const catalogue = "signal" in scope
      ? await discoverSelected(provider, model, scope)
      : await refreshModels(provider, scope);
    const unverified = `${incomplete} Could not confirm that this model has no selectable reasoning levels.`;
    if (catalogue === null) return result(reasoning ? null : unverified);
    if (catalogue === "unknown") {
      return result(`Unknown provider "${provider}". Choose a provider from the picker.`);
    }
    if (catalogue === "unavailable") return result(`Provider "${provider}" is unavailable.`);
    const match = catalogue.find((entry) => entry.model === model);
    if (!match) return result(`"${model}" isn't offered by "${provider}". Choose a model from the picker.`);
    const choices = match.supportedReasoningEfforts;
    if ("signal" in scope && (match.reasoningDiscovery !== "known" || !Array.isArray(choices))) {
      const destination = "environmentId" in scope ? scope.environmentId : scope.hostId;
      return result(`Could not verify reasoning levels for ${provider}/${model} on ${destination}.`);
    }
    if (match.reasoningDiscovery === "known" && choices?.length === 0) {
      // ACP supplies a default even when the model has no reasoning selector.
      if (inheritedReasoning) return { ...profile, reasoning: "", issue: null };
      return result(reasoning ? `"${model}" has no selectable reasoning levels. Clear the reasoning level.` : null);
    }
    if (!reasoning) return result(match.reasoningDiscovery === "known" && choices?.length ? incomplete : unverified);
    if (match.reasoningDiscovery !== "unknown" && choices?.length &&
        !choices.some((choice) => choice.reasoningEffort === reasoning)) {
      return result(`Reasoning level "${reasoning}" isn't offered by "${provider}" for "${model}".`);
    }
    return result(null);
  }

  async function readThread(threadId: string | null, teams = global.teams) {
    const metadata = threadId ? await bb.sdk.threads.getPluginMetadata({ threadId }) : null;
    return localSettings(metadata?.[THREAD_METADATA_KEY], teams);
  }

  async function resolveTarget(target: Target) {
    const threadId = target.threadId ?? null;
    const thread = threadId === null ? null : await bb.sdk.threads.get({ threadId });
    if (thread && target.projectId !== undefined && target.projectId !== thread.projectId) {
      throw new Error(`Thread ${threadId} belongs to project ${thread.projectId}, not ${target.projectId}.`);
    }
    const projectId = thread?.projectId ?? target.projectId ?? null;
    const scope: Scope = thread?.environmentId
      ? { environmentId: thread.environmentId }
      : projectId ? { projectId } : {};
    const environmentId = "environmentId" in scope ? scope.environmentId : null;
    return { threadId, thread, projectId, scope, environmentId };
  }

  async function readSettings(target: Awaited<ReturnType<typeof resolveTarget>>, fresh = false) {
    const { threadId, thread, projectId } = target;
    const { teams, behaviour } = fresh ? await readGlobal() : global;
    const project = await readProject(projectId, teams);
    const local = await readThread(threadId, teams);
    const levels = {
      global: { ...DEFAULT_SETTINGS, ...behaviour, ...requireTeam(teams, teams.global).profiles },
      project: project.overrides,
      thread: local.overrides,
    };
    const selected = { project: project.team, thread: local.team };
    const resolved = resolveSettings(levels, selected);
    const options = threadId === null ? null :
      await bb.sdk.threads.defaultExecutionOptions({ threadId }).catch((error) => {
        if (fresh) throw error;
        return null;
      });
    const own = thread && {
      provider: thread.providerId,
      model: options?.model ?? "",
      reasoning: options?.reasoningLevel ?? "",
    };
    return { levels, resolved, own, teams, selected };
  }

  function runValues(values: DelegateSettings, team: Team) {
    return { ...DEFAULT_SETTINGS, ...splitSettings(values).behaviour, ...team.profiles };
  }

  async function view(
    target: Awaited<ReturnType<typeof resolveTarget>>,
    run: Overrides = {},
    previewId?: string,
  ): Promise<SettingsView> {
    const { threadId, thread, projectId, scope } = target;
    const { levels, resolved, own, teams, selected } = await readSettings(target);
    const projectValues = resolveSettings({ ...levels, thread: {} }, { project: selected.project }).values;
    const previewValues = previewId === undefined ? undefined : runValues(resolved.values, requireTeam(teams, previewId));
    async function profiles(values: DelegateSettings, overrides?: Overrides) {
      async function check(role: ProfileRole) {
        const profile = resolveProfile(values, role, own, overrides);
        // A project or global form has no supervisor thread to validate yet.
        if (profile.sameAsThread && !thread) {
          return { provider: "", model: "", reasoning: "", sameAsThread: true, issue: null };
        }
        return checkProfile(profile, scope);
      }
      const [implement, document, investigate, review] = await Promise.all([
        check("implement"), check("document"), check("investigate"), check("review"),
      ]);
      return { implement, document, investigate, review };
    }
    function issues({ implement, document, investigate, review }: SettingsView["profiles"]) {
      return { implement: implement.issue, document: document.issue, investigate: investigate.issue, review: review.issue };
    }
    const [globalProfiles, project, saved, effective] = await Promise.all([
      profiles(levels.global), profiles(projectValues), profiles(resolved.values),
      profiles(previewValues ?? resolved.values, run),
    ]);
    return {
      teams: teams.items.map(({ id, name }) => ({ id, name })),
      selections: { global: teams.global, project: selected.project?.id ?? null, thread: selected.thread?.id ?? null },
      ...(previewValues && { teamId: previewId, preview: { values: previewValues, issues: issues(effective) } }),
      projectValues,
      projectId,
      threadId,
      environmentId: target.environmentId,
      ...resolved,
      levels,
      summary: summariseSettings(resolved.values),
      profiles: effective,
      profileIssues: { global: issues(globalProfiles), project: issues(project), thread: issues(saved) },
    };
  }

  async function manage(change: TeamChange) {
    let id = change.action === "save" ? crypto.randomUUID() : change.id;
    await serialise("global", async () => null, async () => {
      const teams = structuredClone(global.teams);
      const team = requireTeam(teams, change.action === "save" ? teams.global : id);
      if ((change.action === "save" || change.action === "rename") && teams.items.some(item =>
        item.id !== id && item.name.toLowerCase() === change.name.toLowerCase())) {
        throw new PluginCliError("Choose a unique team name.", { code: "duplicate_team" });
      }
      switch (change.action) {
        case "save":
          teams.items.push({ id, name: change.name, profiles: { ...team.profiles } });
          break;
        case "rename":
          team.name = change.name;
          break;
        case "edit":
          team.profiles = applyOverrides(team.profiles, change);
          break;
        case "delete":
          if (teams.items.length === 1) throw new Error("Cannot delete the last team.");
          if (teams.global === id) {
            if (!change.replacement || change.replacement === id) throw new Error("Choose a replacement team.");
            teams.global = requireTeam(teams, change.replacement).id;
          } else if (change.replacement !== undefined) throw new Error("The global selection changed. Check it again.");
          teams.items = teams.items.filter(item => item.id !== id);
          if (teams.items.length === 1) teams.generation = crypto.randomUUID();
          id = teams.global;
      }
      await saveGlobal(teams, global.behaviour);
    });
    bb.realtime.publish(SETTINGS_CHANGED, { level: "global" });
    return { id };
  }

  async function update(
    target: Target,
    level: Level,
    change: { set: Overrides; unset: readonly SettingKey[]; selection?: string | null; expectedGlobal?: string },
    providerToCheck?: string,
  ): Promise<SettingsView> {
    async function lookup() {
      if (providerToCheck) await checkProvider(providerToCheck);
      return resolveTarget(target);
    }
    // A project can be named directly or inferred from any of its threads.
    const queue = level === "thread" ? `thread:${target.threadId}` : level;
    const resolvedTarget = await serialise(queue, lookup, async ({ threadId, projectId }) => {
      const { teams } = global;
      const { selection } = change;
      if (selection != null) requireTeam(teams, selection);
      if (level === "global") {
        if (selection === null) throw new Error("The global selection cannot inherit.");
        if (change.expectedGlobal !== undefined && change.expectedGlobal !== teams.global) {
          throw new Error("The global selection changed. Check the models again.");
        }
        const id = selection ?? teams.global;
        const team = requireTeam(teams, id);
        const { profiles, behaviour } = splitSettings(applyOverrides({ ...global.behaviour, ...team.profiles }, change));
        const editsModel = SETTING_KEYS.some(key => isProfileKey(key) && (change.set[key] !== undefined || change.unset.includes(key)));
        await saveGlobal(editsModel || selection ? {
          ...teams, global: id, items: teams.items.map(item => item.id === id ? { ...item, profiles } : item),
        } : teams, behaviour);
        return;
      }
      if (selection && teams.items.length === 1) throw new Error("With one team this level always inherits.");
      const current = level === "project" ? await readProject(projectId, teams) : await readThread(threadId, teams);
      const id = selection === undefined ? current.team?.id : selection;
      const next = applyOverrides(current.overrides, change);
      const { profiles, behaviour } = splitSettings(next);
      const stored = {
        ...behaviour,
        ...(Object.keys(profiles).length && { profiles }),
        ...(id && { teamId: id, generation: teams.generation }),
      };
      if (level === "project") {
        if (projectId === null) throw new Error("No project to change.");
        const key = PROJECT_KEY_PREFIX + projectId;
        if (Object.keys(stored).length === 0) await bb.storage.kv.delete(key);
        else await bb.storage.kv.set(key, stored);
        projectCache.set(projectId, next);
      } else {
        if (threadId === null) throw new Error("No thread to change.");
        await bb.sdk.threads.updatePluginMetadata({ threadId, set: { [THREAD_METADATA_KEY]: stored } });
      }
    });
    try {
      bb.realtime.publish(SETTINGS_CHANGED, { level });
      return await view(resolvedTarget);
    } catch (cause) {
      throw new Error("Settings saved, but the view could not be refreshed. Reload settings.", { cause });
    }
  }

  // Ask top-level threads to delegate by default. Implementer threads (which
  // have a parent) and side chats do their own work, so they get no policy.
  bb.agents.configure((context) => {
    if (context.thread.parentThreadId !== null) return { tools: [], skills: [] };
    if (context.origin.kind === "fork") return { tools: [], skills: ["delegate"] };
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

  const host = bb.hosts.experimental_client({ contract: hostContract });
  bb.rpc.register(rpcContract, {
    changes: (input, context) => readChanges(bb.sdk, input, context.experimental_signal),
    settings_get: async ({ previewId, ...target }) => view(await resolveTarget(target), {}, previewId),
    team_update: manage,
    task_discover: async (input, context) => {
      const { workspace, projectId } = input;
      const threadId = workspace.kind === "thread" ? workspace.threadId : null;
      const current = async () => {
        if (workspace.kind === "thread") {
          const thread = await bb.sdk.threads.get({ threadId: workspace.threadId, signal: context.experimental_signal });
          if (thread.projectId !== projectId || thread.environmentId !== workspace.environmentId) return false;
        }
        if (input.override) return true;
        const { values } = resolveSettings({
          global: globalValues(), project: (await readProject(projectId)).overrides, thread: (await readThread(threadId)).overrides,
        });
        return values.tracker === input.tracker;
      };
      return discoverTasks(bb.sdk, host, input, context.experimental_signal, current);
    },
    profile_pick: async ({ provider, model, reasoning, expectedEnvironmentId, ...target }) => {
      const { scope, environmentId } = await resolveTarget(target);
      if (expectedEnvironmentId !== undefined && expectedEnvironmentId !== environmentId) {
        throw new Error("The thread environment changed. Reopen the picker and try again.");
      }
      // The host picker can carry the last level across a model change. Treat
      // it as a default here only, never when validating explicit CLI values.
      return checkProfile({ provider, model, reasoning, sameAsThread: false, inheritedReasoning: true }, scope);
    },
    settings_update: ({ level, set, unset, selection, expectedGlobal, ...target }) =>
      update(target, level, { set, unset, selection, expectedGlobal }),
    project_overrides_list: async () => {
      const keys = await bb.storage.kv.list(PROJECT_KEY_PREFIX);
      const projects = await bb.sdk.projects.list();
      const names = new Map(
        projects.map((project) => [project.id, project.name]),
      );
      const rows = await Promise.all(
        keys.map(async (key) => {
          const projectId = key.slice(PROJECT_KEY_PREFIX.length);
          const { overrides, team } = await readProject(projectId);
          return {
            projectId,
            name: names.get(projectId) ?? projectId,
            overrides,
            ...(team && { team: team.name }),
          };
        }),
      );
      return {
        projects: rows
          .filter((row) => row.team || Object.keys(row.overrides).length > 0)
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
    description: `One of: team, ${SETTING_KEYS.join(", ")}`,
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
    if (settingsView.teams.length > 1) {
      const { global, project, thread } = settingsView.selections;
      const id = thread ?? project ?? global;
      lines.unshift(`Team: ${settingsView.teams.find(team => team.id === id)?.name}`);
    }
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

  function parseOverrides(pairs: string[], role?: ProfileRole): Overrides {
    const run: Overrides = {};
    for (const pair of pairs) {
      const separator = pair.indexOf("=");
      const key = pair.slice(0, separator);
      if (separator < 1 || !isSettingKey(key) || !isProfileKey(key) ||
          (role && !Object.values(PROFILE_KEYS[role]).some((allowed) => key === allowed))) {
        throw new PluginCliError(`Use --override <profile-key>=<value>${role ? ` for ${role}` : ""}.`, {
          code: "invalid_override",
        });
      }
      const parsed = parseSettingValue(key, pair.slice(separator + 1));
      if (!parsed.ok) throw new PluginCliError(parsed.error, { code: "invalid_value" });
      Object.assign(run, parsed.value);
    }
    return run;
  }

  function reply(settingsView: SettingsView, json: boolean, changedLevel?: Level) {
    if (!json) return { exitCode: 0, stdout: formatView(settingsView, changedLevel) };
    // The supervisor needs effective profiles, not extra copies of form values.
    const { projectValues, preview, teams, selections, ...settings } = settingsView;
    const output = teams.length === 1 ? settings : { ...settings, teams, selections };
    return { exitCode: 0, stdout: JSON.stringify(output) };
  }

  bb.cli.register(
    defineCli({
      name: "delegate",
      summary: "Manage Delegate settings and spawn child threads",
      description:
        "A value set for one thread takes precedence over one set for its project, which takes precedence over the value for all projects.",
      commands: {
        team: cliCommand({
          summary: "Save the current global profiles as a new team without selecting it",
          positionals: [
            { name: "action", required: true, description: "save" },
            { name: "name", required: true, description: "Unique team name" },
          ],
          options: { json: targetOptions.json },
          async run({ positionals, options }) {
            if (positionals.action !== "save") {
              throw new PluginCliError("Use team save <name>.", { code: "invalid_team" });
            }
            const name = teamNameSchema.safeParse(positionals.name);
            if (!name.success) throw new PluginCliError(name.error.issues[0].message, { code: "invalid_team" });
            const { id } = await manage({ action: "save", name: name.data });
            return { exitCode: 0, stdout: options.json ? JSON.stringify({ id, name: name.data }) : `Saved ${name.data}.` };
          },
        }),
        spawn: cliCommand({
          summary: "Spawn a child using this supervisor's current role profile (returns JSON)",
          options: {
            "team-id": { type: "string", description: "ID from an explicit one-run team preview" },
            role: { type: "enum", required: true, values: ["implement", "document", "investigate", "review"], description: "Child role" },
            title: { type: "string", required: true, description: "Child thread title" },
            prompt: { type: "string", required: true, description: "Brief text, not a filename" },
            project: { type: "string", repeatable: true, description: "One target project ID (defaults to the supervisor's project)" },
            environment: { type: "string", description: "Target project environment ID (implement and document require a ready bb-managed Git worktree)" },
            machine: { type: "string", description: "Machine ID for a new worktree" },
            "base-branch": { type: "string", description: "Base ref for a new worktree" },
            override: { type: "string", repeatable: true, description: "Explicit run-only role key=value" },
            "override-reason": { type: "string", description: "Why this run overrides the profile (required with --override)" },
            json: targetOptions.json,
          },
          async run({ options }, ctx) {
            const { role, title, prompt, environment: environmentId, machine, "base-branch": base } = options;
            const threadId = ctx.threadId;
            if (!threadId || !title.trim() || !prompt.trim()) {
              throw new PluginCliError("Spawn requires a supervisor thread, title and brief.", { code: "invalid_spawn" });
            }
            const overrides = parseOverrides(options.override ?? [], role);
            const overrideReason = options["override-reason"]?.trim() || null;
            if (Boolean(options.override?.length) !== Boolean(overrideReason) || (overrideReason?.length ?? 0) > 1000) {
              throw new PluginCliError("Supply --override and a nonblank --override-reason (up to 1000 characters) together.", {
                code: "invalid_override",
              });
            }
            const supervisor = await resolveTarget({ threadId, projectId: ctx.projectId });
            if (!supervisor.thread || !supervisor.projectId) throw new Error("Cannot resolve the supervisor's project.");
            let environment: Parameters<typeof bb.sdk.threads.spawn>[0]["environment"];
            const signal = ctx.signal ? AbortSignal.any([ctx.signal, catalogueAbort.signal]) : catalogueAbort.signal;
            let projectId = supervisor.projectId;
            if (options.project?.length) {
              const [id] = options.project;
              if (options.project.length !== 1 || !id?.trim()) {
                throw new PluginCliError("Supply exactly one nonblank --project ID.", { code: "invalid_project" });
              }
              let projects;
              try {
                projects = await bb.sdk.projects.list({ includePersonal: true, signal });
              } catch {
                signal.throwIfAborted();
                throw new PluginCliError("Could not verify --project. Check project access.", { code: "invalid_project" });
              }
              signal.throwIfAborted();
              if (projects.filter(project => project.id === id).length !== 1) {
                throw new PluginCliError(`Unknown, inaccessible or ambiguous --project ID: ${id}.`, { code: "invalid_project" });
              }
              projectId = id;
            }
            let scope: SpawnScope;
            if (environmentId?.trim() && machine === undefined && base === undefined) {
              let existing;
              try {
                existing = await bb.sdk.environments.get({ environmentId, signal });
              } catch {
                signal.throwIfAborted();
                throw new PluginCliError("Could not verify --environment. Check the environment ID and machine access.", {
                  code: "invalid_environment",
                });
              }
              signal.throwIfAborted();
              if (!existing || existing.id !== environmentId || existing.projectId !== projectId || typeof existing.hostId !== "string" || !existing.hostId.trim()) {
                throw new PluginCliError("Choose an accessible environment in the target project with a machine.", {
                  code: "invalid_environment",
                });
              }
              if ((role === "implement" || role === "document") && (existing.status !== "ready" ||
                  existing.lifecycle?.phase !== "active" || existing.hostLifecycle !== "active" ||
                  existing.isGitRepo !== true || existing.isWorktree !== true || existing.managed !== true ||
                  typeof existing.path !== "string" || !existing.path.trim())) {
                throw new PluginCliError("Implementation requires a ready bb-managed Git worktree. Use --machine and --base-branch to create one.", {
                  code: "invalid_environment",
                });
              }
              scope = { environmentId, signal };
              environment = { type: "reuse", environmentId };
            } else if (environmentId === undefined && machine?.trim() && base?.trim()) {
              scope = { hostId: machine, projectId, signal };
              environment = {
                type: "host", hostId: machine,
                workspace: { type: "managed-worktree", baseBranch: { kind: "named", name: base } },
              };
            } else {
              throw new PluginCliError("Use either --environment or both --machine and --base-branch.", {
                code: "invalid_environment",
              });
            }
            const { resolved, own, teams } = await readSettings(supervisor, true);
            const id = options["team-id"];
            const values = id === undefined ? resolved.values : runValues(resolved.values, requireTeam(teams, id));
            signal.throwIfAborted();
            const { issue, ...profile } = await checkProfile(
              resolveProfile(values, role, own, overrides), scope,
            );
            if (issue) throw new PluginCliError(issue, { code: "invalid_profile" });
            signal.throwIfAborted();
            if (id !== undefined) requireTeam(global.teams, id);
            const child = await bb.sdk.threads.spawn({
              projectId, parentThreadId: threadId, parentNotifications: "auto", title, prompt, environment,
              providerId: profile.provider, model: profile.model,
              ...(profile.reasoning ? { reasoningLevel: profile.reasoning } : {}),
            });
            return {
              exitCode: 0,
              stdout: JSON.stringify({
                id: child.id, environmentId: child.environmentId ?? null, role, profile, overrides, overrideReason,
              }),
            };
          },
        }),
        settings: cliCommand({
          summary: "Show the settings that apply to a thread or project",
          options: {
            ...targetOptions,
            team: { type: "string", description: "Preview a team for this run (requires --json)" },
            override: {
              type: "string", repeatable: true, placeholder: "key=value",
              description: "Check profiles with a run-only profile setting (repeatable, requires --json)",
            },
          },
          async run({ options }, ctx) {
            if (!options.json && options.override?.length) {
              throw new PluginCliError("Use --json and --override <profile-key>=<value>.", { code: "invalid_override" });
            }
            const run = parseOverrides(options.override ?? []);
            const target = await resolveTarget(cliTarget(options, ctx));
            if (options.team !== undefined) {
              if (!options.json) throw new PluginCliError("Use --json with --team.", { code: "invalid_team" });
              return reply(await view(target, run, namedTeam(options.team).id), true);
            }
            return reply(await view(target, run), options.json);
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
            if (positionals.key === "team") {
              const target = cliTarget(options, ctx);
              requireLevelTarget(options.level, target);
              const selection = namedTeam(positionals.value).id;
              return reply(await update(target, options.level, { set: {}, unset: [], selection }), options.json, options.level);
            }
            const key = requireKey(positionals.key);
            const parsed = parseSettingValue(key, positionals.value);
            if (!parsed.ok) {
              throw new PluginCliError(parsed.error, { code: "invalid_value" });
            }
            const target = cliTarget(options, ctx);
            requireLevelTarget(options.level, target);
            const provider = parsed.value[key];
            const providerToCheck = typeof provider === "string" &&
              PROFILE_ROLES.some((role) => PROFILE_KEYS[role].provider === key) ? provider : undefined;
            return reply(
              await update(target, options.level, { set: parsed.value, unset: [] }, providerToCheck),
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
            const target = cliTarget(options, ctx);
            requireLevelTarget(options.level, target);
            if (positionals.key === "team") {
              return reply(await update(target, options.level, { set: {}, unset: [], selection: null }), options.json);
            }
            const key = requireKey(positionals.key);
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
