import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { createFakePluginHost, makeThreadResponse } from "@get-bb/plugin-sdk/testing";
import plugin from "../src/server.ts";
import { DEFAULT_TEAMS, type Overrides } from "../src/settings.ts";

function globalModels(profiles: Overrides) {
  return { teams: { ...DEFAULT_TEAMS, items: [{ ...DEFAULT_TEAMS.items[0], profiles }] } };
}

const ctx = { threadId: "supervisor", projectId: "project" };
const worktree = ["--machine", "remote", "--base-branch", "refs/heads/topic"];
const reuse = ["--environment", "implementation"];
const prompt = "Read this brief.\nDon't edit files.";
const common = ["spawn", "--json", "--title", "Child", "--prompt", prompt, "--role"];
const reason = ["--override-reason", "User requested Opus 5.5 for this investigation"];
type Spawn = Parameters<BbPluginApi["sdk"]["threads"]["spawn"]>[0];

async function setup(t: TestContext, onDiscovery?: (signal: AbortSignal) => void) {
  const children: Spawn[] = [];
  const queries: Record<string, unknown>[] = [];
  const state = {
    defaults: { model: "astra", reasoningLevel: "high" },
    settings: {},
    discovery: "known",
    choices: ["medium", "high"],
    available: true,
    error: false,
    environment: {
      id: "implementation", projectId: "project", hostId: "review-machine", path: "/worktree",
      status: "ready", lifecycle: { phase: "active", retireAt: null, teardown: null }, hostLifecycle: "active",
      isGitRepo: true, isWorktree: true, managed: true,
    },
  };
  const { bb, harness } = createFakePluginHost({
    pluginId: "delegate",
    sdk: {
      threads: {
        get: async ({ threadId }: typeof ctx) => {
          if (threadId === "missing") throw new Error("Supervisor not found");
          return makeThreadResponse({
            id: threadId, projectId: "project", providerId: "pi", environmentId: "supervisor-env",
          });
        },
        defaultExecutionOptions: async () => state.defaults,
        getPluginMetadata: async () => ({ settings: state.settings }),
        spawn: async (args: Spawn) => {
          children.push(args);
          return makeThreadResponse({
            id: `child-${children.length}`,
            environmentId: args.environment.type === "reuse" ? args.environment.environmentId : null,
          });
        },
      },
      environments: {
        get: async () => state.environment,
      },
      system: {
        executionOptions: async ({ signal, ...query }: { signal: AbortSignal } & Record<string, unknown>) => {
          queries.push(query);
          onDiscovery?.(signal);
          const models = query.providerId === "claude-code" ? ["claude-opus-5-5"] : ["astra", "sol"];
          return {
            providers: ["pi", "claude-code"].map((id) => ({ id, available: state.available })),
            models: [],
            selectedOnlyModels: models.map((model) => ({
              model, reasoningDiscovery: state.discovery,
              supportedReasoningEfforts: state.choices.map((reasoningEffort) => ({ reasoningEffort })),
            })),
            modelLoadError: state.error ? { code: "auth_required" } : null,
          };
        },
      },
    } as never,
  });
  await plugin(bb);
  t.after(() => harness.lifecycle.dispose());
  const run = (args: string[], context: Partial<typeof ctx> & { signal?: AbortSignal } = ctx) =>
    harness.behavior.runCli([...common, ...args], context);
  async function spawn(...args: string[]) {
    const result = await run(args);
    assert.equal(result.exitCode, 0, result.stderr);
    assert.ok(!result.stdout?.includes("Read this brief"));
    return JSON.parse(result.stdout ?? "");
  }
  return { state, children, queries, spawn, run, kv: bb.storage.kv, harness };
}

test("each worktree spawn reads current settings at all levels and current thread defaults", async (t) => {
  const { kv, state, children, queries, spawn } = await setup(t);
  const start = () => spawn("implement", ...worktree);
  assert.deepEqual(await start(), {
    id: "child-1", environmentId: null, role: "implement", overrides: {}, overrideReason: null,
    profile: { provider: "pi", model: "astra", reasoning: "high", sameAsThread: true },
  });
  assert.deepEqual(queries[0], {
    providerId: "pi", selectedModel: "astra", hostId: "remote", projectId: "project", preferCached: false,
  });
  assert.deepEqual(children[0]?.environment, {
    type: "host", hostId: "remote",
    workspace: { type: "managed-worktree", baseBranch: { kind: "named", name: "refs/heads/topic" } },
  });
  state.defaults.model = "sol";
  assert.equal((await start()).profile.model, "sol");
  await kv.set("global", globalModels({ provider: "pi", model: "astra", reasoning: "medium" }));
  assert.equal((await start()).profile.model, "astra");
  await kv.set("project:project", { profiles: { model: "sol" } });
  state.settings = { profiles: { reasoning: "high" } };
  await start();
  assert.deepEqual(children.map(({ model, reasoningLevel }) => [model, reasoningLevel]), [
    ["astra", "high"], ["sol", "high"], ["astra", "medium"], ["sol", "high"],
  ]);
});

