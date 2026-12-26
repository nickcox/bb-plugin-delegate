import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { experimental_useSidebarThreads, useComposer, useComposers, useSdk, type PluginComposerApi } from "@get-bb/plugin-sdk/app";
import { fileScope, fileWorkspace, markdownPath, normalisePath, validateMarkdownFile } from "./markdown-files.ts";
import { MarkdownPicker } from "./markdown-picker.tsx";
import { TaskPicker, useTaskPicker } from "./task-picker.tsx";
import {
  KIND_VALUES,
  applyOverrides,
  isProfileKey,
  TASK_SOURCES,
  checkDelegateRequest,
  pickerTarget,
  type ProfileRole,
  type TaskKind,
  type TaskSource,
  type Overrides,
} from "./settings.ts";
import { defaultSource, runArguments, runFields, sendDelegate } from "./composer.ts";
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
import { SettingsDialog } from "./settings-surfaces.tsx";
import { type Target, type Update, useDelegateSettings, useTeamPreview } from "./use-delegate-settings.ts";
import {
  ICON,
  LoadStatus,
  Field,
  controlClass,
  Select,
  profileKeys,
  SettingsFields,
  TeamSelect,
} from "./fields.tsx";

const KIND_LABELS: Record<TaskKind, string> = {
  auto: "Let the supervisor choose",
  implement: "Implement",
  document: "Document",
  investigate: "Investigate",
};

// Menu predicates cannot use hooks. Publish live parentage from the overlay,
// including on mobile where the desktop button may not mount.
const parentless = new Map<string, { signal: AbortSignal; refresh?: () => Promise<void> }>();
const eligibilityListeners = new Set<() => void>();
function subscribeEligibility(listener: () => void) {
  eligibilityListeners.add(listener);
  return () => { eligibilityListeners.delete(listener); };
}

function CheckParent({ threadId, threads }: {
  threadId: string;
  threads: ReturnType<typeof experimental_useSidebarThreads>["threads"] | undefined;
}) {
  const sdk = useSdk();
  const parentId = useMemo(() => threads?.find(thread => thread.id === threadId)?.parentThreadId,
    [threads, threadId]);
  useLayoutEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    function allow(refresh?: () => Promise<void>) {
      parentless.set(threadId, { signal, refresh });
      for (const listener of eligibilityListeners) listener();
    }
    function revoke() {
      controller.abort();
      if (parentless.delete(threadId)) {
        for (const listener of eligibilityListeners) listener();
      }
    }
    // The default sidebar view includes active threads only. For a missing
    // thread, confirm the result again at send time as there is no live entry.
    async function refresh() {
      try {
        const thread = await sdk.threads.get({ threadId, signal });
        signal.throwIfAborted();
        if (thread.parentThreadId !== null) throw new Error("Delegate is unavailable in child threads.");
      } catch (error) {
        if (!signal.aborted) revoke();
        throw error;
      }
    }
    if (parentId === null) allow();
    if (parentId === undefined) {
      void refresh().then(() => { if (!signal.aborted) allow(refresh); }, () => {});
    }
    return revoke;
  }, [sdk, threadId, parentId]);
  return null;
}

/** Only threads with the skill and new threads with a selected project. */
export function targetForComposer(composer: PluginComposerApi): Target | null {
  const scope = composer.scope;
  if (scope.kind === "thread" && parentless.has(scope.threadId)) return { threadId: scope.threadId };
  if (scope.kind === "new-thread" && scope.projectId !== null) {
    return { projectId: scope.projectId };
  }
  return null;
}

export function sendFromComposer(
  composer: PluginComposerApi,
  request: Parameters<typeof sendDelegate>[1],
  isCurrent?: () => boolean,
  signal?: AbortSignal,
) {
  const target = targetForComposer(composer);
  if (!target) return;
  const eligibility = target.threadId === undefined ? undefined : parentless.get(target.threadId);
  return sendDelegate(composer, request, isCurrent, signal, eligibility);
}

