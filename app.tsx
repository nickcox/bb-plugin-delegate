// bb-plugin-delegate – frontend entry.
//
// Adds three things to bb:
// - a Delegate row in the thread context card that shows the settings that
//   apply to the thread and opens a dialog to change them for the thread or
//   its project
// - a Delegate button, `+` menu row and send menu row in the composer, which
//   send the draft as `/delegate <task>`, with any values changed for this run
// - a section on the plugin's settings page listing project overrides
import {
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
  useRealtime,
  useRpc,
  type ExperimentalThreadContextCardProps,
  type PluginComposerApi,
} from "@get-bb/plugin-sdk/app";
import type { SettingsView, rpcContract } from "./server.ts";
import {
  LAND_VALUES,
  LEVEL_LABELS,
  MAX_PASSES,
  MIN_PASSES,
  SPLIT_VALUES,
  TASK_SOURCES,
  buildDelegateArguments,
  buildDelegateMessage,
  checkDelegateRequest,
  type DelegateRequest,
  type DelegateSettings,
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

const POPUP_ID = "delegate";
const ICON = "Bot";
const IMPLEMENTER_KEYS = ["provider", "model", "reasoning"] as const;

const LAND_LABELS: Record<DelegateSettings["land"], string> = {
  none: "Leave the branch",
  ff: "Fast-forward the base branch",
  pr: "Open a pull request",
};
const SPLIT_LABELS: Record<DelegateSettings["split"], string> = {
  auto: "When parts are separate",
  off: "Never",
};

type Target = { threadId?: string; projectId?: string };
type Update = (
  level: Level,
  change: { set?: Overrides; unset?: SettingKey[] },
) => Promise<void>;

/** The settings for a thread or project, refreshed after any change. */
function useDelegateSettings(target: Target | null) {
  const rpc = useRpc<typeof rpcContract>();
  const [settings, setSettings] = useState<SettingsView | null>(null);
  const [error, setError] = useState<string | null>(null);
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
    if (threadId === undefined && projectId === undefined) return;
    rpc.call("settings_get", ids).then((result) => {
      setSettings(result);
      setError(null);
    }, report);
  }, [rpc, ids, threadId, projectId]);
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
 * The popup renders inside bb's composer form. Keep Enter in its fields from
 * submitting the form or reaching the composer's own keyboard handling; in a
 * textarea, Enter still adds a new line.
 */
function stopFormSubmit(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== "Enter") return;
  event.stopPropagation();
  if (!(event.currentTarget instanceof HTMLTextAreaElement)) {
    event.preventDefault();
  }
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 py-1.5 text-sm">
      <span className="shrink-0 whitespace-nowrap text-muted-foreground">
        {label}
      </span>
      <div className="flex min-w-0 items-center justify-end gap-1.5">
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

function PassesInput({
  value,
  onChange,
}: {
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <input
      type="number"
      aria-label="Most fix passes"
      min={MIN_PASSES}
      max={MAX_PASSES}
      step={1}
      className={cn(controlClass, "w-16")}
      value={value}
      onChange={(event) => {
        const next = Number(event.target.value);
        if (Number.isInteger(next) && next >= MIN_PASSES && next <= MAX_PASSES) {
          onChange(next);
        }
      }}
    />
  );
}

type Implementer = Pick<DelegateSettings, "provider" | "model" | "reasoning">;

function ImplementerPicker({
  values,
  onChange,
}: {
  values: Implementer;
  onChange: (next: Implementer) => void;
}) {
  return (
    <ProviderModelPicker
      align="end"
      value={{
        providerId: values.provider,
        model: values.model,
        reasoningLevel: values.reasoning,
      }}
      onChange={(next) =>
        onChange({
          provider: next.providerId,
          model: next.model,
          reasoning: next.reasoningLevel,
        })
      }
    />
  );
}

/**
 * The four settings as form fields; `extra` adds a control after each.
 * `className` sets the layout: one divided column by default.
 */
function SettingsFields({
  values,
  onChange,
  extra,
  className = "divide-y divide-border",
}: {
  values: DelegateSettings;
  onChange: (set: Overrides) => void;
  extra?: (keys: SettingKey[]) => ReactNode;
  className?: string;
}) {
  return (
    <div className={className}>
      <Field label="Implementer">
        <ImplementerPicker values={values} onChange={onChange} />
        {extra?.([...IMPLEMENTER_KEYS])}
      </Field>
      <Field label="Most fix passes">
        <PassesInput
          value={values.passes}
          onChange={(passes) => onChange({ passes })}
        />
        {extra?.(["passes"])}
      </Field>
      <Field label="Accepted work">
        <Select
          label="Accepted work"
          value={values.land}
          options={LAND_VALUES}
          labels={LAND_LABELS}
          onChange={(land) => onChange({ land })}
        />
        {extra?.(["land"])}
      </Field>
      <Field label="Divide into tasks">
        <Select
          label="Divide into tasks"
          value={values.split}
          options={SPLIT_VALUES}
          labels={SPLIT_LABELS}
          onChange={(split) => onChange({ split })}
        />
        {extra?.(["split"])}
      </Field>
    </div>
  );
}

