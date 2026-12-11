// bb-plugin-delegate – frontend entry.
//
// Adds three things to bb:
// - a Delegate row in the thread context card that shows the settings that
//   apply to the thread and opens a dialog to change them for the thread or
//   its project
// - a Delegate button, `+` menu row and send menu row in the composer, which
//   send the draft as `/delegate <task>`, with any values changed for this run
// - sections on the plugin's settings page for settings for all projects
//   and for project overrides
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import type { KeyboardEvent, ReactNode } from "react";
import {
  definePluginApp,
  experimental_ProviderModelPicker as ProviderModelPicker,
  experimental_THREAD_INFO_ROW_GROUPS as ROW_GROUPS,
  experimental_ThreadContextCardRow as ThreadContextCardRow,
  useComposer,
  useComposers,
  useRealtime,
  useRpc,
  type ExperimentalProviderModelPickerValue,
  type ExperimentalThreadContextCardProps,
  type PluginComposerApi,
} from "@get-bb/plugin-sdk/app";
import type { SettingsView, rpcContract } from "./server.ts";
import {
  DEFAULT_SETTINGS,
  LAND_VALUES,
  LEVEL_LABELS,
  MAX_PARALLEL,
  MAX_PASSES,
  MIN_PARALLEL,
  MIN_PASSES,
  SPLIT_VALUES,
  DELEGATION_VALUES,
  KIND_VALUES,
  PROFILE_KEYS,
  REVIEW_VALUES,
  TASK_SOURCES,
  TRACKER_VALUES,
  TRACKER_UPDATES_VALUES,
  buildDelegateArguments,
  describeSettings,
  isSameAsThread,
  buildDelegateMessage,
  checkDelegateRequest,
  type DelegateRequest,
  type DelegateSettings,
  type ProfileRole,
  type TaskKind,
  type TaskSource,
  type Level,
  type Overrides,
  type SettingKey,
} from "./settings.ts";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

const ICON = "delegate/delegate";

const LAND_LABELS: Record<DelegateSettings["land"], string> = {
  none: "Leave the branch",
  ff: "Fast-forward the base branch",
  pr: "Open a pull request",
};
const DELEGATION_LABELS: Record<DelegateSettings["delegation"], string> = {
  off: "Off",
  prefer: "Prefer delegating",
  strict: "Always",
};
const REVIEW_LABELS: Record<DelegateSettings["review"], string> = {
  auto: "When a change is risky",
  supervisor: "Never",
  independent: "Every implementation",
};
const KIND_LABELS: Record<TaskKind, string> = {
  auto: "Let the supervisor choose",
  implement: "Implement",
  investigate: "Investigate",
};
const SPLIT_LABELS: Record<DelegateSettings["split"], string> = {
  auto: "When parts are separate",
  off: "Never",
};

const TRACKER_LABELS: Record<DelegateSettings["tracker"], string> = {
  auto: "Detect automatically",
  none: "No tracker",
  "bb-tasks": "bb Tasks",
  taskmd: "taskmd",
  custom: "Custom tracker",
};
const TRACKER_UPDATES_LABELS: Record<DelegateSettings["trackerUpdates"], string> = {
  auto: "Use tracker default",
  on: "Allow updates",
  off: "Read only",
};

type Target = { threadId?: string; projectId?: string };
type Update = (
  level: Level,
  change: { set?: Overrides; unset?: SettingKey[] },
) => Promise<void>;

/** The settings for a target (no ids for global), refreshed after any change. */
function useDelegateSettings(target: Target | null) {
  const rpc = useRpc<typeof rpcContract>();
  const [settings, setSettings] = useState<SettingsView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const hasTarget = target !== null;
  const threadId = target?.threadId;
  const projectId = target?.projectId;
  // RPC input must be plain JSON, so leave out a missing id instead of
  // sending undefined.
  const ids = useMemo(
    () => ({
      ...(threadId === undefined ? {} : { threadId }),
      ...(projectId === undefined ? {} : { projectId }),
    }),
    [threadId, projectId],
  );
  const report = (cause: unknown) =>
    setError(cause instanceof Error ? cause.message : String(cause));
  const refetch = useCallback(() => {
    if (!hasTarget) return;
    rpc.call("settings_get", ids).then((result) => {
      setSettings(result);
      setError(null);
    }, report);
  }, [rpc, ids, hasTarget]);
  useEffect(refetch, [refetch]);
  useRealtime("settings-changed", refetch);

  const update: Update = useCallback(
    async (level, change) => {
      try {
        setSettings(
          await rpc.call("settings_update", {
            ...ids,
            level,
            set: change.set ?? {},
            unset: change.unset ?? [],
          }),
        );
        setError(null);
      } catch (cause) {
        report(cause);
      }
    },
    [rpc, ids],
  );
  return { settings, error, update };
}

