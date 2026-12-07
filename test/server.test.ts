import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createFakePluginHost,
  makePluginAgentConfigurationContext,
  makeThreadResponse,
} from "@get-bb/plugin-sdk/testing";
import plugin, { type SettingsView } from "../server.ts";

/** A fake host with one project and in-memory thread metadata. */
async function setUp() {
  const metadata = new Map<string, Record<string, unknown>>();
  const { bb, harness } = createFakePluginHost({
    pluginId: "delegate",
    // The skill in skills/delegate/, which the real host reads from the manifest.
    agentSkillIds: ["delegate"],
    sdk: {
      threads: {
        get: async ({ threadId }: { threadId: string }) =>
          makeThreadResponse({
            id: threadId,
            projectId: "proj_a",
            providerId: "claude-code",
          }),
        defaultExecutionOptions: async () => ({
          model: "claude-opus-5-5",
          reasoningLevel: "high",
          permissionMode: "auto",
          serviceTier: "default",
          source: "client/thread/start",
        }),
        getPluginMetadata: async ({ threadId }: { threadId: string }) =>
          metadata.get(threadId) ?? null,
        updatePluginMetadata: async ({
          threadId,
          set,
        }: {
          threadId: string;
          set: Record<string, unknown>;
        }) => {
          const next = { ...metadata.get(threadId), ...set };
          metadata.set(threadId, next);
          return next;
        },
      },
      projects: {
        list: async () => [{ id: "proj_a", name: "Alpha" }],
      },
    } as never,
  });
  await plugin(bb);
  return harness;
}

async function settingsFor(
  harness: Awaited<ReturnType<typeof setUp>>,
  ctx: { threadId?: string; projectId?: string },
) {
  const result = await harness.behavior.runCli(["settings", "--json"], ctx);
  assert.equal(result.exitCode, 0, result.stderr);
  return JSON.parse(result.stdout ?? "");
}

test("a fresh install has delegation off and profiles that use the thread's own model", async () => {
  const harness = await setUp();
  const view = await settingsFor(harness, { threadId: "thr_1" });
  assert.equal(view.projectId, "proj_a");
  assert.equal(view.values.delegation, "off");
  assert.equal(view.values.model, "");
  assert.deepEqual(view.profiles.implement, {
    provider: "claude-code",
    model: "claude-opus-5-5",
    reasoning: "high",
    sameAsThread: true,
  });
  assert.equal(view.values.passes, 5);
  assert.equal(view.values.land, "none");
  assert.equal(view.sources.passes, "global");
  await harness.lifecycle.dispose();
});

test("a project value applies to every thread in the project; a thread value only to that thread", async () => {
  const harness = await setUp();
  const ctx = { threadId: "thr_1", projectId: "proj_a" };
  let result = await harness.behavior.runCli(
    ["set", "land", "pr", "--level", "project"],
    ctx,
  );
  assert.equal(result.exitCode, 0, result.stderr);
  result = await harness.behavior.runCli(
    ["set", "passes", "3", "--level", "thread"],
    ctx,
  );
  assert.equal(result.exitCode, 0, result.stderr);

  const here = await settingsFor(harness, { threadId: "thr_1" });
  assert.equal(here.values.land, "pr");
  assert.equal(here.sources.land, "project");
  assert.equal(here.values.passes, 3);
  assert.equal(here.sources.passes, "thread");

  const sibling = await settingsFor(harness, { threadId: "thr_2" });
  assert.equal(sibling.values.land, "pr");
  assert.equal(sibling.values.passes, 5);

  result = await harness.behavior.runCli(
    ["unset", "land", "--level", "project"],
    ctx,
  );
  assert.equal(result.exitCode, 0, result.stderr);
  const after = await settingsFor(harness, { threadId: "thr_2" });
  assert.equal(after.values.land, "none");
  await harness.lifecycle.dispose();
});

test("changing the value for all projects and removing it restores the default", async () => {
  const harness = await setUp();
  let result = await harness.behavior.runCli(
    ["set", "model", "gpt-6.2-astra", "--level", "global"],
    {},
  );
  assert.equal(result.exitCode, 0, result.stderr);
  assert.equal((await settingsFor(harness, {})).values.model, "gpt-6.2-astra");
  result = await harness.behavior.runCli(
    ["unset", "model", "--level", "global"],
    {},
  );
  assert.equal(result.exitCode, 0, result.stderr);
  assert.equal((await settingsFor(harness, {})).values.model, "");
  await harness.lifecycle.dispose();
});