// --- Thread context card row and settings dialog ----------------------------

/**
 * One level's settings. A value is either set at this level or comes from
 * the level below; Reset goes back to the value from the level below.
 */
function LevelSettings({
  level,
  settings,
  update,
}: {
  level: "thread" | "project";
  settings: SettingsView;
  update: Update;
}) {
  const own = settings.levels[level];
  const below: DelegateSettings =
    level === "thread"
      ? { ...settings.levels.global, ...settings.levels.project }
      : settings.levels.global;
  const belowLabel = level === "thread" ? "the project" : LEVEL_LABELS.global;
  return (
    <SettingsFields
      values={{ ...below, ...own }}
      onChange={(set) => void update(level, { set })}
      extra={(keys) =>
        keys.some((key) => own[key] !== undefined) ? (
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs"
            aria-label={`Reset to the value for ${belowLabel}`}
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
      <DialogContent className="max-w-lg">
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
      trailing={`${settings.values.model} · ${settings.values.passes}`}
      title={settings.summary}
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

// --- Composer button, popup and menu rows -----------------------------------

function DelegateButton() {
  const composer = useComposer();
  if (targetForComposer(composer) === null) return null;
  return (
    <Button
      variant="ghost"
      size="icon"
      className="size-8 text-muted-foreground hover:text-foreground"
      aria-label="Delegate…"
      onClick={() => composer.experimental_openPopup(POPUP_ID)}
    >
      <Icon name={ICON} className="size-4" />
    </Button>
  );
}

const SOURCE_LABELS: Record<TaskSource, string> = {
  conversation: "Next steps agreed in this conversation",
  composer: "Text in the composer",
  file: "A Markdown file",
  task: "A bb task",
};

function DelegatePopup() {
  const composer = useComposer();
  const { settings, error } = useDelegateSettings(targetForComposer(composer));
  const isNewThread = composer.scope.kind === "new-thread";
  // A new thread has no conversation to take the task from.
  const sources = TASK_SOURCES.filter(
    (source) => !(isNewThread && source === "conversation"),
  );
  const [run, setRun] = useState<Overrides>({});
  const [source, setSource] = useState<TaskSource>(
    composer.isEmpty && !isNewThread ? "conversation" : "composer",
  );
  const [reference, setReference] = useState("");
  const [instructions, setInstructions] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  if (settings === null) {
    return (
      <div className="p-3 text-sm text-muted-foreground">
        {error ?? "Loading settings…"}
      </div>
    );
  }
  const problem = checkDelegateRequest({
    source,
    reference,
    draft: composer.text,
  });

  const send = async () => {
    setSending(true);
    setSendError(null);
    try {
      await sendDelegate(composer, {
        settingsText: buildDelegateArguments(settings.values, run, ""),
        source,
        reference,
        instructions,
      });
      composer.experimental_closePopup();
    } catch (cause) {
      setSendError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="@container w-full p-3">
      <p className="text-sm font-medium">Delegate</p>
      <p className="mt-0.5 text-xs text-muted-foreground">
        Changes here apply to this run only.
      </p>
      <div className="mt-2 divide-y divide-border">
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
          <Field label={source === "file" ? "Path" : "Task key"}>
            <input
              aria-label={source === "file" ? "File path" : "bb task key"}
              className={cn(controlClass, "w-64 min-w-0 max-w-full")}
              placeholder={
                source === "file" ? "docs/plan.md (in the workspace)" : "DOC-12"
              }
              value={reference}
              onChange={(event) => setReference(event.target.value)}
              onKeyDown={stopFormSubmit}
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
        onKeyDown={stopFormSubmit}
      />
      <div className="mt-2">
        <SettingsFields
          values={{ ...settings.values, ...run }}
          onChange={(set) => setRun((current) => ({ ...current, ...set }))}
          className="grid gap-x-8 @2xl:grid-cols-2"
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
          onClick={() => composer.experimental_closePopup()}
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

// --- Settings page: project overrides ---------------------------------------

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
    experimental_popups: [
      { id: POPUP_ID, label: "Delegate", component: DelegatePopup },
    ],
    plusMenu: [
      {
        id: "delegate",
        label: "Delegate…",
        icon: ICON,
        description: "Hand the task to an implementer and supervise it",
        disabled: (composer) => targetForComposer(composer) === null,
        run: ({ composer }) => {
          composer.experimental_openPopup(POPUP_ID);
        },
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
            source: composer.isEmpty ? "conversation" : "composer",
            reference: "",
            instructions: "",
          }),
      },
    ],
  });
  app.slots.settingsSection({
    id: "project-overrides",
    title: "Projects with their own values",
    description:
      "A value set for one project takes precedence over the values above for every thread in that project.",
    component: ProjectOverridesSection,
  });
});
