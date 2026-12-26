// Delegate settings: the values the supervisor uses when /delegate runs, and
// how values set for all projects, one project and one thread combine.
//
// This module is pure so the server, the CLI and the tests share one set of
// rules. It has no bb imports.
import { z } from "zod";

// The unprefixed implementer keys predate task kinds and keep their names so
// existing `/delegate` requests stay valid.
export const SETTING_KEYS = [
  "delegation",
  "provider",
  "model",
  "reasoning",
  "passes",
  "land",
  "commitHistory",
  "split",
  "parallel",
  "tracker",
  "trackerUpdates",
  "trackerGuide",
  "documentProvider",
  "documentModel",
  "documentReasoning",
  "investigateProvider",
  "investigateModel",
  "investigateReasoning",
  "review",
  "reviewProvider",
  "reviewModel",
  "reviewReasoning",
] as const;
export type SettingKey = (typeof SETTING_KEYS)[number];

export const DELEGATION_VALUES = ["off", "prefer", "strict"] as const;
export const LAND_VALUES = ["none", "ff", "pr"] as const;
export const COMMIT_HISTORY_VALUES = ["repo", "group", "single", "preserve"] as const;
export const SPLIT_VALUES = ["auto", "off"] as const;
export const REVIEW_VALUES = ["auto", "supervisor", "independent"] as const;
export const TRACKER_VALUES = ["auto", "none", "bb-tasks", "taskmd", "custom"] as const;
export const TRACKER_UPDATES_VALUES = ["auto", "on", "off"] as const;

/** The provider, model and reasoning keys for each agent role. */
export const PROFILE_KEYS = {
  implement: { provider: "provider", model: "model", reasoning: "reasoning" },
  document: { provider: "documentProvider", model: "documentModel", reasoning: "documentReasoning" },
  investigate: {
    provider: "investigateProvider",
    model: "investigateModel",
    reasoning: "investigateReasoning",
  },
  review: {
    provider: "reviewProvider",
    model: "reviewModel",
    reasoning: "reviewReasoning",
  },
} as const satisfies Record<
  string,
  { provider: SettingKey; model: SettingKey; reasoning: SettingKey }
>;
export type ProfileRole = keyof typeof PROFILE_KEYS;
export const MIN_PASSES = 1;
export const MAX_PASSES = 20;
export const MIN_PARALLEL = 1;
export const MAX_PARALLEL = 10;

const nameSchema = z.string().trim().min(1).max(120);
/** A profile value; empty means "the same as the supervisor thread". */
const profileSchema = z.union([z.literal(""), nameSchema]);
/** What the CLI accepts for an empty profile value. */
export const SAME_AS_THREAD = "same";

export const settingsSchema = z.object({
  delegation: z.enum(DELEGATION_VALUES),
  provider: profileSchema,
  model: profileSchema,
  reasoning: profileSchema,
  passes: z.number().int().min(MIN_PASSES).max(MAX_PASSES),
  land: z.enum(LAND_VALUES),
  commitHistory: z.enum(COMMIT_HISTORY_VALUES),
  split: z.enum(SPLIT_VALUES),
  parallel: z.number().int().min(MIN_PARALLEL).max(MAX_PARALLEL),
  tracker: z.enum(TRACKER_VALUES),
  trackerUpdates: z.enum(TRACKER_UPDATES_VALUES),
  trackerGuide: z.string().trim().refine((path) => !/[\0\r\n]/.test(path)),
  documentProvider: profileSchema,
  documentModel: profileSchema,
  documentReasoning: profileSchema,
  investigateProvider: profileSchema,
  investigateModel: profileSchema,
  investigateReasoning: profileSchema,
  review: z.enum(REVIEW_VALUES),
  reviewProvider: profileSchema,
  reviewModel: profileSchema,
  reviewReasoning: profileSchema,
});
export type DelegateSettings = z.infer<typeof settingsSchema>;

/**
 * The plugin's defaults for all projects, used until the user changes them.
 * Delegation is off and every profile uses the supervisor thread's own model,
 * so installing the plugin changes nothing until the user chooses to.
 */