// --- Composer button, dialog and menu rows ----------------------------------

type RunDialogTarget = { composerKey: string; threadId?: string; pending?: AbortController };
let openRunDialogTarget: RunDialogTarget | null = null;
const runDialogListeners = new Set<() => void>();
function setRunDialogTarget(target: RunDialogTarget | null) {
  openRunDialogTarget?.pending?.abort();
  openRunDialogTarget = target;
  for (const listener of runDialogListeners) listener();
}

export function openRunDialog(composer: PluginComposerApi) {
  const target = targetForComposer(composer);
  if (target !== null) {
    setRunDialogTarget({ composerKey: composer.key, threadId: target.threadId });
  }
}

export function DelegateButton() {
  const composer = useComposer();
  const available = useSyncExternalStore(subscribeEligibility, () => targetForComposer(composer) !== null);
  if (!available) return null;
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

export function RunDialogOverlay() {
  const target = useSyncExternalStore(
    (listener) => {
      runDialogListeners.add(listener);
      return () => runDialogListeners.delete(listener);
    },
    () => openRunDialogTarget,
  );
  const composers = useComposers();
  const { threads, status } = experimental_useSidebarThreads();
  const threadIds = new Set(composers.flatMap(({ scope }) => scope.kind === "thread" ? [scope.threadId] : []));
  const composer = composers.find(({ key }) => key === target?.composerKey);
  const available = useSyncExternalStore(subscribeEligibility, () => {
    if (!composer || !target) return false;
    const current = targetForComposer(composer);
    return current !== null && current.threadId === target.threadId;
  });
  useEffect(() => {
    if (target && !available && openRunDialogTarget === target) setRunDialogTarget(null);
  }, [available, target]);
  return <>
    {Array.from(threadIds, id => <CheckParent key={id} threadId={id} threads={status === "ready" ? threads : undefined} />)}
    {available && target && composer && <RunDialog target={target} composer={composer} />}
  </>;
}

function RunDialog({ target, composer }: { target: RunDialogTarget; composer: PluginComposerApi }) {
  const close = () => {
    if (openRunDialogTarget === target) setRunDialogTarget(null);
  };
  return (
    <Dialog open onOpenChange={(open) => { if (!open) close(); }}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto"
        onEscapeKeyDown={event => {
          // Radix sees Escape in the capture phase, before the combobox.
          if (event.target instanceof Element && event.target.closest("[data-picker-open]")) {
            event.preventDefault();
          }
        }}>
        <DelegateForm key={JSON.stringify(targetForComposer(composer))} dialog={target} composer={composer} onClose={close} />
      </DialogContent>
    </Dialog>
  );
}

function trackerProblem(tracker: Overrides["tracker"], guide: string) {
  if (tracker === "none") return "Choose a task tracker or change the task source.";
  if (tracker === "custom" && !guide.trim()) {
    return "Save a custom tracker guide in Delegate settings or choose another tracker.";
  }
  return null;
}

function DelegateForm({ dialog, composer, onClose }: {
  dialog: RunDialogTarget;
  composer: PluginComposerApi;
  onClose: () => void;
}) {
  const target = targetForComposer(composer);
  const { settings, error, saveError, refetch, update, reloadSaved, isCurrent } =
    useDelegateSettings(target, { waitForRefresh: true });
  const [editor, setEditor] = useState<{
    id: number;
    open: boolean;
    level: "thread" | "project";
    trigger: HTMLButtonElement;
  } | null>(null);
  const [pending, setPending] = useState(0);
  const [editing, setEditing] = useState<ProfileRole[]>([]);
  const onEditing = useCallback((role: ProfileRole, active: boolean) => {
    setEditing((roles) => active ? [...roles, role] : roles.filter((item) => item !== role));
  }, []);
  const isNewThread = composer.scope.kind === "new-thread";
  // A new thread has no conversation to take the task from.
  const sources = TASK_SOURCES.filter(
    (source) => !(isNewThread && source === "conversation"),
  );
  const [run, setRun] = useState<Overrides>({});
  const [teamId, setTeamId] = useState("");
  // Resume inheritance only if the selected team survived. A deleted
  // selection must still block submission until the user clears it.
  if (teamId && settings?.teams.length === 1 && settings.teams[0].id === teamId) setTeamId("");
  const preview = useTeamPreview(settings, teamId);
  const [kind, setKind] = useState<TaskKind>("auto");
  const [source, setSource] = useState<TaskSource>(defaultSource(composer));
  const sdk = useSdk();
  const scope = fileScope(composer);
  const environmentId = settings?.environmentId ?? null;
  const workspace = useMemo(() => fileWorkspace(composer, environmentId), [composer, scope, environmentId]);
  const [file, setFile] = useState({ workspace, path: "" });
  const fileInput = file.workspace === workspace ? file.path : "";
  const task = useTaskPicker(settings, workspace, scope, run.tracker);
  const reference = source === "file" ? normalisePath(fileInput) : task.value;
  const [instructions, setInstructions] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const checking = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => dialog.pending?.abort(), [dialog, composer]);
  // Watch draft changes only during validation. sendDelegate replaces the draft
  // itself and checks for subsequent edits while waiting for the editor.
  useLayoutEffect(() => () => checking.current?.abort(),
    [workspace, source, fileInput, task.value, task.selection, instructions, kind, run, teamId, settings, error, editing, composer.draft]);
  const link = (level: "thread" | "project") => (
    <button type="button" aria-haspopup="dialog" aria-label={`Edit defaults for this ${level}`}
      disabled={sending || editing.length > 0}
      className="cursor-pointer underline underline-offset-2 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      onClick={event => setEditor({ id: (editor?.id ?? 0) + 1, open: true, level, trigger: event.currentTarget })}>
      {level}
    </button>
  );
  const header = (
    <DialogHeader>
      <DialogTitle>Delegate</DialogTitle>
      <DialogDescription>
        Changes apply to this run only.
        {settings && <> Edit {!isNewThread && <>{link("thread")} or </>}{link("project")} defaults.</>}
      </DialogDescription>
    </DialogHeader>
  );
  if (settings === null || target === null) {
    return <>{header}<LoadStatus error={error} retry={refetch} /></>;
  }
  const save: Update = async (level, change) => {
    if (openRunDialogTarget !== dialog || fileScope(composer) !== scope) return;
    setPending(count => count + 1);
    try {
      await update(level, change);
    } finally {
      setPending(count => count - 1);
    }
  };
  const sourceProblem = source === "task"
    ? trackerProblem(run.tracker ?? settings.values.tracker, settings.values.trackerGuide)
    : source === "file" && "unavailable" in workspace ? workspace.hint : null;
  const { teams, selections } = settings;
  const team = teams.find(item => item.id === teamId);
  const inherited = selections.thread ?? selections.project ?? selections.global;
  const teamProblem = !teamId ? null : !team ? "The selected team was deleted. Clear the selection or choose another team."
    : preview.error ?? (preview.value ? null : "Checking models…");
  const saved = preview.value?.values ?? settings.values;
  const problem = teamProblem ?? sourceProblem ?? checkDelegateRequest({
    source,
    reference,
    draft: composer.text,
  }) ?? (source === "file" && !markdownPath(reference)
    ? "Choose a file or enter a workspace-relative .md or .markdown path." : null);

  const savedIssue = (role: ProfileRole) =>
    profileKeys(role).some((key) => run[key] !== undefined && run[key] !== saved[key])
      ? null
      : preview.value ? preview.value.issues[role] : settings.profiles[role].issue;

  const send = async () => {
    if (editor?.open || pending || composer.isRunning || sending || problem || !isCurrent() || openRunDialogTarget !== dialog) return;
    const controller = new AbortController();
    dialog.pending = controller;
    setSending(true);
    setSendError(null);
    try {
      if (source === "file" || source === "task") {
        checking.current = controller;
        if (source === "file") await validateMarkdownFile(sdk, workspace, reference, controller.signal);
        else await task.checkSelection(controller.signal);
        if (controller.signal.aborted || fileScope(composer) !== scope || !isCurrent()) return;
        checking.current = null;
      }
      const current = targetForComposer(composer);
      if (!current || current.threadId !== target.threadId || current.projectId !== target.projectId) return;
      await sendFromComposer(composer, {
        settingsText: runArguments(saved, run, kind, source, task.selectedTracker, team?.name),
        kind,
        source,
        reference,
        instructions,
      }, isCurrent, controller.signal);
      if (!controller.signal.aborted) onClose();
    } catch (cause) {
      if (!controller.signal.aborted) {
        setSendError(cause instanceof Error ? cause.message : String(cause));
      }
    } finally {
      if (dialog.pending === controller) delete dialog.pending;
      checking.current = null;
      setSending(false);
    }
  };

  return <>
    {header}
    {/* Let the drawer restore focus on close. Remount on each open to reset the selected tab. */}
    {editor && <SettingsDialog key={editor.id} open={editor.open} initialLevel={editor.level} projectOnly={isNewThread}
      returnFocus={editor.trigger} saving={pending > 0}
      onOpenChange={open => setEditor({ ...editor, open })}
      settings={settings} error={error} update={save} />}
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
            onChange={next => { setSendError(null); setSource(next); }}
          />
        </Field>
        {source === "file" ? (
          <Field label="Path">
            {"unavailable" in workspace ? <span className="text-muted-foreground">Unavailable</span> : (
              <MarkdownPicker key={`${scope}:${environmentId}`} workspace={workspace} value={fileInput}
                onChange={path => { setSendError(null); setFile({ workspace, path }); }} />
            )}
          </Field>
        ) : source === "task" ? (
          <Field label="Task ID or selector">
            <TaskPicker key={task.key} picker={task} onEdit={() => setSendError(null)} />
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
          target={pickerTarget(settings)}
          onEditing={onEditing}
          key={teamId}
          modelsReady={!teamProblem}
          modelControls={<>
            {teams.length > 1 && <TeamSelect teams={teams} value={teamId}
              inherit={`Inherit (${teams.find(item => item.id === inherited)?.name})`} onChange={setTeamId} />}
            {teamId && (!team || preview.error) && <Button size="sm" variant="ghost" onClick={() => setTeamId("")}>Clear selection</Button>}
          </>}
          values={{ ...saved, ...run }}
          extra={keys => isProfileKey(keys[0]) && keys.some(key => run[key] !== undefined) &&
            <Button size="sm" variant="ghost" onClick={() => setRun(current => applyOverrides(current, { unset: keys }))}>Reset</Button>}
          issues={{
            implement: savedIssue("implement"),
            document: savedIssue("document"),
            investigate: savedIssue("investigate"),
            review: savedIssue("review"),
          }}
          composerSelection={composer.selection}
          runFields={runFields(kind, run.review ?? settings.values.review, source, run.land ?? settings.values.land)}
          onChange={set => {
            if (set.tracker !== undefined) setSendError(null);
            setRun(current => ({ ...current, ...set }));
          }}
        />
      </div>
      {!editor?.open && pending > 0 && <p role="status" className="text-sm text-muted-foreground">Saving settings…</p>}
      {!editor?.open && !pending && error !== null && (
        <LoadStatus error={saveError ? `Could not save settings. Retry to reload saved values. ${error}`
          : `Could not refresh settings. Retry before sending. ${error}`} retry={reloadSaved} />
      )}
      {sendError === null ? null : (
        <p role="alert" className="mt-2 text-sm text-destructive [overflow-wrap:anywhere]">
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
          disabled={editor?.open || pending > 0 || sending || editing.length > 0 || error !== null || problem !== null || composer.isRunning}
          onClick={() => void send()}
        >
          <Icon name={ICON} className="size-4" />
          {sending && source === "file" ? "Checking and sending…" : "Delegate"}
        </Button>
      </div>
    </div>
  </>;
}
