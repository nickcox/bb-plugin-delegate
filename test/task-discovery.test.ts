import assert from "node:assert/strict";
import test from "node:test";
import { createFakePluginHost, makeThreadResponse } from "@get-bb/plugin-sdk/testing";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import plugin from "../src/server.ts";
import type { TaskScope } from "../src/task-discovery.ts";
import type { Discovery } from "../src/task-results.ts";

const projectId = "proj_a";
const thread = { kind: "thread", threadId: "thr_a", environmentId: "env_a" } as const;
const scope: TaskScope = { projectId, workspace: thread, tracker: "auto", override: false };
const explicit = { ...scope, tracker: "bb-tasks", override: true } as const;
const linked = { id: "tracker-project", linkedBbProjectId: projectId };
const task = {
  id: "internal", projectId: linked.id, key: "DOC-1", title: "Search", status: "todo", priority: "high",
  description: "not returned",
};
const page = { tasks: [task], nextCursor: null };
type Call = Parameters<BbPluginApi["sdk"]["plugins"]["callRpc"]>[0];

async function setup(t: test.TestContext) {
  const machine = { reply: (): unknown => ({ tracker: "bb-tasks" }) };
  const { bb, harness } = createFakePluginHost({ pluginId: "delegate", agentSkillIds: ["delegate", "catch-up"],
    experimental_callHostRpc: () => machine.reply(),
  });
  t.after(() => harness.lifecycle.dispose());
  await plugin(bb);
  const sdk = harness.inspection.sdk;
  sdk.stub("threads.get", () => makeThreadResponse({ id: thread.threadId, projectId, environmentId: "env_a" }));
  sdk.stub("threads.getPluginMetadata", () => null);
  sdk.stub("environments.get", () => ({ projectId, status: "ready", hostId: "remote", path: "/work/", isWorktree: false }));
  sdk.stub("projects.get", () => ({ id: projectId, sources: [
    { hostId: "other", path: "/other" }, { hostId: "primary", path: "/main" },
  ] }));
  sdk.stub("system.config", () => ({ primaryHostId: "primary" }));
  const calls: Call[] = [];
  const services = {
    projects: (): unknown => ({ projects: [
      { id: "other", linkedBbProjectId: null }, { id: "old", linkedBbProjectId: "proj_old.test" }, linked,
    ] }),
    tasks: (_input: Call["input"]): unknown => page,
  };
  sdk.stub("plugins.callRpc", async (call: Call) => {
    calls.push(call);
    const response = call.method === "listProjects" ? services.projects() : services.tasks(call.input);
    return call.outputSchema.parse(await response);
  });
  const discover = (input: unknown = scope, signal?: AbortSignal) =>
    harness.behavior.callRpc("task_discover", input, { signal }) as Promise<Discovery>;
  return { sdk, calls, services, discover, machine, hostCalls: harness.inspection.experimental_hostRpcCalls };
}

test("auto checks the remote thread and pages the linked Tasks project with unchanged open filters", async t => {
  const { hostCalls, calls, services, discover } = await setup(t);
  services.tasks = input => input && typeof input === "object" && "cursor" in input
    ? { tasks: [{ ...task, key: "DOC-2", status: "in_review" }], nextCursor: null }
    : { ...page, nextCursor: "more" };
  const row = { id: "DOC-1", title: "Search", priority: "high", status: "todo" };
  assert.deepEqual(await discover(), {
    trackerProjectId: linked.id, tasks: [row, { ...row, id: "DOC-2", status: "in_review" }], truncated: false,
  });
  const filters = { projectId: linked.id, statuses: ["backlog", "todo", "in_progress", "in_review"], limit: 500 };
  assert.deepEqual(calls.map(({ pluginId, method, input }) => [pluginId, method, input]), [
    ["tasks", "listProjects", {}], ["tasks", "listTasks", filters], ["tasks", "listTasks", { ...filters, cursor: "more" }],
  ]);
  assert.ok(calls.every(call => call.signal instanceof AbortSignal));
  assert.deepEqual(hostCalls, [{ method: "taskmd", input: { root: "/work/", auto: true, checkOnly: false },
    hostId: "remote", signal: calls[0].signal, timeoutMs: 15000 }]);
});