test("Document inherits the supervisor and accepts only its own run overrides", async t => {
  const { spawn, run, kv } = await setup(t);
  await kv.set("global", globalModels({ provider: "pi", model: "sol", reasoning: "medium" }));
  assert.equal((await spawn("document", ...reuse)).profile.model, "astra");
  assert.equal((await spawn("document", ...reuse, "--override", "documentModel=sol", ...reason)).profile.model, "sol");
  assert.equal((await spawn("document", ...reuse)).profile.model, "astra");
  for (const [role, key] of [["implement", "documentModel"], ["document", "model"]] as const) {
    assert.notEqual((await run([role, ...reuse, "--override", `${key}=sol`, ...reason])).exitCode, 0);
  }
});

test("all roles use the target workspace and keep supervisor profiles and notifications", async t => {
  const { harness, kv, state, spawn, children, queries } = await setup(t);
  harness.inspection.sdk.stub("projects.list", () => [{ id: "target" }]);
  await kv.set("project:project", { profiles: {
    provider: "pi", model: "sol", reasoning: "medium",
    documentProvider: "pi", documentModel: "sol", documentReasoning: "medium",
    investigateProvider: "pi", investigateModel: "sol", investigateReasoning: "medium",
    reviewProvider: "pi", reviewModel: "sol", reviewReasoning: "medium",
  } });
  await kv.set("project:target", { profiles: { model: "missing" } });
  state.environment.projectId = "target";
  for (const role of ["implement", "document", "investigate", "review"]) {
    for (const destination of [worktree, reuse]) {
      await spawn(role, "--project", "target", ...destination);
      const child = children.at(-1)!;
      assert.equal(child.projectId, "target");
      assert.equal(child.parentThreadId, ctx.threadId);
      assert.equal(child.parentNotifications, "auto");
      assert.equal(child.model, "sol");
      assert.equal(child.environment.type, destination === reuse ? "reuse" : "host");
      assert.deepEqual(queries.at(-1), {
        providerId: "pi", selectedModel: "sol", preferCached: false,
        ...(destination === reuse ? { environmentId: "implementation" } : { projectId: "target", hostId: "remote" }),
      });
    }
  }
  await spawn("investigate", "--project", "target", ...reuse, "--override", "investigateModel=astra", ...reason);
  assert.equal(children.at(-1)?.model, "astra");
});

test("invalid targets and mismatched environments never fall back to the supervisor", async t => {
  const { harness, run, state, queries, children } = await setup(t);
  const projects = [{ id: "target" }];
  harness.inspection.sdk.stub("projects.list", () => projects);
  const reject = async (args: string[], error: RegExp) => {
    const result = await run(args);
    assert.notEqual(result.exitCode, 0);
    assert.match(result.stderr ?? "", error);
  };
  for (const role of ["implement", "review", "investigate"]) {
    await reject([role, "--project", "target", ...reuse], /target project/);
  }
  const args = ["implement", ...worktree, "--project"];
  await reject([...args, " "], /--project/);
  await reject([...args, "unknown"], /--project/);
  await reject([...args, "target", "--project", "target"], /--project/);
  projects.push({ id: "target" });
  await reject([...args, "target"], /ambiguous/);
  harness.inspection.sdk.stub("projects.list", async () => { throw Error("offline"); });
  await reject([...args, "target"], /verify --project/);
  assert.deepEqual(queries, []);
  assert.deepEqual(children, []);
});