test("invalid values and missing targets are refused with a hint", async () => {
  const harness = await setUp();
  let result = await harness.behavior.runCli(
    ["set", "passes", "0", "--level", "project"],
    { projectId: "proj_a" },
  );
  assert.notEqual(result.exitCode, 0);
  assert.match(result.stderr ?? "", /whole number from 1 to 20/);

  result = await harness.behavior.runCli(
    ["set", "passes", "3", "--level", "thread"],
    { projectId: "proj_a" },
  );
  assert.notEqual(result.exitCode, 0);
  assert.match(result.stderr ?? "", /--thread/);

  result = await harness.behavior.runCli(
    ["set", "colour", "blue", "--level", "global"],
    {},
  );
  assert.notEqual(result.exitCode, 0);
  assert.match(result.stderr ?? "", /Unknown setting/);
  await harness.lifecycle.dispose();
});

test("the UI's RPC methods read and change the same values as the CLI", async () => {
  const harness = await setUp();
  await harness.behavior.callRpc("settings_update", {
    projectId: "proj_a",
    level: "project",
    set: { split: "off" },
  });
  const view = (await harness.behavior.callRpc("settings_get", {
    threadId: "thr_9",
  })) as { values: { split: string } };
  assert.equal(view.values.split, "off");

  const list = (await harness.behavior.callRpc(
    "project_overrides_list",
    null,
  )) as { projects: { name: string; overrides: unknown }[] };
  assert.deepEqual(list.projects, [
    { projectId: "proj_a", name: "Alpha", overrides: { split: "off" } },
  ]);
  await harness.lifecycle.dispose();
});

test("the settings page can save and clear a global profile without a thread or project", async (t) => {
  const harness = await setUp();
  t.after(() => harness.lifecycle.dispose());
  const read = async () =>
    (await harness.behavior.callRpc("settings_get", {})) as SettingsView;
  const empty = { reviewProvider: "", reviewModel: "", reviewReasoning: "" };
  const selected = {
    reviewProvider: "codex",
    reviewModel: "gpt-6.2-astra",
    reviewReasoning: "medium",
  };
  const initial = await read();
  assert.equal(initial.threadId, null);
  assert.equal(initial.projectId, null);
  assert.equal(initial.profiles, null);

  for (const set of [selected, empty]) {
    const before = harness.inspection.realtimeSignals.length;
    await harness.behavior.callRpc("settings_update", { level: "global", set });
    assert.deepEqual((await read()).levels.global, { ...initial.levels.global, ...set });
    assert.ok(
      harness.inspection.realtimeSignals.slice(before).some(
        ({ channel, payload }) =>
          channel === "settings-changed" &&
          (payload as { level?: string })?.level === "global",
      ),
    );
  }

  const thread = await settingsFor(harness, { threadId: "thr_1" });
  assert.equal(thread.profiles.review.sameAsThread, true);
});

function context(overrides: {
  parentThreadId?: string | null;
  originKind?: "fork" | null;
  projectId?: string;
  pluginMetadata?: Record<string, unknown>;
}) {
  const base = makePluginAgentConfigurationContext();
  return {
    ...base,
    pluginMetadata: (overrides.pluginMetadata ?? {}) as never,
    thread: { ...base.thread, parentThreadId: overrides.parentThreadId ?? null },
    project: { ...base.project, id: overrides.projectId ?? "proj_a" },
    origin: { kind: overrides.originKind ?? null, pluginId: null },
  };
}

test("top-level threads are asked to delegate; implementer threads and side chats are not", async () => {
  const harness = await setUp();
  const fresh = await harness.behavior.resolveAgentConfiguration(context({}));
  assert.equal(fresh?.instructions ?? null, null, "off until the user turns it on");
  const result = await harness.behavior.runCli(
    ["set", "delegation", "prefer", "--level", "global"],
    {},
  );
  assert.equal(result.exitCode, 0, result.stderr);
  const top = await harness.behavior.resolveAgentConfiguration(context({}));
  assert.match(top?.instructions ?? "", /Delegation policy \(Delegate plugin, prefer\)/);
  assert.deepEqual(top?.skills, ["delegate"]);

  const child = await harness.behavior.resolveAgentConfiguration(
    context({ parentThreadId: "thr_parent" }),
  );
  assert.equal(child?.instructions ?? null, null);
  assert.deepEqual(child?.skills, ["delegate"]);

  const sideChat = await harness.behavior.resolveAgentConfiguration(
    context({ originKind: "fork" }),
  );
  assert.equal(sideChat?.instructions ?? null, null);
  await harness.lifecycle.dispose();
});

test("the delegation policy follows project and thread settings", async () => {
  const harness = await setUp();
  let result = await harness.behavior.runCli(
    ["set", "delegation", "off", "--level", "project"],
    { projectId: "proj_a" },
  );
  assert.equal(result.exitCode, 0, result.stderr);
  const off = await harness.behavior.resolveAgentConfiguration(context({}));
  assert.equal(off?.instructions ?? null, null);

  const strict = await harness.behavior.resolveAgentConfiguration(
    context({ pluginMetadata: { settings: { delegation: "strict" } } }),
  );
  assert.match(strict?.instructions ?? "", /strict/);
  await harness.lifecycle.dispose();
});