test("selection checks only re-read project links and reject removed, ambiguous or replaced links", async t => {
  const { services, discover, calls } = await setup(t);
  const listing = await discover(explicit);
  assert.ok("tasks" in listing);
  const check = { ...explicit, expectedTrackerProjectId: listing.trackerProjectId };
  const replacement = { ...linked, id: "replacement" };
  assert.ok("tasks" in await discover(check));
  for (const projects of [[], [linked, replacement], [replacement]]) {
    services.projects = () => ({ projects });
    const result = await discover(check);
    assert.ok("message" in result && result.retry);
  }
  assert.deepEqual(calls.map(call => call.method), ["listProjects", "listTasks", ...Array(4).fill("listProjects")]);
  services.tasks = () => ({ ...page, tasks: [{ ...task, projectId: replacement.id }] });
  const refreshed = await discover(explicit);
  assert.ok("tasks" in refreshed && refreshed.trackerProjectId === replacement.id);
  assert.ok("message" in await discover(check));
  assert.ok("tasks" in await discover({ ...check, expectedTrackerProjectId: refreshed.trackerProjectId }));
  services.projects = () => ({ projects: [] });
  assert.ok("message" in await discover(explicit));
  assert.ok("message" in await discover(check));
});

test("the last cursor determines whether the bounded listing is partial", async t => {
  const { services, discover } = await setup(t);
  for (const more of [true, false]) {
    let count = 0;
    services.tasks = () => ({ tasks: [{ ...task, key: `DOC-${++count}` }], nextCursor: more || count < 4 ? String(count) : null });
    const result = await discover(explicit);
    assert.ok("tasks" in result);
    assert.equal(result.tasks.length, 4);
    assert.equal(result.truncated, more);
    assert.equal(count, 4);
  }
});

test("missing and ambiguous links never list tasks; service failures and incompatible pages are retryable", async t => {
  const { services, discover, calls } = await setup(t);
  for (const projects of [[], [linked, linked]]) {
    services.projects = () => ({ projects });
    const result = await discover();
    assert.ok("message" in result && result.retry);
    assert.match(result.message, projects.length ? /Several bb Tasks projects/ : /No bb Tasks project.*Dispatch target → Link a bb project/);
  }
  assert.ok(calls.every(call => call.method === "listProjects"));
  services.projects = () => ({ projects: [linked] });
  for (const invalid of [null, { ...task, projectId: "wrong" }, { ...task, status: "done" },
    { ...task, status: "canceled" }, { ...task, key: "next" }]) {
    services.tasks = () => ({ tasks: [invalid], nextCursor: null });
    const result = await discover();
    assert.ok("message" in result && result.retry);
  }
  services.projects = () => { throw Error("private error"); };
  const result = await discover();
  assert.ok("message" in result && result.retry);
  assert.doesNotMatch(result.message, /private/);
});

test("selected, primary and reused workspaces route auto detection to their own checkout", async t => {
  const { sdk, discover, hostCalls } = await setup(t);
  for (const workspace of [{ kind: "checkout", hostId: "other" }, { kind: "checkout" }, { kind: "reuse", environmentId: "tree" }]) {
    assert.ok("tasks" in await discover({ ...scope, workspace }));
  }
  assert.deepEqual(hostCalls.map(({ hostId, input }) => [hostId, input]), [
    ["other", { root: "/other", auto: true, checkOnly: false }],
    ["primary", { root: "/main", auto: true, checkOnly: false }],
    ["remote", { root: "/work/", auto: true, checkOnly: false }],
  ]);
  assert.equal(sdk.callsTo("threads.get").length, 0);
});

