import assert from "node:assert/strict";
import test from "node:test";
import { createFakePluginHost, makeThreadResponse } from "@get-bb/plugin-sdk/testing";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import plugin from "../server.ts";
import type { Discovery, TaskScope } from "../task-discovery.ts";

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
  const { bb, harness } = createFakePluginHost({ pluginId: "delegate", agentSkillIds: ["delegate", "catch-up"] });
  t.after(() => harness.lifecycle.dispose());
  await plugin(bb);
  const sdk = harness.inspection.sdk;
  sdk.stub("threads.get", () => makeThreadResponse({ id: thread.threadId, projectId, environmentId: "env_a" }));
  sdk.stub("threads.getPluginMetadata", () => null);
  sdk.stub("environments.get", () => ({ projectId, status: "ready", hostId: "remote", path: "/work/" }));
  sdk.stub("projects.get", () => ({ id: projectId, sources: [
    { hostId: "other", path: "/other" }, { hostId: "primary", path: "/main" },
  ] }));
  sdk.stub("system.config", () => ({ primaryHostId: "primary" }));
  sdk.stub("hosts.pathsExist", ({ paths }: { paths: string[] }) => ({ existence: { [paths[0]]: true, [paths[1]]: false } }));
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
  const discover = (input: unknown = scope) => harness.behavior.callRpc("task_discover", input) as Promise<Discovery>;
  return { sdk, calls, services, discover };
}

test("auto checks the remote thread and pages the linked Tasks project with unchanged open filters", async t => {
  const { sdk, calls, services, discover } = await setup(t);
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
  assert.deepEqual(sdk.callsTo("hosts.pathsExist"), [[{
    hostId: "remote", paths: ["/work/", "/work/.taskmd.yaml"], signal: calls[0].signal,
  }]]);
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
  const { sdk, discover } = await setup(t);
  for (const workspace of [{ kind: "checkout", hostId: "other" }, { kind: "checkout" }, { kind: "reuse", environmentId: "tree" }]) {
    assert.ok("tasks" in await discover({ ...scope, workspace }));
  }
  assert.deepEqual(sdk.callsTo("hosts.pathsExist").map(([args]) => {
    const { hostId, paths } = args as { hostId: string; paths: string[] };
    return [hostId, paths];
  }), [
    ["other", ["/other", "/other/.taskmd.yaml"]], ["primary", ["/main", "/main/.taskmd.yaml"]],
    ["remote", ["/work/", "/work/.taskmd.yaml"]],
  ]);
  assert.equal(sdk.callsTo("threads.get").length, 0);
});

test("auto never switches to Tasks on taskmd, failed detection or an unavailable custom folder", async t => {
  const { sdk, calls, discover } = await setup(t);
  assert.ok("message" in await discover({ ...scope, workspace: { kind: "unavailable" } }));
  assert.equal(sdk.callsTo("hosts.pathsExist").length, 0);
  for (const existence of [{ "/work/": true, "/work/.taskmd.yaml": true }, {}, { "/work/": false, "/work/.taskmd.yaml": false }]) {
    sdk.stub("hosts.pathsExist", () => ({ existence }));
    assert.ok("message" in await discover());
  }
  sdk.stub("hosts.pathsExist", () => { throw Error("offline"); });
  assert.ok("message" in await discover());
  assert.equal(calls.length, 0);
  assert.ok("tasks" in await discover({ ...explicit, workspace: { kind: "unavailable" } }));
  assert.equal(sdk.callsTo("hosts.pathsExist").length, 4);
});

test("saved tracker, one-run overrides, moved threads and invalid scopes", async t => {
  const { sdk, discover, calls, services } = await setup(t);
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
  assert.equal(sdk.callsTo("hosts.pathsExist").length, 0);
  services.tasks = () => {
    sdk.stub("threads.get", () => makeThreadResponse({ projectId, environmentId: "changed" }));
    return page;
  };
  assert.ok("message" in await discover(explicit));
  assert.ok("message" in await discover({ ...explicit, expectedTrackerProjectId: linked.id }));
});
