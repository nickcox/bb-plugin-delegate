// Delegate settings: the values the supervisor uses when /delegate runs, and
// how values set for all projects, one project and one thread combine.
//
// This module is pure so the server, the CLI and the tests share one set of
// rules. It has no bb imports.
import { z } from "zod";

export const SETTING_KEYS = [
  "provider",
  "model",
  "reasoning",
  "passes",
  "land",
  "split",
] as const;
export type SettingKey = (typeof SETTING_KEYS)[number];

export const LAND_VALUES = ["none", "ff", "pr"] as const;
export const SPLIT_VALUES = ["auto", "off"] as const;
export const MIN_PASSES = 1;
export const MAX_PASSES = 20;

const nameSchema = z.string().trim().min(1).max(120);

export const settingsSchema = z.object({
  provider: nameSchema,
  model: nameSchema,
  reasoning: nameSchema,
  passes: z.number().int().min(MIN_PASSES).max(MAX_PASSES),
  land: z.enum(LAND_VALUES),
  split: z.enum(SPLIT_VALUES),
});
export type DelegateSettings = z.infer<typeof settingsSchema>;

/** The plugin's defaults for all projects, used until the user changes them. */
export const DEFAULT_SETTINGS: DelegateSettings = {
  provider: "codex",
  model: "gpt-6.2-sol",
  reasoning: "medium",
  passes: 5,
  land: "none",
  split: "auto",
};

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
}): ResolvedSettings {
  const values = { ...levels.global };
  const sources = Object.fromEntries(
    SETTING_KEYS.map((key) => [key, "global"]),
  ) as Record<SettingKey, Level>;
  for (const level of ["project", "thread"] as const) {
    for (const key of SETTING_KEYS) {
      const value = levels[level][key];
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
  const raw: unknown = key === "passes" ? Number(text) : text;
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
    case "land":
      return `land must be one of: ${LAND_VALUES.join(", ")}`;
    case "split":
      return `split must be one of: ${SPLIT_VALUES.join(", ")}`;
    default:
      return `${key} must be a non-empty name of at most 120 characters`;
  }
}

/** One line such as `codex/gpt-6.2-sol · medium · 5 passes · land none`. */
export function summariseSettings(values: DelegateSettings): string {
  const passes = values.passes === 1 ? "1 pass" : `${values.passes} passes`;
  return `${values.provider}/${values.model} · ${values.reasoning} · ${passes} · land ${values.land}`;
}

/**
 * The text after `/delegate` for a run: only the values that differ from the
 * resolved settings, as `key=value`, followed by the task text if any.
 */
export function buildDelegateArguments(
  resolved: DelegateSettings,
  run: Overrides,
  task: string,
): string {
  const parts: string[] = [];
  for (const key of SETTING_KEYS) {
    const value = run[key];
    if (value !== undefined && value !== resolved[key]) {
      parts.push(`${key}=${value}`);
    }
  }
  const trimmedTask = task.trim();
  if (trimmedTask !== "") parts.push(trimmedTask);
  return parts.join(" ");
}

/** Where the supervisor takes the task from, as chosen in the composer popup. */
export const TASK_SOURCES = ["conversation", "composer", "file", "task"] as const;
export type TaskSource = (typeof TASK_SOURCES)[number];

export const EXTRA_INSTRUCTIONS_HEADING = "Extra instructions:";

/** A bb Tasks key such as `DOC-12`. */
const TASK_KEY_PATTERN = /^[A-Za-z][A-Za-z0-9]*-\d+$/;

export interface DelegateRequest {
  /** Changed settings as `key=value` text, from `buildDelegateArguments`. */
  settingsText: string;
  source: TaskSource;
  /** The file path or bb Tasks key, for those sources. */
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
      return TASK_KEY_PATTERN.test(reference)
        ? null
        : "Enter a bb Tasks key, such as DOC-12.";
    case "conversation":
      return null;
  }
}

function quoteValue(value: string): string {
  return /\s|"/.test(value) ? JSON.stringify(value) : value;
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