test("unknown worktree status permits local taskmd but never a fallback tracker", async t => {
  const { sdk, machine, discover, hostCalls, calls } = await setup(t);
  for (const isWorktree of [undefined, null, "false", 0]) {
    sdk.stub("environments.get", () => ({ projectId, status: "ready", hostId: "remote", path: "/tree", isWorktree }));
    for (const workspace of [thread, { kind: "reuse", environmentId: "tree" }]) {
      for (const tracker of ["auto", "taskmd"]) {
        const input = { ...scope, workspace, tracker, override: true };
        machine.reply = () => ({ tracker: "bb-tasks" });
        const result = await discover(input);
        assert.ok("message" in result && result.message.includes("isWorktree"));
        assert.deepEqual(hostCalls.at(-1)?.input, { root: "/tree", checkoutRoot: null, auto: tracker === "auto", checkOnly: false });
        machine.reply = () => ({ tracker: "taskmd", root: "/tree", tasks: [], truncated: false });
        assert.ok("tasks" in await discover(input));
      }
    }
  }
  assert.equal(calls.length, 0);
  assert.equal(sdk.callsTo("projects.get").length, 0);
  const before = hostCalls.length;
  assert.ok("tasks" in await discover(explicit));
  assert.ok("tasks" in await discover({ ...explicit, workspace: { kind: "reuse", environmentId: "tree" } }));
  assert.equal(hostCalls.length, before);
});

test("current and reused worktrees use only this project's same-machine source and recheck its identity", async t => {
  const { sdk, machine, hostCalls, discover, calls } = await setup(t);
  const environment = { projectId, status: "ready", hostId: "remote", path: "/tree", isWorktree: true };
  sdk.stub("environments.get", () => environment);
  const sources = [{ hostId: "primary", path: "/wrong" }];
  sdk.stub("projects.get", () => ({ id: projectId, sources }));
  await discover(explicit);
  assert.equal(hostCalls.length, 0);
  await discover();
  assert.deepEqual(hostCalls.at(-1)?.input, { root: "/tree", auto: true, checkOnly: false });
  sources.push({ hostId: "remote", path: "/original" });
  environment.isWorktree = false;
  await discover();
  assert.deepEqual(hostCalls.at(-1)?.input, { root: "/tree", auto: true, checkOnly: false });
  environment.isWorktree = true;
  calls.length = 0;
  machine.reply = () => ({ tracker: "taskmd", root: sources[1].path, mainCheckout: true,
    tasks: [{ id: "001" }], truncated: false });
  for (const workspace of [thread, { kind: "reuse", environmentId: "tree" }]) {
    sources[1].path = "/original";
    const input = { ...scope, workspace };
    const result = await discover(input);
    assert.ok("tasks" in result && result.mainCheckout);
    assert.doesNotMatch(JSON.stringify(result), /original|tree/);
    assert.equal(hostCalls.at(-1)?.hostId, "remote");
    assert.deepEqual(hostCalls.at(-1)?.input, { root: "/tree", checkoutRoot: "/original", auto: true, checkOnly: false });
    sources[1].path = "/changed";
    assert.ok("message" in await discover({ ...input, expectedTrackerProjectId: result.trackerProjectId }));
    assert.deepEqual(hostCalls.at(-1)?.input, { root: "/tree", checkoutRoot: "/changed", auto: true, checkOnly: true });
  }
  const forced = { ...scope, tracker: "taskmd", override: true };
  const selected = await discover(forced);
  assert.ok("tasks" in selected && selected.mainCheckout);
  assert.deepEqual(hostCalls.at(-1)?.input, { root: "/tree", checkoutRoot: "/changed", auto: false, checkOnly: false });
  machine.reply = () => ({ tracker: "taskmd", root: "/tree", tasks: [], truncated: false });
  assert.ok("message" in await discover({ ...forced, expectedTrackerProjectId: selected.trackerProjectId }));
  assert.equal(calls.length, 0);
  assert.equal(sdk.callsTo("system.config").length, 0);
  await assert.rejects(discover({ ...scope, checkoutRoot: "/client" }));
});