export const DEFAULT_SETTINGS: DelegateSettings = {
  delegation: "off",
  provider: "",
  model: "",
  reasoning: "",
  passes: 5,
  land: "none",
  commitHistory: "repo",
  split: "auto",
  parallel: 4,
  tracker: "auto",
  trackerUpdates: "auto",
  trackerGuide: "",
  documentProvider: "",
  documentModel: "",
  documentReasoning: "",
  investigateProvider: "",
  investigateModel: "",
  investigateReasoning: "",
  review: "auto",
  reviewProvider: "",
  reviewModel: "",
  reviewReasoning: "",
};

/** True when a profile has no values of its own and uses the thread's model. */
export function isSameAsThread(values: DelegateSettings, role: ProfileRole): boolean {
  const keys = PROFILE_KEYS[role];
  return Object.values(keys).every((key) => values[key] === "");
}

export type Profile = { provider: string; model: string; reasoning: string };

/** Use the same workspace for the host picker and the server's profile check. */
export function pickerTarget({ threadId, projectId, environmentId }: {
  threadId: string | null;
  projectId: string | null;
  environmentId: string | null;
}) {
  return {
    input: threadId ? { threadId, expectedEnvironmentId: environmentId } : projectId ? { projectId } : {},
    routing: threadId && environmentId ? { kind: "environment" as const, environmentId } : undefined,
  };
}

export function isProfileKey(key: SettingKey): boolean {
  return Object.values(PROFILE_KEYS).some((keys) =>
    Object.values(keys).some((candidate) => candidate === key),
  );
}

/** Apply run-only choices to the saved profile, or to the inherited thread defaults. */
export function resolveProfile(
  values: DelegateSettings,
  role: ProfileRole,
  own: Profile | null,
  run: Overrides = {},
) {
  const keys = PROFILE_KEYS[role];
  if (Object.values(keys).every((key) => (run[key] ?? values[key]) === "")) {
    const empty = { provider: "", model: "", reasoning: "" };
    return { ...(own ?? empty), sameAsThread: true, inheritedReasoning: true };
  }
  const base = isSameAsThread(values, role) ? own : null;
  return {
    provider: run[keys.provider] ?? base?.provider ?? values[keys.provider],
    model: run[keys.model] ?? base?.model ?? values[keys.model],
    reasoning: run[keys.reasoning] ?? base?.reasoning ?? values[keys.reasoning],
    sameAsThread: false,
    inheritedReasoning: base !== null && run[keys.reasoning] === undefined,
  };
}

/** A profile as text, such as `codex/gpt-6.2-sol · medium`. */
export function describeProfile(values: DelegateSettings, role: ProfileRole): string {
  if (isSameAsThread(values, role)) return "the supervisor's model";
  const keys = PROFILE_KEYS[role];
  const reasoning = values[keys.reasoning];
  return `${values[keys.provider]}/${values[keys.model]}${reasoning === "" ? "" : ` · ${reasoning}`}`;
}

/** Values set at one level; a missing key means "use the level below". */
export const overridesSchema = settingsSchema.partial().strict();
export type Overrides = z.infer<typeof overridesSchema>;

/** The levels in increasing precedence. */
export const LEVELS = ["global", "project", "thread"] as const;
export type Level = (typeof LEVELS)[number];

export const LEVEL_LABELS: Record<Level, string> = {
  global: "all projects",
  project: "this project",
  thread: "this thread",
};

export const teamNameSchema = z.string().trim().min(1, "Enter a team name.")
  .max(80, "Use at most 80 characters for the team name.")
  .regex(/^[\p{L}\p{N}][\p{L}\p{N} ._-]*$/u, "Start with a letter or number and use letters, numbers, spaces, dots, underscores or hyphens.")
  .refine(name => name.toLowerCase() !== "inherit", "Choose a name other than Inherit.");

export const profileOverridesSchema = overridesSchema.refine(
  values => Object.keys(values).every(key => isProfileKey(key as SettingKey)),
  "Only model settings belong to a team.",
);
export const teamSchema = z.object({
  id: z.string().min(1), name: teamNameSchema, profiles: profileOverridesSchema,
}).strict();
export type Team = z.infer<typeof teamSchema>;
export const teamsSchema = z.object({
  global: z.string(),
  // Thread metadata cannot be cleared in bulk. A new generation permanently
  // invalidates even selections of the surviving team.
  generation: z.string().min(1),
  items: z.array(teamSchema).min(1),
}).strict().refine(({ items, global }) => items.some(team => team.id === global) &&
  new Set(items.map(team => team.id)).size === items.length &&
  new Set(items.map(team => team.name.toLowerCase())).size === items.length,
  "Check the global selection and unique team IDs and names.");