test("implementation reuse requires a confirmed ready managed Git worktree before discovery or spawn", async t => {
  const { state, children, queries, run, spawn, harness } = await setup(t);
  const ready = state.environment;
  for (const change of [
    { isWorktree: false, managed: false }, { isWorktree: false }, { managed: false },
    { isWorktree: undefined }, { managed: undefined }, { managed: "true" }, { isWorktree: 1 },
    { isGitRepo: false }, { status: "creating" }, { status: undefined }, { hostLifecycle: "removed" },
    { lifecycle: { phase: "retiring" } }, { lifecycle: undefined }, { path: null },
  ]) {
    Object.assign(state, { environment: { ...ready, ...change } });
    for (const role of ["implement", "document"]) {
      const result = await run([role, ...reuse]);
      assert.notEqual(result.exitCode, 0);
      assert.match(result.stderr ?? "", /managed Git worktree.*--machine.*--base-branch/);
    }
  }
  for (const change of [{ projectId: "other" }, { hostId: "" }, { id: "other" }]) {
    state.environment = { ...ready, ...change };
    for (const role of ["implement", "review", "investigate"]) {
      assert.notEqual((await run([role, ...reuse])).exitCode, 0);
    }
  }
  harness.inspection.sdk.stub("environments.get", async () => { throw Error("offline"); });
  assert.notEqual((await run(["implement", ...reuse])).exitCode, 0);
  assert.equal(queries.length, 0);
  assert.equal(children.length, 0);
  harness.inspection.sdk.stub("environments.get", () => ready);
  await spawn("implement", ...reuse);
  assert.deepEqual(children[0]?.environment, { type: "reuse", environmentId: "implementation" });
});

test("investigation and review can reuse an ordinary same-project checkout", async t => {
  const { state, spawn, children } = await setup(t);
  Object.assign(state.environment, { isWorktree: false, managed: false, path: "/checkout" });
  for (const role of ["investigate", "review"]) await spawn(role, ...reuse);
  assert.deepEqual(children.map(child => child.environment), Array(2).fill({ type: "reuse", environmentId: "implementation" }));
});

test("an explicit Opus investigation uses the existing environment for discovery and does not persist", async (t) => {
  const { spawn, children, queries, harness } = await setup(t);
  const result = await spawn("investigate", ...reuse, "--override", "investigateProvider=claude-code",
    "--override", "investigateModel=claude-opus-5-5", ...reason);
  assert.deepEqual(result.overrides, { investigateProvider: "claude-code", investigateModel: "claude-opus-5-5" });
  assert.equal(result.overrideReason, reason[1]);
  assert.equal(result.environmentId, "implementation");
  assert.deepEqual(queries[0], {
    providerId: "claude-code", selectedModel: "claude-opus-5-5", environmentId: "implementation", preferCached: false,
  });
  const child = children[0]!;
  assert.deepEqual(child.environment, { type: "reuse", environmentId: "implementation" });
  assert.equal(child.projectId, "project");
  assert.equal(child.parentThreadId, "supervisor");
  assert.equal(child.parentNotifications, "auto");
  assert.equal(child.title, "Child");
  assert.equal(child.prompt, prompt);
  assert.equal(child.providerId, "claude-code");
  assert.equal(child.model, "claude-opus-5-5");
  assert.equal(child.reasoningLevel, "high");
  assert.equal((await spawn("investigate", ...reuse)).profile.model, "astra");
  assert.equal(harness.inspection.sdk.callsTo("threads.updatePluginMetadata").length, 0);
});

test("review reuses the implementation environment and omits only confirmed absent levels", async (t) => {
  const { state, spawn, run, children } = await setup(t);
  state.settings = { profiles: { reviewProvider: "pi", reviewModel: "sol", reviewReasoning: "medium" } };
  state.choices = [];
  assert.notEqual((await run(["review", ...reuse])).exitCode, 0);
  state.choices = ["medium", "high"];
  const saved = await spawn("review", ...reuse);
  assert.equal(saved.profile.reasoning, "medium");
  assert.equal(children[0]?.reasoningLevel, "medium");
  state.choices = [];
  const clear = ["--override", "reviewReasoning=same", "--override-reason", "Run picker"];
  assert.equal((await spawn("review", ...reuse, ...clear)).profile.model, "sol");
  const inherited = await spawn("review", ...reuse, ...clear, "--override", "reviewProvider=same", "--override", "reviewModel=same");
  assert.equal(inherited.profile.sameAsThread, true);
  assert.equal(inherited.profile.reasoning, "");
  assert.equal(children.length, 3);
  for (const child of children.slice(1)) {
    assert.equal("reasoningLevel" in child, false);
    assert.deepEqual(child.environment, { type: "reuse", environmentId: "implementation" });
  }
});

