import { useMemo, useState } from "react";
import { useRpc } from "@get-bb/plugin-sdk/app";
import type { rpcContract, SettingsView } from "./server.ts";
import type { Discovery, TaskScope } from "./task-discovery.ts";
import type { Workspace } from "./markdown-files.ts";
import type { Overrides } from "./settings.ts";
import { Picker } from "./picker.tsx";
import { controlClass } from "./fields.tsx";
import { cn } from "@/lib/utils";

function taskScope(settings: SettingsView | null, workspace: Workspace, override: Overrides["tracker"]): TaskScope | null {
  const tracker = override ?? settings?.values.tracker;
  if (!settings?.projectId || (tracker !== "auto" && tracker !== "bb-tasks")) return null;
  const { threadId, projectId, environmentId } = settings;
  return {
    projectId, tracker, override: override !== undefined && override !== settings.values.tracker,
    workspace: threadId ? { kind: "thread", threadId, environmentId }
      : "environmentId" in workspace ? { kind: "reuse", environmentId: workspace.environmentId }
      : "unavailable" in workspace ? { kind: "unavailable" }
      : workspace.hostId ? { kind: "checkout", hostId: workspace.hostId } : { kind: "checkout" },
  };
}

// Keep the list when changing task source, but never reuse an answer or a
// selection from a previous workspace, even if the user switches back.
export function useTaskPicker(settings: SettingsView | null, workspace: Workspace, fileScope: string,
  override: Overrides["tracker"]) {
  const rpc = useRpc<typeof rpcContract>();
  const scope = taskScope(settings, workspace, override);
  const key = JSON.stringify([fileScope, scope]);
  const token = useMemo(() => Symbol(), [key]);
  const [entry, setEntry] = useState<{
    value: string; selected?: { token: symbol; trackerProjectId: string };
  }>({ value: "" });
  const [cache, setCache] = useState<{ token: symbol; result?: Discovery }>();
  const current = cache?.token === token ? cache : undefined;
  const list = current?.result && "tasks" in current.result ? current.result : null;
  const value = !entry.selected || (entry.selected.token === token && entry.selected.trackerProjectId === list?.trackerProjectId)
    ? entry.value : "";
  async function load() {
    if (!scope) return;
    const request = { token };
    setCache(request);
    let result: Discovery;
    try {
      result = await rpc.call("task_discover", scope);
    } catch {
      result = { message: "Could not load tasks. Enter an ID or selector.", retry: true };
    }
    setCache(previous => previous === request ? { token, result } : previous);
    if (entry.selected?.token === token && ("message" in result || result.trackerProjectId !== entry.selected.trackerProjectId)) {
      setEntry(previous => previous === entry ? { value: "" } : previous);
    }
  }
  async function checkSelection() {
    if (!scope || entry.selected?.token !== token) return;
    const result = await rpc.call("task_discover", { ...scope, expectedTrackerProjectId: entry.selected.trackerProjectId });
    if ("message" in result) {
      setEntry(previous => previous === entry ? { value: "" } : previous);
      setCache(previous => previous === current ? { token, result } : previous);
      throw new Error(result.message);
    }
  }
  return {
    key, value, scope, checkSelection, list, result: current?.result,
    open: () => { if (!current) void load(); }, refresh: load,
    change: (value: string) => setEntry({ value }),
    choose: (value: string) => {
      if (list) setEntry({ value, selected: { token, trackerProjectId: list.trackerProjectId } });
    },
  };
}

export function TaskPicker({ picker, onEdit }: { picker: ReturnType<typeof useTaskPicker>; onEdit: () => void }) {
  const { scope, result, list, value } = picker;
  function change(text: string) {
    onEdit();
    picker.change(text);
  }
  const label = "Task ID or selector";
  const placeholder = "DOC-12, next, or next:<goal-id>";
  if (!scope) return <input aria-label={label} className={cn(controlClass, "w-64 min-w-0 max-w-full")}
    placeholder={placeholder} value={value} onChange={event => change(event.target.value)} />;

  const query = value.trim().toLowerCase();
  const items = list?.tasks.filter(task => task.id.toLowerCase().includes(query) || task.title?.toLowerCase().includes(query)) ?? [];
  const status = !result ? "Loading tasks…" : "message" in result ? result.message
    : result.truncated ? `Matches: ${items.length}. Searching only the first ${result.tasks.length} open tasks.`
    : !result.tasks.length ? "No open tasks." : !items.length ? "No matching tasks."
    : items.length === 1 ? "1 task" : `${items.length} tasks`;
  const checkout = scope.tracker === "auto" && scope.workspace.kind === "checkout";
  return (
    <Picker label={label} listLabel="Open tasks" placeholder="Search by key or title, or enter an ID"
      hint={`Or enter next or next:<goal-id>.${checkout ? " Detecting the tracker in the project checkout. A new workspace may differ." : ""}`}
      value={value} onChange={change} onChoose={task => { onEdit(); picker.choose(task.id); }} onOpen={picker.open}
      items={items} itemKey={task => task.id} render={task => (
        <>
          <span className="font-medium">{task.id}</span> {task.title}
          <span className="block text-xs text-muted-foreground">
            {[task.status?.replaceAll("_", " "), task.priority && `Priority: ${task.priority}`].filter(Boolean).join(" · ")}
          </span>
        </>
      )}
      busy={!result} status={status} partial={list?.truncated}
      action={result && ("tasks" in result || result.retry) ? {
        label: list ? "Refresh" : "Retry", run: picker.refresh,
      } : undefined}
    />
  );
}