/** The thread or project a composer delegates from; null for other editors. */
function targetForComposer(composer: PluginComposerApi): Target | null {
  const scope = composer.scope;
  if (scope.kind === "thread") return { threadId: scope.threadId };
  if (scope.kind === "new-thread" && scope.projectId !== null) {
    return { projectId: scope.projectId };
  }
  return null;
}

// --- Sending /delegate ------------------------------------------------------

/**
 * Replace the draft with the `/delegate` message built from the request,
 * then send it. The command goes in as a skill pill, the same as picking it
 * from the `/` menu, so the provider loads the skill. The draft's own
 * @-mentions move with the draft text.
 */
async function sendDelegate(
  composer: PluginComposerApi,
  request: Omit<DelegateRequest, "draft">,
) {
  const draft = composer.draft;
  const command = "/delegate";
  const { text, draftOffset } = buildDelegateMessage(command, {
    ...request,
    draft: draft.text,
  });
  composer.replace({
    text,
    mentions: [
      {
        kind: "command",
        from: 0,
        to: command.length,
        label: "delegate",
        trigger: "/",
        name: "delegate",
        source: "skill",
        // bb lists skills, including plugin skills, with origin "user";
        // "builtin" means the provider's own commands.
        origin: "user",
        argumentHint: null,
      },
      ...(draftOffset === null
        ? []
        : draft.mentions.map((mention) => ({
            ...mention,
            from: mention.from + draftOffset,
            to: mention.to + draftOffset,
          }))),
    ],
  });
  await composer.submit();
}

// --- Shared form controls ---------------------------------------------------

/**
 * Keep Enter in a settings field from submitting its containing form.
 */
function stopFormSubmit(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== "Enter") return;
  event.stopPropagation();
  if (!(event.currentTarget instanceof HTMLTextAreaElement)) {
    event.preventDefault();
  }
}

function Field({ label, description, children }: {
  label: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn(
      "flex gap-x-3 gap-y-1 py-1.5 text-sm",
      description === undefined ? "items-center justify-between" : "flex-col",
    )}>
      <div className="min-w-0 text-muted-foreground">
        <span>{label}</span>
        {description === undefined ? null : <p className="max-w-1/2 text-xs">{description}</p>}
      </div>
      <div className={cn(
        "flex min-w-0 items-center justify-end gap-1.5",
        description === undefined && "ml-auto",
      )}>
        {children}
      </div>
    </div>
  );
}

const controlClass =
  "h-8 rounded-md border border-input bg-transparent px-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

function Select<Value extends string>({
  label,
  value,
  options,
  labels,
  onChange,
}: {
  label: string;
  value: Value;
  options: readonly Value[];
  labels: Record<Value, string>;
  onChange: (value: Value) => void;
}) {
  return (
    <select
      aria-label={label}
      className={cn(controlClass, "min-w-0 max-w-full truncate")}
      value={value}
      onChange={(event) => onChange(event.target.value as Value)}
    >
      {options.map((option) => (
        <option key={option} value={option}>
          {labels[option]}
        </option>
      ))}
    </select>
  );
}

/** A whole-number input that ignores values outside `min`–`max`. */
function WholeNumberInput({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}) {
  return (
    <input
      type="number"
      aria-label={label}
      min={min}
      max={max}
      step={1}
      className={cn(controlClass, "w-16")}
      value={value}
      onChange={(event) => {
        const next = Number(event.target.value);
        if (Number.isInteger(next) && next >= min && next <= max) {
          onChange(next);
        }
      }}
      onKeyDown={stopFormSubmit}
    />
  );
}

/** Save the path when editing finishes, not on every keystroke. */
function TrackerGuideInput({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      type="text"
      aria-label="Custom tracker guide"
      className={cn(controlClass, "w-64 min-w-0 max-w-full")}
      placeholder="Path for a custom tracker"
      value={draft ?? value}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => {
        const next = draft?.trim();
        setDraft(null);
        if (next !== undefined && next !== value) onChange(next);
      }}
      onKeyDown={(event) => {
        stopFormSubmit(event);
        if (event.key === "Enter") event.currentTarget.blur();
      }}
    />
  );
}