test("explicit run IDs survive renames, read edits at review and never fall back after deletion", async t => {
  const { harness, run, spawn, children, state } = await setup(t);
  harness.inspection.sdk.stub("providers.models", () => ({
    providers: [{ id: "pi", available: true }], models: [{ model: "astra" }, { model: "sol" }], selectedOnlyModels: [],
  }));
  const rpc = harness.behavior;
  const { id } = await rpc.callRpc("team_update", { action: "save", name: "Economy" }) as { id: string };
  const edit = (reviewModel: string) => rpc.callRpc("team_update", {
    action: "edit", id, unset: [], set: {
      provider: "pi", model: "sol", reasoning: "medium",
      reviewProvider: "pi", reviewModel, reviewReasoning: "medium",
    },
  });
  await edit("astra");
  const preview = await rpc.runCli(["settings", "--json", "--team", "Economy"], ctx);
  assert.equal(preview.exitCode, 0, preview.stderr);
  const parsed = JSON.parse(preview.stdout!);
  assert.equal(parsed.profiles.review.model, "astra");
  const args = ["--team-id", parsed.teamId];
  assert.equal((await spawn("implement", ...worktree, ...args)).profile.model, "sol");
  await rpc.callRpc("team_update", { action: "rename", id, name: "New name" });
  state.settings = { profiles: { reviewProvider: "", reviewModel: "", reviewReasoning: "" } };
  await edit("invalid");
  assert.notEqual((await run(["review", ...reuse, ...args])).exitCode, 0);
  await edit("sol");
  assert.equal((await spawn("review", ...reuse, ...args)).profile.model, "sol");
  assert.equal((await spawn("review", ...reuse, ...args, "--override", "reviewModel=astra", ...reason)).profile.model, "astra");
  assert.ok((await spawn("review", ...reuse)).profile.sameAsThread);
  await rpc.callRpc("team_update", { action: "delete", id, confirm: true });
  await rpc.callRpc("team_update", { action: "save", name: "Economy" });
  assert.notEqual((await run(["review", ...reuse, ...args])).exitCode, 0);
  assert.equal(children.length, 4);
});

test("cancellation during discovery prevents launch even if discovery succeeds", async (t) => {
  const controller = new AbortController();
  let cancelled = false;
  const { run, children } = await setup(t, (signal) => {
    controller.abort();
    cancelled = signal.aborted;
  });
  const result = await run(["review", ...reuse], { ...ctx, signal: controller.signal });
  assert.equal(cancelled, true);
  assert.notEqual(result.exitCode, 0);
  assert.equal(children.length, 0);
});

test("a discovery exception prevents launch", async (t) => {
  const { run, children } = await setup(t, () => { throw new Error("Discovery offline"); });
  assert.notEqual((await run(["implement", ...worktree])).exitCode, 0);
  assert.equal(children.length, 0);
});

test("invalid context, flags, destinations and unverified profiles never spawn", async (t) => {
  const { state, run, children } = await setup(t);
  const args = ["investigate", ...worktree];
  for (const context of [{}, { ...ctx, projectId: "other" }, { ...ctx, threadId: "missing" }]) {
    assert.notEqual((await run(args, context)).exitCode, 0);
  }
  for (const destination of [[], ["--machine", "remote"], ["--base-branch", "main"]]) {
    assert.notEqual((await run(["implement", ...destination])).exitCode, 0);
  }
  const override = ["--override", "investigateModel=sol"];
  for (const extra of [
    reason, override, [...override, "--override-reason", "  "], ["--override", "model=sol", ...reason],
    ["--override", "passes=3", ...reason], ["--model", "sol"], ["--thread", "other"], reuse,
    ["--override", "investigateProvider=unknown", ...reason], ["--override", "investigateModel=missing", ...reason],
    ["--override", "investigateReasoning=low", ...reason], [...override, "--override", "investigateReasoning=same", ...reason],
  ]) assert.notEqual((await run([...args, ...extra])).exitCode, 0, extra.join(" "));
  state.environment.projectId = "other";
  assert.notEqual((await run(["review", ...reuse])).exitCode, 0);
  for (const change of [
    { discovery: "unknown" }, { discovery: undefined, choices: [] },
    { discovery: "known", available: false }, { available: true, error: true },
  ]) {
    Object.assign(state, change);
    assert.notEqual((await run(args)).exitCode, 0);
  }
  assert.equal(children.length, 0);
});
