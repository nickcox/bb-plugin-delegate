import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  experimental_ThreadContextCardRow as ThreadContextCardRow,
  useRealtime,
  useRpc,
  type ExperimentalThreadContextCardProps,
} from "@get-bb/plugin-sdk/app";
import type { SettingsView, TeamChange, rpcContract } from "./server.ts";
import {
  DEFAULT_SETTINGS,
  LEVEL_LABELS,
  describeSettings,
  pickerTarget,
  isProfileKey,
  teamNameSchema,
  type Level,
  type Overrides,
  type SettingKey,
} from "./settings.ts";
import { latestResult } from "./latest-result.ts";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { type Target, type Update, useDelegateSettings, useTeamPreview } from "./use-delegate-settings.ts";
import { ICON, LoadStatus, SettingsFields, TeamSelect, controlClass } from "./fields.tsx";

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
  const values = level === "thread" ? settings.values : level === "project" ? settings.projectValues : settings.levels.global;
  const hasOverride = (key: SettingKey) =>
    level === "global" ? own[key] !== DEFAULT_SETTINGS[key] : own[key] !== undefined;
  const { teams, selections } = settings;
  const selection = selections[level];
  const inherited = level === "thread" ? selections.project ?? selections.global : selections.global;
  const expected = level === "global" ? { expectedGlobal: selections.global } : {};
  const resetLabel = level === "global"
    ? "Reset to the plugin default"
    : `Reset to the value for ${level === "thread" ? "the project" : LEVEL_LABELS.global}`;
  return (
    <SettingsFields
      key={`${level}:${selection}:${inherited}`}
      target={pickerTarget(settings)}
      modelControls={teams.length > 1 && <TeamSelect teams={teams} value={selection ?? ""}
        inherit={level === "global" ? undefined : `Inherit (${teams.find(team => team.id === inherited)?.name})`}
        onChange={id => void update(level, { selection: id || null })} />}
      values={values}
      issues={settings.profileIssues[level]}
      hasOverride={hasOverride}
      onChange={(set) => void update(level, { set, ...(Object.keys(set).some(key => isProfileKey(key as SettingKey)) && expected) })}
      extra={(keys) =>
        keys.some(hasOverride) ? (
          <Button
            variant="ghost"
            size="sm"
            className="h-7 px-2 text-xs"
            aria-label={isProfileKey(keys[0]) && selection && level !== "global" ? "Reset to the selected model" : resetLabel}
            onClick={() => void update(level, { unset: keys, ...(isProfileKey(keys[0]) && expected) })}
          >
            Reset
          </Button>
        ) : null
      }
    />
  );
}