/** Provider, model and reasoning for one role, edited with bb's picker. */
function ProfilePicker({
  pickerClassName,
  role,
  values,
  onChange,
  composerSelection,
  issue,
}: {
  pickerClassName?: string;
  role: ProfileRole;
  values: DelegateSettings;
  onChange: (set: Overrides) => void;
  composerSelection?: PluginComposerApi["selection"];
  issue: string | null;
}) {
  const [draft, setDraft] =
    useState<ExperimentalProviderModelPickerValue | null>(null);
  const keys = PROFILE_KEYS[role];
  const set = (provider: string, model: string, reasoning: string) => {
    if (
      provider === values[keys.provider] &&
      model === values[keys.model] &&
      reasoning === values[keys.reasoning]
    ) return;
    onChange({
      [keys.provider]: provider,
      [keys.model]: model,
      [keys.reasoning]: reasoning,
    } as Overrides);
  };

  const useSupervisorModel = (
    <Button
      variant="ghost"
      size="sm"
      className="h-7 px-2 text-xs"
      aria-label="Use the supervisor thread's own model"
      onClick={() => set("", "", "")}
    >
      Use supervisor's model
    </Button>
  );
  const usesThread = isSameAsThread(values, role);
  if (draft === null && (usesThread || issue !== null)) {
    const canChoose =
      issue !== null || composerSelection === undefined ||
      (composerSelection?.providerId !== undefined &&
        composerSelection.model !== undefined);
    return (
      <>
        <Button
          variant="ghost"
          size="sm"
          className="h-8 px-2 text-sm"
          disabled={!canChoose}
          aria-label={usesThread ? "Supervisor's model; choose a model" : "Choose a model"}
          onClick={() => {
            if (issue !== null || composerSelection === undefined) {
              // Keep bb's defaults local until the user confirms the model.
              setDraft({ providerId: "", model: "", reasoningLevel: "" });
            } else if (composerSelection !== null) {
              set(
                composerSelection.providerId ?? "",
                composerSelection.model ?? "",
                composerSelection.reasoningLevel ?? "",
              );
            }
          }}
        >
          {usesThread ? "Supervisor's model" : "Choose a model"}
          <Icon name="ChevronDown" className="size-3.5" />
        </Button>
        {usesThread ? null : useSupervisorModel}
      </>
    );
  }
  return (
    <>
      <ProviderModelPicker
        align="end"
        className={pickerClassName}
        value={
          draft ?? {
            providerId: values[keys.provider],
            model: values[keys.model],
            reasoningLevel: values[keys.reasoning],
          }
        }
        onChange={
          draft === null
            ? (next) => set(next.providerId, next.model, next.reasoningLevel)
            : setDraft
        }
      />
      {draft === null ? useSupervisorModel : (
        <>
          <Button variant="ghost" size="sm" onClick={() => setDraft(null)}>
            Cancel
          </Button>
          <Button
            size="sm"
            disabled={draft.providerId === "" || draft.model === "" || draft.reasoningLevel === ""}
            onClick={() => {
              set(draft.providerId, draft.model, draft.reasoningLevel);
              setDraft(null);
            }}
          >
            Save
          </Button>
        </>
      )}
    </>
  );
}

const PROFILE_LABELS: Record<ProfileRole, string> = {
  implement: "Implementer",
  investigate: "Investigator",
  review: "Reviewer",
};

const profileKeys = (role: ProfileRole): SettingKey[] =>
  Object.values(PROFILE_KEYS[role]);

const SETTINGS_SECTIONS = [
  { title: "Delegation", fields: ["delegation"] },
  { title: "Models", fields: ["implement", "investigate", "reviewer"] },
  { title: "Review and results", fields: ["review", "passes", "land"] },
  { title: "Planning and tasks", fields: ["split", "parallel", "tracker", "trackerUpdates", "trackerGuide"] },
] as const;

type SettingsField = (typeof SETTINGS_SECTIONS)[number]["fields"][number];