test("auto never switches to Tasks on taskmd, failed detection or an unavailable custom folder", async t => {
  const { machine, hostCalls, calls, discover } = await setup(t);
  assert.ok("message" in await discover({ ...scope, workspace: { kind: "unavailable" } }));
  assert.equal(hostCalls.length, 0);
  for (const reply of [{ error: "missing" }, {}, { error: "workspace" }]) {
    machine.reply = () => reply;
    assert.ok("message" in await discover());
  }
  machine.reply = () => { throw Error("offline"); };
  assert.ok("message" in await discover());
  assert.equal(calls.length, 0);
  assert.ok("tasks" in await discover({ ...explicit, workspace: { kind: "unavailable" } }));
  assert.equal(hostCalls.length, 4);
});

test("saved tracker, one-run overrides, moved threads and invalid scopes", async t => {
  const { sdk, discover, calls, services, hostCalls } = await setup(t);
  sdk.stub("threads.getPluginMetadata", () => ({ settings: { tracker: "taskmd" } }));
  assert.ok("message" in await discover());
  for (const workspace of [{ ...thread, environmentId: "old" }, { kind: "reuse", environmentId: "env_a" }]) {
    assert.ok("message" in await discover({ ...explicit, projectId: "proj_b", workspace }));
  }
  assert.ok("message" in await discover({ ...explicit, workspace: { ...thread, environmentId: "old" } }));
  await assert.rejects(discover({ ...scope, workspace: { kind: "checkout", path: "/client" } }));
  await assert.rejects(discover({ ...scope, command: "anything" }));
  assert.equal(calls.length, 0);
  assert.ok("tasks" in await discover(explicit));
  sdk.stub("threads.getPluginMetadata", () => ({ settings: { tracker: "bb-tasks" } }));
  assert.ok("tasks" in await discover({ ...explicit, override: false }));
  assert.equal(hostCalls.length, 0);
  services.tasks = () => {
    sdk.stub("threads.get", () => makeThreadResponse({ projectId, environmentId: "changed" }));
    return page;
  };
  assert.ok("message" in await discover(explicit));
  assert.ok("message" in await discover({ ...explicit, expectedTrackerProjectId: linked.id }));
});

test("cancelling discovery aborts the outstanding machine call", async t => {
  const { machine, hostCalls, discover } = await setup(t);
  const caller = new AbortController();
  machine.reply = () => {
    caller.abort();
    return { error: "cancelled" };
  };
  await discover(scope, caller.signal);
  assert.equal(hostCalls.length, 1);
  assert.equal(hostCalls[0].signal?.aborted, true);
});

test("taskmd checks the resolved checkout on send without listing or switching trackers", async t => {
  const { machine, hostCalls, calls, discover, sdk } = await setup(t);
  const result = { tracker: "taskmd", root: "/canonical", tasks: [{ id: "001", content: "private" }], truncated: false };
  machine.reply = () => result;
  for (const input of [scope, { ...scope, tracker: "taskmd", override: true }]) {
    const listing = await discover(input);
    assert.ok("tasks" in listing);
    assert.deepEqual(listing.tasks, [{ id: "001" }]);
    assert.doesNotMatch(JSON.stringify(listing), /canonical/);
    const auto = input.tracker === "auto";
    assert.deepEqual(hostCalls.at(-1)?.input, { root: "/work/", auto, checkOnly: false });
    const check = { ...input, expectedTrackerProjectId: listing.trackerProjectId };
    assert.ok("tasks" in await discover(check));
    assert.deepEqual(hostCalls.at(-1)?.input, { root: "/work/", auto, checkOnly: true });
    machine.reply = () => ({ ...result, root: "/other" });
    assert.ok("message" in await discover(check));
    machine.reply = () => ({ tracker: "bb-tasks" });
    assert.ok("message" in await discover(check));
    machine.reply = () => result;
    assert.ok("message" in await discover({ ...input, expectedTrackerProjectId: linked.id }));
  }
  assert.equal(calls.length, 0);
  machine.reply = () => {
    sdk.stub("threads.get", () => makeThreadResponse({ projectId, environmentId: "moved" }));
    return result;
  };
  assert.ok("message" in await discover());
});
