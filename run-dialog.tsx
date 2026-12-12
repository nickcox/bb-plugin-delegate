import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { useComposer, useComposers, type PluginComposerApi } from "@get-bb/plugin-sdk/app";
import {
  KIND_VALUES,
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
import { type Target, useDelegateSettings } from "./use-delegate-settings.ts";
import {
  ICON,
  LoadStatus,
  Field,
  controlClass,
  Select,
  profileKeys,
  SettingsFields,
} from "./fields.tsx";

const KIND_LABELS: Record<TaskKind, string> = {
  auto: "Let the supervisor choose",
  implement: "Implement",
  investigate: "Investigate",
};

/** The thread or project a composer delegates from; null for other editors. */
export function targetForComposer(composer: PluginComposerApi): Target | null {
  const scope = composer.scope;
  if (scope.kind === "thread") return { threadId: scope.threadId };
  if (scope.kind === "new-thread" && scope.projectId !== null) {
    return { projectId: scope.projectId };
  }
  return null;
}

// --- Composer button, dialog and menu rows ----------------------------------

type RunDialogTarget = { composerKey: string };
let openRunDialogTarget: RunDialogTarget | null = null;
const runDialogListeners = new Set<() => void>();
function setRunDialogTarget(target: RunDialogTarget | null) {
  openRunDialogTarget = target;
  for (const listener of runDialogListeners) listener();
}

export function openRunDialog(composer: PluginComposerApi) {
  if (targetForComposer(composer) !== null) {
    setRunDialogTarget({ composerKey: composer.key });
  }
}

export function DelegateButton() {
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

export function RunDialogOverlay() {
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
        <DelegateForm key={JSON.stringify(targetForComposer(composer))} composer={composer} onClose={close} />
      </DialogContent>
    </Dialog>
  );
}

function DelegateForm({ composer, onClose }: {
  composer: PluginComposerApi;
  onClose: () => void;
}) {
  const target = targetForComposer(composer);
  const { settings, error, refetch } = useDelegateSettings(target);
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
  const [kind, setKind] = useState<TaskKind>("auto");
  const [source, setSource] = useState<TaskSource>(defaultSource(composer));
  const [reference, setReference] = useState("");
  const [instructions, setInstructions] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  if (settings === null || target === null) {
    return <LoadStatus error={error} retry={refetch} />;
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
        settingsText: runArguments(settings.values, run, kind),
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
          target={pickerTarget(settings)}
          onEditing={onEditing}
          values={{ ...settings.values, ...run }}
          issues={{
            implement: savedIssue("implement"),
            investigate: savedIssue("investigate"),
            review: savedIssue("review"),
          }}
          composerSelection={composer.selection}
          runFields={runFields(kind, run.review ?? settings.values.review)}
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
          disabled={sending || editing.length > 0 || problem !== null || composer.isRunning}
          onClick={() => void send()}
        >
          <Icon name={ICON} className="size-4" />
          Delegate
        </Button>
      </div>
    </div>
  );
}