const MORE_FIELDS = ["passes", "parallel", "trackerUpdates", "trackerGuide"] as const;
const FIELD_DESCRIPTIONS: Record<SettingsField, string> = {
  delegation: "When the agent should delegate work instead of doing it itself.",
  implement: "Provider, model and reasoning level for implementation tasks.",
  investigate: "Provider, model and reasoning level for investigation tasks.",
  reviewer: "Provider, model and reasoning level for independent reviews.",
  review: "When a separate reviewer checks implementation work.",
  passes: "How many fix or follow-up rounds the supervisor allows per task before asking you.",
  land: "Whether to leave the branch, fast-forward the base branch or open a pull request.",
  split: "Whether the supervisor can divide work into separate tasks.",
  parallel: "How many child threads can run at once, including reviewers.",
  tracker: "Which task tracker the supervisor uses.",
  trackerUpdates: "Whether the supervisor can write to the task tracker.",
  trackerGuide: "Path to the adapter for your custom task tracker.",
};

/**
 * The saved settings form, or a compact subset for the per-run dialog.
 * `extra` adds a control after each field.
 */
function SettingsFields({
  values,
  onChange,
  runFields,
  extra,
  issues,
  composerSelection,
  hasOverride,
}: {
  values: DelegateSettings;
  onChange: (set: Overrides) => void;
  runFields?: readonly SettingsField[];
  extra?: (keys: SettingKey[]) => ReactNode;
  issues: SettingsView["profileIssues"][Level];
  composerSelection?: PluginComposerApi["selection"];
  hasOverride?: (key: SettingKey) => boolean;
}) {
  const isVisible = (field: SettingsField) => {
    if (runFields !== undefined && !runFields.includes(field)) return false;
    if (field === "reviewer") return values.review !== "supervisor";
    if (field === "trackerUpdates") return values.tracker !== "none";
    if (field === "trackerGuide") return values.tracker === "custom";
    return true;
  };
  const moreFields = runFields === undefined ? MORE_FIELDS.filter(isVisible) : [];
  const [moreOpen, setMoreOpen] = useState(() =>
    moreFields.some((field) => hasOverride?.(field)),
  );
  const description = (field: SettingsField) =>
    runFields === undefined ? FIELD_DESCRIPTIONS[field] : undefined;
  const landLabel = runFields === undefined ? "What to do with accepted work" : "Accepted work";
  const profileField = (role: ProfileRole) => (
    <div>
      <Field label={PROFILE_LABELS[role]} description={description(role === "review" ? "reviewer" : role)}>
        <ProfilePicker
          pickerClassName={runFields === undefined ? "min-w-0 overflow-hidden" : undefined}
          role={role}
          values={values}
          onChange={onChange}
          composerSelection={composerSelection}
          issue={issues[role]}
        />
        {extra?.(profileKeys(role))}
      </Field>
      {issues[role] === null ? null : (
        <p role="alert" className="pb-1.5 text-xs text-destructive">{issues[role]}</p>
      )}
    </div>
  );
  const fields: Record<SettingsField, ReactNode> = {
    delegation: (
      <Field label="Delegate by default" description={description("delegation")}>
        <Select
          label="Delegate by default"
          value={values.delegation}
          options={DELEGATION_VALUES}
          labels={DELEGATION_LABELS}
          onChange={(delegation) => onChange({ delegation })}
        />
        {extra?.(["delegation"])}
      </Field>
    ),
    implement: profileField("implement"),
    investigate: profileField("investigate"),
    reviewer: profileField("review"),
    review: (
      <Field label="Independent review" description={description("review")}>
        <Select
          label="Independent review"
          value={values.review}
          options={REVIEW_VALUES}
          labels={REVIEW_LABELS}
          onChange={(review) => onChange({ review })}
        />
        {extra?.(["review"])}
      </Field>
    ),
    passes: (
      <Field label="Most fix passes" description={description("passes")}>
        <WholeNumberInput
          label="Most fix passes"
          value={values.passes}
          min={MIN_PASSES}
          max={MAX_PASSES}
          onChange={(passes) => onChange({ passes })}
        />
        {extra?.(["passes"])}
      </Field>
    ),
    land: (
      <Field label={landLabel} description={description("land")}>
        <Select
          label={landLabel}
          value={values.land}
          options={LAND_VALUES}
          labels={LAND_LABELS}
          onChange={(land) => onChange({ land })}
        />
        {extra?.(["land"])}
      </Field>
    ),
    split: (
      <Field label="Divide into tasks" description={description("split")}>
        <Select
          label="Divide into tasks"
          value={values.split}
          options={SPLIT_VALUES}
          labels={SPLIT_LABELS}
          onChange={(split) => onChange({ split })}
        />
        {extra?.(["split"])}
      </Field>
    ),
    parallel: (
      <Field label="Most running at once" description={description("parallel")}>
        <WholeNumberInput
          label="Most child threads running at once"
          value={values.parallel}
          min={MIN_PARALLEL}
          max={MAX_PARALLEL}
          onChange={(parallel) => onChange({ parallel })}
        />
        {extra?.(["parallel"])}
      </Field>
    ),
    tracker: (
      <Field label="Task tracker" description={description("tracker")}>
        <Select
          label="Task tracker"
          value={values.tracker}
          options={TRACKER_VALUES}
          labels={TRACKER_LABELS}
          onChange={(tracker) => onChange({ tracker })}
        />
        {extra?.(["tracker"])}
      </Field>
    ),
    trackerUpdates: (
      <Field label="Tracker updates" description={description("trackerUpdates")}>
        <Select
          label="Tracker updates"
          value={values.trackerUpdates}
          options={TRACKER_UPDATES_VALUES}
          labels={TRACKER_UPDATES_LABELS}
          onChange={(trackerUpdates) => onChange({ trackerUpdates })}
        />
        {extra?.(["trackerUpdates"])}
      </Field>
    ),
    trackerGuide: (
      <Field label="Custom tracker guide" description={description("trackerGuide")}>
        <TrackerGuideInput
          value={values.trackerGuide}
          onChange={(trackerGuide) => onChange({ trackerGuide })}
        />
        {extra?.(["trackerGuide"])}
      </Field>
    ),
  };
  const renderFields = (keys: readonly SettingsField[]) =>
    keys.map((key) => <Fragment key={key}>{fields[key]}</Fragment>);
  return (
    <div className="space-y-2">
      {SETTINGS_SECTIONS.map(({ title, fields: keys }) => {
        const visible = keys.filter((key) => isVisible(key) && !moreFields.some((field) => field === key));
        return visible.length === 0 ? null : (
          <section key={title} aria-label={title}>
            <h3 className="pt-1 text-xs font-medium text-muted-foreground">{title}</h3>
            <div className={runFields === undefined
              ? "divide-y divide-border"
              : title === "Models" ? "grid grid-cols-1" : "grid gap-x-8 @2xl:grid-cols-2"}>
              {renderFields(visible)}
            </div>
          </section>
        );
      })}
      {runFields === undefined ? (
        <details open={moreOpen} onToggle={(event) => setMoreOpen(event.currentTarget.open)}>
          <summary className="cursor-pointer py-1.5 text-xs font-medium text-muted-foreground">
            More settings
          </summary>
          <div className="divide-y divide-border">{renderFields(moreFields)}</div>
        </details>
      ) : null}
    </div>
  );
}

