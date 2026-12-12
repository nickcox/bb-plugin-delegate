import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";

const id = z.string().min(1).max(256).regex(/^[a-zA-Z0-9_-]+$/);
const taskScopeSchema = z.strictObject({
  projectId: id,
  tracker: z.enum(["auto", "bb-tasks"]),
  override: z.boolean(),
  workspace: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("thread"), threadId: id, environmentId: id.nullable() }),
    z.strictObject({ kind: z.literal("reuse"), environmentId: id }),
    z.strictObject({ kind: z.literal("checkout"), hostId: id.optional() }),
    z.strictObject({ kind: z.literal("unavailable") }),
  ]),
});
export type TaskScope = z.infer<typeof taskScopeSchema>;
export const discoveryInput = taskScopeSchema.extend({ expectedTrackerProjectId: id.optional() });

const suggestion = z.object({
  id, title: z.string().optional(), status: z.string().optional(), priority: z.string().optional(),
});
export const discoverySchema = z.union([
  z.object({ trackerProjectId: id, tasks: z.array(suggestion), truncated: z.boolean() }),
  z.object({ message: z.string(), retry: z.boolean() }),
]);
export type Discovery = z.infer<typeof discoverySchema>;

type Sdk = BbPluginApi["sdk"];
const statuses = ["backlog", "todo", "in_progress", "in_review"] as const;
const projectsSchema = z.object({
  projects: z.array(z.object({ id, linkedBbProjectId: z.string().startsWith("proj_").nullable() })),
});
const pageSize = 500;
const pageSchema = z.object({
  tasks: z.array(z.object({
    projectId: id, key: z.string().regex(/^[A-Z][A-Z0-9]{0,9}-[1-9]\d*$/), title: z.string(),
    status: z.enum(statuses), priority: z.enum(["urgent", "high", "medium", "low", "none"]),
  })).max(pageSize),
  nextCursor: z.string().min(1).nullable(),
});

async function listTasks(sdk: Sdk, bbProjectId: string, signal: AbortSignal,
  expectedTrackerProjectId?: string): Promise<Discovery> {
  const { projects } = await sdk.plugins.callRpc({
    pluginId: "tasks", method: "listProjects", input: {}, outputSchema: projectsSchema, signal,
  });
  const linked = projects.filter(project => project.linkedBbProjectId === bbProjectId);
  if (linked.length !== 1) return {
    message: linked.length ? "Several bb Tasks projects are linked to this project."
      : "No bb Tasks project is linked. Open a task in bb Tasks, choose Dispatch target → Link a bb project and select this project.",
    retry: true,
  };
  const projectId = linked[0].id;
  // Recheck the link on send, not task existence or readiness.
  if (expectedTrackerProjectId !== undefined) {
    return expectedTrackerProjectId === projectId
      ? { trackerProjectId: projectId, tasks: [], truncated: false }
      : { message: "The linked bb Tasks project changed. Reload the list and choose again.", retry: true };
  }
  const tasks = new Map<string, z.infer<typeof suggestion>>();
  let cursor: string | null = null;
  // Bound calls as well as rows, even if a service returns short pages.
  for (let page = 0; page < 4; page++) {
    signal.throwIfAborted();
    const result: z.infer<typeof pageSchema> = await sdk.plugins.callRpc({
      pluginId: "tasks", method: "listTasks", signal, outputSchema: pageSchema,
      input: { projectId, statuses: [...statuses], limit: pageSize, ...(cursor ? { cursor } : {}) },
    });
    for (const task of result.tasks) {
      if (task.projectId !== projectId) throw new Error("Unexpected task project");
      tasks.set(task.key, { id: task.key, title: task.title, status: task.status, priority: task.priority });
    }
    cursor = result.nextCursor;
    if (!cursor) break;
  }
  return { trackerProjectId: projectId, tasks: [...tasks.values()], truncated: cursor !== null };
}

async function detect(sdk: Sdk, scope: TaskScope, signal: AbortSignal) {
  const { workspace, projectId, tracker } = scope;
  let root: string | null | undefined;
  let hostId: string | null | undefined;
  if (workspace.kind === "thread" && tracker === "bb-tasks") return tracker;
  if (workspace.kind === "reuse" || workspace.kind === "thread") {
    if (!workspace.environmentId) return "unavailable";
    const environment = await sdk.environments.get({ environmentId: workspace.environmentId, signal });
    if (environment.projectId !== projectId || environment.status !== "ready") {
      throw new Error("Invalid workspace");
    }
    root = environment.path;
    hostId = environment.hostId;
  } else {
    const project = await sdk.projects.get({ projectId, signal });
    if (tracker === "auto" && workspace.kind === "checkout") {
      hostId = workspace.hostId ?? (await sdk.system.config({ signal })).primaryHostId;
      root = project.sources.find(source => source.hostId === hostId)?.path;
    }
  }
  if (tracker === "bb-tasks") return tracker;
  if (!hostId || !root) return "unavailable";
  const path = `${root.replace(/[\\/]$/, "")}/.taskmd.yaml`;
  const { existence } = await sdk.hosts.pathsExist({ hostId, paths: [root, path], signal });
  if (existence[root] !== true || typeof existence[path] !== "boolean") throw new Error("Unknown workspace");
  return existence[path] ? "taskmd" : "bb-tasks";
}

export async function discoverTasks(sdk: Sdk, scope: z.infer<typeof discoveryInput>, signal: AbortSignal,
  current: () => Promise<boolean>): Promise<Discovery> {
  const changed = { message: "The tracker or workspace changed. Reopen Delegate.", retry: false };
  try {
    if (!await current()) return changed;
    const tracker = await detect(sdk, scope, signal);
    if (tracker === "unavailable") return { message: "Start the thread first to detect the tracker.", retry: false };
    if (tracker === "taskmd") return { message: "This workspace uses taskmd. Enter an ID or selector.", retry: false };
    let result: Discovery;
    try {
      result = await listTasks(sdk, scope.projectId, signal, scope.expectedTrackerProjectId);
    } catch {
      return { message: "Could not list tasks. Check that bb Tasks is available and compatible.", retry: true };
    }
    return await current() ? result : changed;
  } catch {
    return { message: "Could not verify the workspace or tracker.", retry: true };
  }
}