// A newer version may have saved extra profile keys. Strip only unknown keys
// on read, keeping the checks on known values and the team list itself.
export const storedTeamsSchema = teamsSchema.safeExtend({
  items: z.array(teamSchema.extend({
    profiles: settingsSchema.partial().pipe(profileOverridesSchema),
  })).min(1),
});
export type Teams = z.infer<typeof teamsSchema>;
export const DEFAULT_TEAMS: Teams = {
  global: "default", generation: "initial", items: [{ id: "default", name: "Default", profiles: {} }],
};

export function splitSettings(values: Overrides) {
  const profiles: Overrides = {};
  const behaviour = { ...values };
  for (const keys of Object.values(PROFILE_KEYS)) {
    for (const key of Object.values(keys)) {
      if (values[key] !== undefined) profiles[key] = values[key];
      delete behaviour[key];
    }
  }
  return { profiles, behaviour };
}

export interface ResolvedSettings {
  values: DelegateSettings;
  /** The level each value came from. */
  sources: Record<SettingKey, Level>;
}

/**
 * Combine the levels: a thread value beats a project value, which beats the
 * value for all projects.
 */
export function resolveSettings(levels: {
  global: DelegateSettings;
  project: Overrides;
  thread: Overrides;
}, selections: Partial<Record<"project" | "thread", Team>> = {}): ResolvedSettings {
  const values = { ...levels.global };
  const sources = Object.fromEntries(
    SETTING_KEYS.map((key) => [key, "global"]),
  ) as Record<SettingKey, Level>;
  for (const level of ["project", "thread"] as const) {
    const team = selections[level];
    for (const key of SETTING_KEYS) {
      // An explicit selection replaces every broader profile, even when
      // the selected team is the one this level would otherwise inherit.
      const value = levels[level][key] ?? (team && isProfileKey(key) ? team.profiles[key] ?? "" : undefined);
      if (value === undefined) continue;
      (values as Record<SettingKey, unknown>)[key] = value;
      sources[key] = level;
    }
  }
  return { values, sources };
}

/**
 * Read stored overrides, dropping anything that is no longer valid (for
 * example a value written by an older version) rather than failing.
 */
export function readOverrides(stored: unknown): Overrides {
  if (stored === null || typeof stored !== "object" || Array.isArray(stored)) {
    return {};
  }
  const result: Overrides = {};
  for (const key of SETTING_KEYS) {
    const parsed = settingsSchema.shape[key].safeParse(
      (stored as Record<string, unknown>)[key],
    );
    if (parsed.success) {
      (result as Record<SettingKey, unknown>)[key] = parsed.data;
    }
  }
  return result;
}

/** Apply a change to stored overrides: set some keys and remove others. */
export function applyOverrides(
  current: Overrides,
  change: { set?: Overrides; unset?: readonly SettingKey[] },
): Overrides {
  const next: Overrides = { ...current, ...change.set };
  for (const key of change.unset ?? []) delete next[key];
  return next;
}

export function isSettingKey(value: string): value is SettingKey {
  return (SETTING_KEYS as readonly string[]).includes(value);
}

/**
 * Parse one value typed as text (from the CLI) into an override. Returns an
 * error message instead of throwing so callers can report it their own way.
 */
export function parseSettingValue(
  key: SettingKey,
  text: string,
): { ok: true; value: Overrides } | { ok: false; error: string } {
  const raw: unknown =
    key === "passes" || key === "parallel"
      ? Number(text)
      : isProfileKey(key) && text === SAME_AS_THREAD
        ? ""
        : text;
  const parsed = settingsSchema.shape[key].safeParse(raw);
  if (!parsed.success) {
    return { ok: false, error: describeAllowed(key) };
  }
  return { ok: true, value: { [key]: parsed.data } as Overrides };
}