export function SettingsDialog({
  initialLevel = "thread",
  projectOnly = false,
  returnFocus,
  saving = false,
  open,
  onOpenChange,
  settings,
  error,
  update,
}: {
  initialLevel?: "thread" | "project";
  projectOnly?: boolean;
  returnFocus?: HTMLButtonElement;
  saving?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  settings: SettingsView;
  error: string | null;
  update: Update;
}) {
  const [level, setLevel] = useState(initialLevel);
  const tabs = projectOnly ? ["project"] as const : ["thread", "project"] as const;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto"
        onAfterCloseAutoFocus={() => { if (returnFocus?.isConnected) returnFocus.focus(); }}>
        <DialogHeader>
          <DialogTitle>Delegate settings</DialogTitle>
          <DialogDescription>
            {projectOnly ? "Project values take precedence over defaults for all projects."
              : <>Used when this thread runs /delegate. A value set for the thread
                takes precedence over one set for the project, which takes
                precedence over the value for all projects (Settings → Installed
                plugins → Delegate).</>}
          </DialogDescription>
        </DialogHeader>
        <div role="tablist" className="flex gap-1">
          {tabs.map((option) => (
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
        {saving && <p role="status" className="text-sm text-muted-foreground">Saving settings…</p>}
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

export function DelegateCardRow({
  threadId,
  projectId,
}: ExperimentalThreadContextCardProps) {
  const { settings, error, refetch } = useDelegateSettings({ threadId, projectId });
  return (
    <ThreadContextCardRow
      icon={ICON}
      label="Delegate"
      trailing={settings ? `${settings.profiles.implement.model || "same model"} · ${settings.values.passes}` : error ? "Retry" : "Loading…"}
      title={settings ? describeSettings(settings.values) : error ?? "Loading settings…"}
      onClick={settings === null && error !== null ? refetch : () => setOpenDialogTarget({ threadId, projectId })}
    />
  );
}

export function SettingsDialogOverlay() {
  const target = useOpenDialogTarget();
  const { settings, error, update, refetch } = useDelegateSettings(target);
  if (target === null) return null;
  if (settings === null) {
    return (
      <Dialog open onOpenChange={(open) => { if (!open) setOpenDialogTarget(null); }}>
        <DialogContent>
          <DialogTitle>Delegate settings</DialogTitle>
          <LoadStatus error={error} retry={refetch} />
        </DialogContent>
      </Dialog>
    );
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

// --- Settings page ----------------------------------------------------------

export function GlobalSettingsSection() {
  const { settings, error, update, refetch } = useDelegateSettings({});
  if (settings === null) return <LoadStatus error={error} retry={refetch} />;
  return (
    <>
      {error === null ? null : (
        <p role="alert" className="text-sm text-destructive">{error}</p>
      )}
      <LevelSettings level="global" settings={settings} update={update} />
      <ManageTeams settings={settings} refetch={refetch} />
    </>
  );
}

function ManageTeams({ settings, refetch }: { settings: SettingsView; refetch: () => void }) {
  const rpc = useRpc<typeof rpcContract>();
  const [open, setOpen] = useState(false);
  const [id, setId] = useState(settings.selections.global);
  const [name, setName] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [replacement, setReplacement] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { teams, selections } = settings;
  const team = teams.find(item => item.id === id);
  const preview = useTeamPreview(settings, open && team ? id : "");
  function choose(next: string) {
    setId(next);
    setDeleting(false);
    setReplacement("");
    setName("");
    setError(null);
  }
  async function change(input: TeamChange) {
    setPending(true);
    try {
      const result = await rpc.call("team_update", input);
      choose(result.id);
      refetch();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setPending(false);
    }
  }
  if (!open) return <Button variant="ghost" size="sm" onClick={() => {
    choose(selections.global);
    setOpen(true);
  }}>Manage teams</Button>;
  const validation = teamNameSchema.safeParse(name);
  const current = selections.global === id;
  const others = teams.filter(item => item.id !== id);
  return <fieldset disabled={pending} className="mt-3 min-w-0 space-y-2 rounded-md border p-3 text-sm">
    <legend>Manage teams</legend>
    <p>Save a copy of the global models ({teams.find(item => item.id === selections.global)?.name}). Editing a team changes it wherever it is used.</p>
    <TeamSelect label="Edit team" teams={teams} value={id} onChange={choose} />
    {!team ? <Button onClick={() => choose(selections.global)}>Return to global models</Button> : deleting ? <>
      <p>Delete {team.name}? {others.length === 1
        ? "This permanently clears all project and thread team selections. Role overrides are kept."
        : "Projects and threads using it will inherit again and keep their role overrides."}</p>
      {current && <TeamSelect label="Replacement" teams={others} value={replacement}
        inherit="Choose a replacement" onChange={setReplacement} />}
      <Button size="sm" disabled={current && !others.some(item => item.id === replacement)}
        onClick={() => void change({ action: "delete", id, confirm: true, ...(current && { replacement }) })}>Confirm deletion</Button>
      <Button size="sm" variant="ghost" onClick={() => choose(id)}>Cancel</Button>
    </> : <>
      <input className={controlClass} aria-label="Team name" placeholder="New name" value={name}
        onChange={event => { setName(event.target.value); setError(null); }} />
      {name && !validation.success && <p role="alert" className="text-destructive">{validation.error.issues[0].message}</p>}
      <div className="flex flex-wrap gap-1">
        <Button size="sm" disabled={!validation.success} onClick={() => void change({ action: "save", name })}>Save as new team</Button>
        <Button size="sm" variant="ghost" disabled={!validation.success} onClick={() => void change({ action: "rename", id, name })}>Rename</Button>
        {others.length > 0 && <Button size="sm" variant="ghost" onClick={() => setDeleting(true)}>Delete</Button>}
      </div>
      {preview.value ? <SettingsFields key={id} target={pickerTarget(settings)}
        values={{ ...preview.value.values, review: "auto" }} issues={preview.value.issues}
        runFields={["implement", "document", "investigate", "reviewer"]}
        onChange={set => void change({ action: "edit", id, set, unset: [] })}
        extra={keys => keys.some(key => preview.value!.values[key] !== "") &&
          <Button variant="ghost" size="sm" onClick={() => void change({ action: "edit", id, set: {}, unset: keys })}>Reset</Button>} />
        : <LoadStatus error={preview.error} retry={refetch} />}
    </>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
    <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>Done</Button>
  </fieldset>;
}

type ProjectOverrides = { projectId: string; name: string; overrides: Overrides; team?: string };

function ResetProject({ project, refetch }: { project: ProjectOverrides; refetch: () => void }) {
  const rpc = useRpc<typeof rpcContract>();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  async function reset() {
    setPending(true);
    setError(null);
    try {
      await rpc.call("settings_update", {
        projectId: project.projectId,
        level: "project",
        set: {},
        unset: Object.keys(project.overrides) as SettingKey[],
        ...(project.team && { selection: null }),
      });
      refetch();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setPending(false);
    }
  }
  return (
    <div>
      <Button
        variant="ghost"
        size="sm"
        aria-label={`Reset ${project.name} to the values for ${LEVEL_LABELS.global}`}
        disabled={pending}
        onClick={() => void reset()}
      >
        Reset
      </Button>
      {error !== null && <p role="alert" className="text-sm text-destructive">Could not reset {project.name}: {error}</p>}
    </div>
  );
}

export function ProjectOverridesSection() {
  const rpc = useRpc<typeof rpcContract>();
  const result = useMemo(() => latestResult<ProjectOverrides[]>(), []);
  const { value: projects, error } = useSyncExternalStore(result.subscribe, result.getSnapshot);
  const refetch = useCallback(() => {
    void result.request(async () => (await rpc.call("project_overrides_list", null)).projects);
  }, [rpc, result]);
  useEffect(refetch, [refetch]);
  useRealtime("settings-changed", refetch);

  if (projects === null || error !== null) return <LoadStatus error={error} retry={refetch} />;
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
              {project.team && `Team: ${project.team} `}
              {Object.entries(project.overrides)
                .map(([key, value]) => `${key}=${String(value)}`)
                .join(" · ")}
            </p>
          </div>
          <ResetProject project={project} refetch={refetch} />
        </li>
      ))}
    </ul>
  );
}