// --- Thread context card row and settings dialog ----------------------------

/**
 * One level's settings. Reset uses the value from the level below, or the
 * plugin's default for settings for all projects.
 */
function LevelSettings({
  level,
  settings,
  update,
}: {
  level: Level;
  settings: SettingsView;
  update: Update;
}) {
  const own = settings.levels[level];
  const below: DelegateSettings =
    level === "thread"
      ? { ...settings.levels.global, ...settings.levels.project }
      : level === "project" ? settings.levels.global : DEFAULT_SETTINGS;
  const hasOverride = (key: SettingKey) =>
    level === "global" ? own[key] !== below[key] : own[key] !== undefined;
  const resetLabel = level === "global"
    ? "Reset to the plugin default"
    : `Reset to the value for ${level === "thread" ? "the project" : LEVEL_LABELS.global}`;
  return (
    <SettingsFields
      key={level}
      values={{ ...below, ...own }}
      issues={settings.profileIssues[level]}
      hasOverride={hasOverride}
      onChange={(set) => void update(level, { set })}
      extra={(keys) =>
        keys.some(hasOverride) ? (
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs"
            aria-label={resetLabel}
            onClick={() => void update(level, { unset: keys })}
          >
            Reset
          </Button>
        ) : null
      }
    />
  );
}