export function describeAllowed(key: SettingKey): string {
  switch (key) {
    case "passes":
      return `passes must be a whole number from ${MIN_PASSES} to ${MAX_PASSES}`;
    case "parallel":
      return `parallel must be a whole number from ${MIN_PARALLEL} to ${MAX_PARALLEL}`;
    case "commitHistory":
      return `commitHistory must be one of: ${COMMIT_HISTORY_VALUES.join(", ")}`;
    case "land":
      return `land must be one of: ${LAND_VALUES.join(", ")}`;
    case "split":
      return `split must be one of: ${SPLIT_VALUES.join(", ")}`;
    case "delegation":
      return `delegation must be one of: ${DELEGATION_VALUES.join(", ")}`;
    case "review":
      return `review must be one of: ${REVIEW_VALUES.join(", ")}`;
    case "tracker":
      return `tracker must be one of: ${TRACKER_VALUES.join(", ")}`;
    case "trackerUpdates":
      return `trackerUpdates must be one of: ${TRACKER_UPDATES_VALUES.join(", ")}`;
    case "trackerGuide":
      return "trackerGuide must be a file path on one line, or empty";
    default:
      return `${key} must be a name of at most 120 characters, or "${SAME_AS_THREAD}" to use the supervisor thread's own`;
  }
}

/** One line such as `codex/gpt-6.2-sol · medium · 5 passes · land none`. */
export function summariseSettings(values: DelegateSettings): string {
  const passes = values.passes === 1 ? "1 pass" : `${values.passes} passes`;
  return `${describeProfile(values, "implement")} · ${passes} · land ${values.land}`;
}

/** A longer summary covering every role, for tooltips. */
export function describeSettings(values: DelegateSettings): string {
  return [
    `Implement: ${summariseSettings(values)}`,
    `At most ${values.parallel} running at once; split ${values.split}`,
    `Document: ${describeProfile(values, "document")}`,
    `Investigate: ${describeProfile(values, "investigate")}`,
    `Review: ${values.review} (independent reviewer ${describeProfile(values, "review")})`,
    `Delegation: ${values.delegation}`,
    `Tracker: ${values.tracker} (updates ${values.trackerUpdates})`,
  ].join("\n");
}

const DELEGATION_COMMON = [
  "Delegate the work with the `delegate` skill's procedure, respecting any explicit kind. Otherwise choose `kind=document` for documentation-only project changes, `kind=implement` for other changes including mixed code and documentation, and `kind=investigate` for read-only answers, diagnosis, reproduction or audits.",
  "When you delegate, say in one or two lines what you are delegating and why, then go ahead without waiting for a reply.",
  "After spawning children or assigning follow-up work (including fixes and reviews), finish any useful independent work, report what is running and end your turn. For delegated children, override bb’s wait-rather-than-poll guidance: never use `bb thread wait`, sleep or poll to wait for them. Automatic notifications wake you; blocking delays your response to user input.",
  "An explicit user request to do the work yourself overrides this policy for that task, even under strict.",
  "Handle conversation, planning and questions you can answer from existing knowledge without delegating.",
  "After completing a task or reaching a natural conclusion in a discussion, explicitly consider what the user should do next, including outstanding work from earlier in the conversation. End your response with a concrete recommendation whenever a useful next step exists. When there are several meaningful alternatives and the choice belongs to the user, prefer `AskUserQuestion` if available. Don’t invent follow-up work or start it without the user’s agreement.",
];

/**
 * Instructions added to top-level threads so the agent delegates by default.
 * Null when delegation is off.
 */
export function delegationInstructions(
  mode: DelegateSettings["delegation"],
): string | null {
  if (mode === "off") return null;
  const rule =
    mode === "strict"
      ? "Delegation policy (Delegate plugin, strict): do not change project files yourself. Delegate all coding, documentation changes, investigation, bug reproduction and audits. You may read files to plan, answer questions and review delegated work."
      : "Delegation policy (Delegate plugin, prefer): delegate investigations, documentation changes and coding rather than doing them yourself. You may read code to plan or answer a quick question, and make a trivial edit of a line or two yourself.";
  return [rule, ...DELEGATION_COMMON].join("\n");
}

/**
 * Send complete picker selections and other changed values as `key=value`,
 * followed by the task text if any.
 */
