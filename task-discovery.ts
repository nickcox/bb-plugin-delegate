import type { BbPluginApi, ExperimentalHostClient } from "@get-bb/plugin-sdk";
import { createHash } from "node:crypto";
import { failures, type hostContract } from "./taskmd-contract.ts";
import { z } from "zod";
import { id, suggestion, trackerProjectId, type Discovery } from "./task-results.ts";

const taskScopeSchema = z.strictObject({
  projectId: id,
  tracker: z.enum(["auto", "bb-tasks", "taskmd"]),
  override: z.boolean(),
  workspace: z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("thread"), threadId: id, environmentId: id.nullable() }),
    z.strictObject({ kind: z.literal("reuse"), environmentId: id }),
    z.strictObject({ kind: z.literal("checkout"), hostId: id.optional() }),
    z.strictObject({ kind: z.literal("unavailable") }),
  ]),
});
export type TaskScope = z.infer<typeof taskScopeSchema>;
export const discoveryInput = taskScopeSchema.extend({ expectedTrackerProjectId: trackerProjectId.optional() });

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

async function resolveWorkspace(sdk: Sdk, scope: TaskScope, signal: AbortSignal) {
  const { workspace, projectId, tracker } = scope;
  let root: string | null | undefined;
  let hostId: string | null | undefined;
  // null means we cannot tell whether a fallback checkout is eligible.
  let checkoutRoot: string | null | undefined;
  if (workspace.kind === "thread" && tracker === "bb-tasks") return tracker;
  if (workspace.kind === "reuse" || workspace.kind === "thread") {
    if (!workspace.environmentId) return "unavailable";
    const environment = await sdk.environments.get({ environmentId: workspace.environmentId, signal });
    if (environment.projectId !== projectId || environment.status !== "ready") {
      throw new Error("Invalid workspace");
    }
    root = environment.path;
    hostId = environment.hostId;
    if (tracker === "bb-tasks") return tracker;
    if (typeof environment.isWorktree !== "boolean") {
      checkoutRoot = null;
    } else if (environment.isWorktree) {
      const project = await sdk.projects.get({ projectId, signal });
      if (project.id !== projectId) throw new Error("Invalid project");
      checkoutRoot = project.sources.find(source => source.hostId === environment.hostId)?.path;
    }
  } else {
    const project = await sdk.projects.get({ projectId, signal });
    if (tracker !== "bb-tasks" && workspace.kind === "checkout") {
      hostId = workspace.hostId ?? (await sdk.system.config({ signal })).primaryHostId;
      root = project.sources.find(source => source.hostId === hostId)?.path;
    }
  }
  if (tracker === "bb-tasks") return tracker;
  if (workspace.kind === "unavailable") return "unavailable";
  if (!hostId || !root) throw new Error("Missing workspace");
  return { hostId, root, checkoutRoot };
}

export async function discoverTasks(sdk: Sdk, host: ExperimentalHostClient<typeof hostContract>,
  scope: z.infer<typeof discoveryInput>, signal: AbortSignal, current: () => Promise<boolean>): Promise<Discovery> {
  const changed = { message: "The tracker or workspace changed. Reopen Delegate.", retry: false };
  try {
    if (!await current()) return changed;
    const workspace = await resolveWorkspace(sdk, scope, signal);
    if (workspace === "unavailable") return { message: "Start the thread first to check this workspace.", retry: false };
    const expected = scope.expectedTrackerProjectId;
    if (workspace !== "bb-tasks") {
      const { hostId, root, checkoutRoot } = workspace;
      const response = await host.call("taskmd", {
        root, ...(checkoutRoot !== undefined && { checkoutRoot }),
        auto: scope.tracker === "auto", checkOnly: expected !== undefined,
      }, { hostId, signal, timeoutMs: 15_000 });
      if ("error" in response) return { message: failures[response.error], retry: true };
      if (checkoutRoot === null && response.tracker !== "taskmd") {
        return { message: failures.worktree, retry: true };
      }
      if (response.tracker === "taskmd") {
        const digest = createHash("sha256").update(JSON.stringify([hostId, response.root])).digest("hex");
        const trackerProjectId = `taskmd:${digest}`;
        if ((expected && expected !== trackerProjectId) || !await current()) return changed;
        return { trackerProjectId, tasks: response.tasks, truncated: response.truncated,
          ...(response.mainCheckout && { mainCheckout: true }) };
      }
      if (scope.tracker !== "auto") return changed;
    }
    if (expected?.startsWith("taskmd:")) return changed;
    let result: Discovery;
    try {
      result = await listTasks(sdk, scope.projectId, signal, scope.expectedTrackerProjectId);
    } catch {
      return { message: "Could not list tasks. Check that bb Tasks is available and compatible.", retry: true };
    }
    return await current() ? result : changed;
  } catch {
    return { message: "Could not verify the workspace or tracker. Check the selected machine and checkout, or enter an ID manually.", retry: true };
  }
}
