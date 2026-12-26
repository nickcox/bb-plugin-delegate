import { Fragment, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import {
  experimental_ProviderModelPicker as ProviderModelPicker,
  useRpc,
  type ExperimentalProviderModelPickerValue,
  type PluginComposerApi,
} from "@get-bb/plugin-sdk/app";
import type { SettingsView, rpcContract } from "./server.ts";
import {
  COMMIT_HISTORY_VALUES,
  LAND_VALUES,
  MAX_PARALLEL,
  MAX_PASSES,
  MIN_PARALLEL,
  MIN_PASSES,
  SPLIT_VALUES,
  DELEGATION_VALUES,
  PROFILE_KEYS,
  REVIEW_VALUES,
  TRACKER_VALUES,
  TRACKER_UPDATES_VALUES,
  isSameAsThread,
  type pickerTarget,
  type DelegateSettings,
  type ProfileRole,
  type Level,
  type Overrides,
  type SettingKey,
} from "./settings.ts";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

export const ICON = "delegate/delegate";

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
  independent: "Every change",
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

export function LoadStatus({ error, retry }: { error: string | null; retry: () => void }) {
  if (error === null) return <p className="text-sm text-muted-foreground">Loading settings…</p>;
  return (
    <div role="alert" className="text-sm text-destructive">
      {error} <Button variant="ghost" size="sm" onClick={retry}>Retry</Button>
    </div>
  );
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

export function Field({ label, description, children }: {
  label: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <div className={cn(
      "flex gap-x-3 gap-y-1 py-1.5 text-sm",
      description === undefined ? "items-center justify-between" : "flex-col",
    )}>
      <div className={cn("text-muted-foreground", description !== undefined && "min-w-0")}>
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

export const controlClass =
  "h-8 rounded-md border border-input bg-transparent px-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring";

export function Select<Value extends string>({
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

export function TeamSelect({ teams, value, onChange, inherit, label = "Team" }: {
  teams: SettingsView["teams"];
  value: string;
  onChange: (id: string) => void;
  inherit?: string;
  label?: string;
}) {
  return <Field label={label}>
    <select aria-label={label} className={cn(controlClass, "min-w-0 max-w-full truncate")}
      value={value} onChange={event => onChange(event.target.value)}>
      {inherit && <option value="">{inherit}</option>}
      {teams.map(team => <option key={team.id} value={team.id}>{team.name}</option>)}
    </select>
  </Field>;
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
type Editing = (role: ProfileRole, editing: boolean) => void;

function ProfilePicker({
  target,
  onEditing,
  role,
  values,
  onChange,
  composerSelection,
  issue,
}: {
  role: ProfileRole;
  target: ReturnType<typeof pickerTarget>;
  onEditing?: Editing;
  values: DelegateSettings;
  onChange: (set: Overrides) => void;
  composerSelection?: PluginComposerApi["selection"];
  issue: string | null;
}) {
  const [draft, setDraft] =
    useState<ExperimentalProviderModelPickerValue | null>(null);
  const rpc = useRpc<typeof rpcContract>();
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef(0);
  // Changing target or resetting a profile remounts this picker. Ignore any
  // response for the old selection before it can update the new form.
  useLayoutEffect(() => () => { request.current++; }, []);
  const editing = draft !== null || checking;
  useLayoutEffect(() => {
    if (!editing || !onEditing) return;
    onEditing(role, true);
    return () => onEditing(role, false);
  }, [editing, role, onEditing]);
  const keys = PROFILE_KEYS[role];
  const set = (provider: string, model: string, reasoning: string) => {
    onChange({
      [keys.provider]: provider,
      [keys.model]: model,
      [keys.reasoning]: reasoning,
    } as Overrides);
  };

  const choose = async (next: ExperimentalProviderModelPickerValue) => {
    const id = ++request.current;
    setDraft(next);
    setError(null);
    if (!next.providerId || !next.model) return;
    setChecking(true);
    try {
      const profile = await rpc.call("profile_pick", {
        ...target.input, provider: next.providerId, model: next.model, reasoning: next.reasoningLevel,
      });
      if (id !== request.current) return;
      if (profile.issue) {
        setError(profile.issue);
        return;
      }
      set(profile.provider, profile.model, profile.reasoning);
      setDraft(null);
    } catch (cause) {
      if (id === request.current) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (id === request.current) setChecking(false);
    }
  };

  const useSupervisorModel = (
    <Button
      variant="ghost"
      size="sm"
      className="h-7 px-2 text-xs"
      aria-label="Use the supervisor thread's own model"
      onClick={() => {
        request.current++;
        setDraft(null);
        setChecking(false);
        set("", "", "");
      }}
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
              void choose({
                providerId: composerSelection.providerId ?? "",
                model: composerSelection.model ?? "",
                reasoningLevel: composerSelection.reasoningLevel ?? "",
              });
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
  const selection = draft ?? {
    providerId: values[keys.provider],
    model: values[keys.model],
    reasoningLevel: values[keys.reasoning],
  };
  return (
    <>
      <ProviderModelPicker
        routing={target.routing}
        align="end"
        className="min-w-0 overflow-hidden"
        value={selection}
        disabled={checking}
        onChange={(next) => {
          // BB can report the displayed selection again with a default service tier.
          if (
            next.providerId === selection.providerId &&
            next.model === selection.model &&
            next.reasoningLevel === selection.reasoningLevel
          ) return;

          // BB selects a default model when switching providers. Let the user confirm it first.
          if (draft === null && next.providerId === values[keys.provider]) {
            void choose(next);
          } else {
            setError(null);
            setDraft(next);
          }
        }}
      />
      {draft === null ? useSupervisorModel : (
        <>
          {usesThread && useSupervisorModel}
          {error && <span role="alert" className="text-xs text-destructive">{error}</span>}
          <Button variant="ghost" size="sm" onClick={() => {
            request.current++;
            setChecking(false);
            setError(null);
            setDraft(null);
          }}>
            Cancel
          </Button>
          <Button
            size="sm"
            disabled={checking || !draft.providerId || !draft.model}
            onClick={() => void choose(draft)}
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
  document: "Document",
  investigate: "Investigator",
  review: "Reviewer",
};

export const profileKeys = (role: ProfileRole): SettingKey[] =>
  Object.values(PROFILE_KEYS[role]);

const SETTINGS_SECTIONS = [
  { title: "Delegation", fields: ["delegation"] },
  { title: "Models", fields: ["implement", "document", "investigate", "reviewer"] },
  { title: "Review and results", fields: ["review", "passes", "land", "commitHistory"] },
  { title: "Planning and tasks", fields: ["split", "parallel", "tracker", "trackerUpdates", "trackerGuide"] },
] as const;

type SettingsField = (typeof SETTINGS_SECTIONS)[number]["fields"][number];

const MORE_FIELDS = ["passes", "parallel", "trackerUpdates", "trackerGuide"] as const;
const FIELD_DESCRIPTIONS: Record<SettingsField, string> = {
  delegation: "When the agent should delegate work instead of doing it itself.",
  implement: "Provider, model and reasoning level for implementation tasks.",
  document: "Provider, model and reasoning level for documentation-only changes.",
  investigate: "Provider, model and reasoning level for investigation tasks.",
  reviewer: "Provider, model and reasoning level for independent reviews.",
  review: "When a separate reviewer checks changes.",
  passes: "How many fix or follow-up rounds the supervisor allows per task before asking you.",
  land: "Whether to leave the branch, fast-forward the base branch or open a pull request.",
  commitHistory: "How to organise task commits after review. Repository instructions take precedence.",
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
export function SettingsFields({
  target,
  onEditing,
  values,
  onChange,
  runFields,
  extra,
  issues,
  composerSelection,
  hasOverride,
  modelControls,
  modelsReady = true,
}: {
  modelControls?: ReactNode;
  modelsReady?: boolean;
  values: DelegateSettings;
  onChange: (set: Overrides) => void;
  target: ReturnType<typeof pickerTarget>;
  onEditing?: Editing;
  runFields?: readonly SettingsField[];
  extra?: (keys: SettingKey[]) => ReactNode;
  issues: SettingsView["profileIssues"][Level];
  composerSelection?: PluginComposerApi["selection"];
  hasOverride?: (key: SettingKey) => boolean;
}) {
  const isVisible = (field: SettingsField) => {
    if (runFields !== undefined && !runFields.includes(field)) return false;
    if (field === "commitHistory") return values.land !== "none";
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
  const passesLabel = runFields && !runFields.includes("land") ? "Most follow-ups" : "Most fix passes";
  const landLabel = runFields === undefined ? "What to do with accepted work" : "Accepted work";
  const profileField = (role: ProfileRole) => (
    <div>
      <Field label={PROFILE_LABELS[role]} description={description(role === "review" ? "reviewer" : role)}>
        <ProfilePicker
          key={JSON.stringify([target, role, ...profileKeys(role).map((key) => values[key])])}
          target={target}
          onEditing={onEditing}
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
    document: profileField("document"),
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
      <Field label={passesLabel} description={description("passes")}>
        <WholeNumberInput
          label={passesLabel}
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
    commitHistory: (
      <Field label="Commit history" description={description("commitHistory")}>
        <Select
          label="Commit history"
          value={values.commitHistory}
          options={COMMIT_HISTORY_VALUES}
          labels={{
            repo: "Repository default",
            group: "Group related changes",
            single: "One commit per task",
            preserve: "Preserve commits",
          }}
          onChange={(commitHistory) => onChange({ commitHistory })}
        />
        {extra?.(["commitHistory"])}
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
              {title === "Models" && modelControls}
              {(title !== "Models" || modelsReady) && renderFields(visible)}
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