function SettingsDialog({
  open,
  onOpenChange,
  settings,
  error,
  update,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  settings: SettingsView;
  error: string | null;
  update: Update;
}) {
  const [level, setLevel] = useState<"thread" | "project">("thread");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Delegate settings</DialogTitle>
          <DialogDescription>
            Used when this thread runs /delegate. A value set for the thread
            takes precedence over one set for the project, which takes
            precedence over the value for all projects (Settings → Installed
            plugins → Delegate).
          </DialogDescription>
        </DialogHeader>
        <div role="tablist" className="flex gap-1">
          {(["thread", "project"] as const).map((option) => (
            <Button
              key={option}
              role="tab"
              size="sm"
              variant="ghost"
              aria-selected={level === option}
              aria-pressed={level === option}
              onClick={() => setLevel(option)}
            >
              {option === "thread" ? "This thread" : "This project"}
            </Button>
          ))}
        </div>
        <LevelSettings level={level} settings={settings} update={update} />
        {error === null ? null : (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}

/**
 * Which thread's settings dialog is open. The dialog is rendered by an app
 * overlay rather than inside the card row: in a narrow pane the card is a
 * popover that closes when the dialog takes focus, and closing it would
 * remove a dialog rendered inside the row.
 */
let openDialogTarget: Target | null = null;
const dialogListeners = new Set<() => void>();
function setOpenDialogTarget(target: Target | null) {
  openDialogTarget = target;
  for (const listener of dialogListeners) listener();
}
function useOpenDialogTarget(): Target | null {
  return useSyncExternalStore(
    (listener) => {
      dialogListeners.add(listener);
      return () => dialogListeners.delete(listener);
    },
    () => openDialogTarget,
  );
}

function DelegateCardRow({
  threadId,
  projectId,
}: ExperimentalThreadContextCardProps) {
  const { settings } = useDelegateSettings({ threadId, projectId });
  if (settings === null) return null;
  return (
    <ThreadContextCardRow
      icon={ICON}
      label="Delegate"
      trailing={`${settings.profiles.implement.model || "same model"} · ${settings.values.passes}`}
      title={describeSettings(settings.values)}
      onClick={() => setOpenDialogTarget({ threadId, projectId })}
    />
  );
}

function SettingsDialogOverlay() {
  const target = useOpenDialogTarget();
  const { settings, error, update } = useDelegateSettings(target);
  // Wait for this thread's values rather than show the last thread's.
  if (
    target === null ||
    settings === null ||
    settings.threadId !== (target.threadId ?? null)
  ) {
    return null;
  }
  return (
    <SettingsDialog
      open
      onOpenChange={(open) => {
        if (!open) setOpenDialogTarget(null);
      }}
      settings={settings}
      error={error}
      update={update}
    />
  );
}

// --- Composer button, dialog and menu rows ----------------------------------

type RunDialogTarget = { composerKey: string };
let openRunDialogTarget: RunDialogTarget | null = null;
const runDialogListeners = new Set<() => void>();
function setRunDialogTarget(target: RunDialogTarget | null) {
  openRunDialogTarget = target;
  for (const listener of runDialogListeners) listener();
}

function openRunDialog(composer: PluginComposerApi) {
  if (targetForComposer(composer) !== null) {
    setRunDialogTarget({ composerKey: composer.key });
  }
}

function DelegateButton() {
  const composer = useComposer();
  if (targetForComposer(composer) === null) return null;
  return (
    <Button
      variant="ghost"
      size="icon"
      className="size-8 text-muted-foreground hover:text-foreground"
      aria-label="Delegate…"
      onClick={() => openRunDialog(composer)}
    >
      <Icon name={ICON} className="size-4" />
    </Button>
  );
}

const SOURCE_LABELS: Record<TaskSource, string> = {
  conversation: "Next steps agreed in this conversation",
  composer: "Text in the composer",
  file: "A Markdown file",
  task: "Task tracker",
};

/** The settings that matter for each kind of task. */
const RUN_FIELDS: Record<TaskKind, readonly SettingsField[]> = {
  auto: ["implement", "investigate", "reviewer", "review", "passes", "land", "split", "parallel"],
  implement: ["implement", "reviewer", "review", "passes", "land", "split", "parallel"],
  investigate: ["investigate", "split", "parallel"],
};

function RunDialogOverlay() {
  const target = useSyncExternalStore(
    (listener) => {
      runDialogListeners.add(listener);
      return () => runDialogListeners.delete(listener);
    },
    () => openRunDialogTarget,
  );
  return target === null ? null : <RunDialog target={target} />;
}

function RunDialog({ target }: { target: RunDialogTarget }) {
  // The menu item can unmount as its menu closes. Look up the live composer
  // by the key captured when the user opened the dialog.
  const composer = useComposers().find(({ key }) => key === target.composerKey);
  const close = () => {
    if (openRunDialogTarget === target) setRunDialogTarget(null);
  };
  useEffect(() => {
    if (composer === undefined && openRunDialogTarget === target) {
      setRunDialogTarget(null);
    }
  }, [composer, target]);
  if (composer === undefined) return null;
  return (
    <Dialog open onOpenChange={(open) => { if (!open) close(); }}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Delegate</DialogTitle>
          <DialogDescription>Changes here apply to this run only.</DialogDescription>
        </DialogHeader>
        <DelegateForm composer={composer} onClose={close} />
      </DialogContent>
    </Dialog>
  );
}

function DelegateForm({ composer, onClose }: {
  composer: PluginComposerApi;
  onClose: () => void;
}) {
  const { settings, error } = useDelegateSettings(targetForComposer(composer));
  const isNewThread = composer.scope.kind === "new-thread";
  // A new thread has no conversation to take the task from.
  const sources = TASK_SOURCES.filter(
    (source) => !(isNewThread && source === "conversation"),
  );
  const [run, setRun] = useState<Overrides>({});
  const [kind, setKind] = useState<TaskKind>("auto");
  const [source, setSource] = useState<TaskSource>(
    composer.isEmpty && !isNewThread ? "conversation" : "composer",
  );
  const [reference, setReference] = useState("");
  const [instructions, setInstructions] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  if (settings === null) {
    return (
      <p className="text-sm text-muted-foreground">
        {error ?? "Loading settings…"}
      </p>
    );
  }
  const problem = checkDelegateRequest({
    source,
    reference,
    draft: composer.text,
  });

  const savedIssue = (role: ProfileRole) =>
    profileKeys(role).some((key) => run[key] !== undefined && run[key] !== settings.values[key])
      ? null
      : settings.profiles[role].issue;

  const send = async () => {
    if (composer.isRunning) return;
    setSending(true);
    setSendError(null);
    try {
      await sendDelegate(composer, {
        settingsText: buildDelegateArguments(settings.values, run, ""),
        kind,
        source,
        reference,
        instructions,
      });
      onClose();
    } catch (cause) {
      setSendError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="@container w-full">
      <div className="divide-y divide-border">
        <Field label="Kind">
          <Select
            label="Kind"
            value={kind}
            options={KIND_VALUES}
            labels={KIND_LABELS}
            onChange={setKind}
          />
        </Field>
        <Field label="Task">
          <Select
            label="Task"
            value={source}
            options={sources}
            labels={SOURCE_LABELS}
            onChange={setSource}
          />
        </Field>
        {source === "file" || source === "task" ? (
          <Field label={source === "file" ? "Path" : "Task ID or selector"}>
            <input
              aria-label={source === "file" ? "File path" : "Task ID or selector"}
              className={cn(controlClass, "w-64 min-w-0 max-w-full")}
              placeholder={
                source === "file" ? "docs/plan.md (in the workspace)" : "DOC-12, next, or next:<goal-id>"
              }
              value={reference}
              onChange={(event) => setReference(event.target.value)}
            />
          </Field>
        ) : null}
      </div>
      {source !== "composer" && !composer.isEmpty ? (
        <p className="mt-1 text-xs text-muted-foreground">
          The text in the composer is sent as extra instructions.
        </p>
      ) : null}
      <textarea
        aria-label="Extra instructions"
        placeholder="Extra instructions (optional)"
        rows={2}
        className={cn(controlClass, "mt-2 h-auto w-full resize-y py-1.5")}
        value={instructions}
        onChange={(event) => setInstructions(event.target.value)}
      />
      <div className="mt-2">
        <SettingsFields
          values={{ ...settings.values, ...run }}
          issues={{
            implement: savedIssue("implement"),
            investigate: savedIssue("investigate"),
            review: savedIssue("review"),
          }}
          composerSelection={composer.selection}
          runFields={RUN_FIELDS[kind]}
          onChange={(set) => setRun((current) => ({ ...current, ...set }))}
        />
      </div>
      {sendError === null ? null : (
        <p role="alert" className="mt-2 text-sm text-destructive">
          {sendError}
        </p>
      )}
      {composer.isRunning ? (
        <p className="mt-2 text-xs text-muted-foreground">
          Wait for the current turn to finish.
        </p>
      ) : problem !== null ? (
        <p className="mt-2 text-xs text-muted-foreground">{problem}</p>
      ) : null}
      <div className="mt-3 flex justify-end gap-2">
        <Button
          variant="ghost"
          size="sm"
          onClick={onClose}
        >
          Cancel
        </Button>
        <Button
          size="sm"
          disabled={sending || problem !== null || composer.isRunning}
          onClick={() => void send()}
        >
          <Icon name={ICON} className="size-4" />
          Delegate
        </Button>
      </div>
    </div>
  );
}

// --- Settings page ----------------------------------------------------------

function GlobalSettingsSection() {
  const { settings, error, update } = useDelegateSettings({});
  if (settings === null && error === null) {
    return <p className="text-sm text-muted-foreground">Loading settings…</p>;
  }
  return (
    <>
      {error === null ? null : (
        <p role="alert" className="text-sm text-destructive">{error}</p>
      )}
      {settings === null ? null : (
        <LevelSettings level="global" settings={settings} update={update} />
      )}
    </>
  );
}

function ProjectOverridesSection() {
  const rpc = useRpc<typeof rpcContract>();
  const [projects, setProjects] = useState<
    { projectId: string; name: string; overrides: Overrides }[] | null
  >(null);
  const refetch = useCallback(() => {
    rpc.call("project_overrides_list", null).then(
      (result) => setProjects(result.projects),
      () => setProjects([]),
    );
  }, [rpc]);
  useEffect(refetch, [refetch]);
  useRealtime("settings-changed", refetch);

  if (projects === null) return null;
  if (projects.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        No project has its own values. Set them from the Delegate row beside
        any thread in that project.
      </p>
    );
  }
  return (
    <ul className="divide-y divide-border rounded-lg border border-border">
      {projects.map((project) => (
        <li
          key={project.projectId}
          className="flex items-center justify-between gap-3 px-3 py-2 text-sm"
        >
          <div className="min-w-0">
            <p className="font-medium">{project.name}</p>
            <p className="truncate text-xs text-muted-foreground">
              {Object.entries(project.overrides)
                .map(([key, value]) => `${key}=${String(value)}`)
                .join(" · ")}
            </p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Reset ${project.name} to the values for ${LEVEL_LABELS.global}`}
            onClick={() =>
              void rpc
                .call("settings_update", {
                  projectId: project.projectId,
                  level: "project",
                  set: {},
                  unset: Object.keys(project.overrides) as SettingKey[],
                })
                .then(refetch, refetch)
            }
          >
            Reset
          </Button>
        </li>
      ))}
    </ul>
  );
}

export default definePluginApp((app) => {
  app.slots.experimental_appOverlay({
    id: "settings-dialog",
    component: SettingsDialogOverlay,
  });
  app.slots.experimental_appOverlay({
    id: "run-dialog",
    component: RunDialogOverlay,
  });
  app.slots.experimental_threadContextCardRow({
    id: "delegate",
    group: ROW_GROUPS.thread,
    order: 90,
    component: DelegateCardRow,
  });
  app.composer.customize({
    id: "delegate",
    scopes: ["thread", "new-thread"],
    actions: [{ id: "delegate", component: DelegateButton }],
    plusMenu: [
      {
        id: "delegate",
        label: "Delegate…",
        icon: ICON,
        description: "Hand the task to an implementer and supervise it",
        disabled: (composer) => targetForComposer(composer) === null,
        run: ({ composer }) => openRunDialog(composer),
      },
    ],
    sendMenu: [
      {
        id: "delegate",
        label: "Send as delegated task",
        icon: ICON,
        disabled: (composer) => targetForComposer(composer) === null,
        // The skill reads the saved settings itself, so the message carries
        // only the task.
        run: ({ composer }) =>
          sendDelegate(composer, {
            settingsText: "",
            kind: "auto",
            source: composer.isEmpty ? "conversation" : "composer",
            reference: "",
            instructions: "",
          }),
      },
    ],
  });
  app.slots.settingsSection({
    id: "global-settings",
    title: "Settings for all projects",
    description: "These settings apply unless a project or thread has its own values.",
    component: GlobalSettingsSection,
  });
  app.slots.settingsSection({
    id: "project-overrides",
    title: "Projects with their own values",
    description:
      "A project's settings take precedence over the settings for all projects. Reset a project to remove its overrides.",
    component: ProjectOverridesSection,
  });
});