export function buildDelegateArguments(
  resolved: DelegateSettings,
  run: Overrides,
  task: string,
  team?: string,
): string {
  const parts: string[] = team === undefined ? [] : [`team=${quoteValue(teamNameSchema.parse(team))}`];
  // The picker supplies all three keys, including empty values. Saved
  // settings may change before the supervisor starts the child.
  const selected = new Set<SettingKey>();
  for (const profile of Object.values(PROFILE_KEYS)) {
    const keys = Object.values(profile);
    if (keys.every(key => run[key] !== undefined)) keys.forEach(key => selected.add(key));
  }
  for (const key of SETTING_KEYS) {
    const value = run[key];
    if (value !== undefined && (value !== resolved[key] || selected.has(key))) {
      const text = key === "trackerGuide" && typeof value === "string"
        ? quoteValue(value)
        : value === "" ? SAME_AS_THREAD : value;
      parts.push(`${key}=${text}`);
    }
  }
  const trimmedTask = task.trim();
  if (trimmedTask !== "") parts.push(trimmedTask);
  return parts.join(" ");
}

/** The kind of task for one run; `auto` lets the supervisor choose. */
export const KIND_VALUES = ["auto", "implement", "document", "investigate"] as const;
export type TaskKind = (typeof KIND_VALUES)[number];

/** Where the supervisor takes the task from, as chosen in the composer popup. */
export const TASK_SOURCES = ["conversation", "composer", "file", "task"] as const;
export type TaskSource = (typeof TASK_SOURCES)[number];

export const EXTRA_INSTRUCTIONS_HEADING = "Extra instructions:";

export interface DelegateRequest {
  /** Changed settings as `key=value` text, from `buildDelegateArguments`. */
  settingsText: string;
  kind: TaskKind;
  source: TaskSource;
  /** The file path, tracker ID or ready-work selector, for those sources. */
  reference: string;
  /** The composer draft text. */
  draft: string;
  /** Text from the popup's extra instructions box. */
  instructions: string;
}

/**
 * Check a request before sending. Returns a message to show the user, or
 * null when it can be sent.
 */
export function checkDelegateRequest(
  request: Pick<DelegateRequest, "source" | "reference" | "draft">,
): string | null {
  const reference = request.reference.trim();
  switch (request.source) {
    case "composer":
      return request.draft.trim() === "" ? "Type the task in the composer." : null;
    case "file":
      return reference === "" ? "Enter the file's path." : null;
    case "task":
      return reference === "" ? "Enter a task ID, next, or next:<goal-id>." : null;
    case "conversation":
      return null;
  }
}

function quoteValue(value: string): string {
  return value === "" || /\s|"/.test(value) ? JSON.stringify(value) : value;
}

/**
 * The message text after the `/delegate` command, and where the draft starts
 * in it so the draft's @-mentions can be moved to match.
 *
 * - `task=...` names the source unless the composer text is the task.
 * - With the composer as the source, the draft is the task.
 * - Otherwise any draft text and the popup's instructions go under an
 *   "Extra instructions:" heading.
 */
export function buildDelegateMessage(
  command: string,
  request: DelegateRequest,
): { text: string; draftOffset: number | null } {
  const header = [command];
  if (request.kind !== "auto") header.push(`kind=${request.kind}`);
  if (request.settingsText !== "") header.push(request.settingsText);
  const reference = request.reference.trim();
  if (request.source === "conversation") header.push("task=conversation");
  if (request.source === "file" || request.source === "task") {
    header.push(`task=${quoteValue(reference)}`);
  }
  let text = header.join(" ");
  const draft = request.draft.trim() === "" ? "" : request.draft;
  const instructions = request.instructions.trim();
  let draftOffset: number | null = null;

  if (request.source === "composer") {
    text += "\n\n";
    draftOffset = text.length;
    text += draft;
    if (instructions !== "") {
      text += `\n\n${EXTRA_INSTRUCTIONS_HEADING}\n${instructions}`;
    }
  } else if (draft !== "" || instructions !== "") {
    text += `\n\n${EXTRA_INSTRUCTIONS_HEADING}\n`;
    if (draft !== "") {
      draftOffset = text.length;
      text += draft;
      if (instructions !== "") text += "\n\n";
    }
    text += instructions;
  }
  return { text, draftOffset };
}
