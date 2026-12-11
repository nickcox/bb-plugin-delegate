import assert from "node:assert/strict";
import { test } from "node:test";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import {
  createFakePluginHost,
  makePluginAgentConfigurationContext,
  makeThreadResponse,
} from "@get-bb/plugin-sdk/testing";
import plugin, { type SettingsView } from "../server.ts";

type Models = Awaited<ReturnType<BbPluginApi["sdk"]["providers"]["models"]>>;
const providerIds = ["claude-code", "codex", "pi", "unavailable", "offline"];
const modelIds: Record<string, string> = {
  "claude-code": "claude-opus-5-5",
  codex: "gpt-6.2-astra",
  pi: "openai-codex/gpt-6.2-sol",
};

function providerModels({ providerId = "claude-code" }: { providerId?: string }): Partial<Models> {
  if (providerId === "offline") throw new Error("Provider is offline");
  const model = modelIds[providerId];
  return {
    providers: providerIds.map((id) => ({ id, available: true })) as Models["providers"],
    models: model === undefined ? [] : [{ id: `catalogue-${model}`, model }] as Models["models"],
    selectedOnlyModels: [],
    modelLoadError: providerId === "unavailable"
      ? { providerId, code: "auth_required", detail: null }
      : null,
  };
}

/** A fake host with one project and in-memory thread metadata. */
async function setUp() {
  const metadata = new Map<string, Record<string, unknown>>();
  const { bb, harness } = createFakePluginHost({
    pluginId: "delegate",
    // The real host discovers these skills in the manifest's skills directory.
    agentSkillIds: ["delegate", "catch-up"],
    sdk: {
      providers: {
        catalog: async () => providerIds.map((id) => ({ id })),
        models: async (args: { providerId?: string }) => providerModels(args),
      },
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
  return Object.assign(harness, { kv: bb.storage.kv });
}

async function settingsFor(
  harness: Pick<Awaited<ReturnType<typeof setUp>>, "behavior">,
  ctx: { threadId?: string; projectId?: string },
) {
  const result = await harness.behavior.runCli(["settings", "--json"], ctx);
  assert.equal(result.exitCode, 0, result.stderr);
  return JSON.parse(result.stdout ?? "") as SettingsView;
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
    issue: null,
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

test("tracker settings can be set at every level through the CLI and the form RPC", async (t) => {
  const harness = await setUp();
  t.after(() => harness.lifecycle.dispose());
  const target = { threadId: "thr_1", projectId: "proj_a" };
  const global = { tracker: "custom", trackerUpdates: "off", trackerGuide: "~/My guides/tasks.md" };
  const initial = await settingsFor(harness, target);
  assert.equal(initial.values.tracker, "auto");
  assert.equal(initial.values.trackerUpdates, "auto");
  assert.equal(initial.values.trackerGuide, "");
  await harness.behavior.callRpc("settings_update", { level: "global", set: global });
  assert.deepEqual(await harness.kv.get("global"), global);
  const project = await harness.behavior.runCli(["set", "tracker", "taskmd", "--level", "project"], target);
  assert.equal(project.exitCode, 0, project.stderr);
  const local = { tracker: "custom", trackerUpdates: "on", trackerGuide: "docs/task guide.md" };
  const view = (await harness.behavior.callRpc("settings_update", {
    ...target, level: "thread", set: local,
  })) as SettingsView;
  assert.deepEqual(view.levels.thread, local);
  assert.equal(view.values.tracker, "custom");
  assert.equal(view.values.trackerUpdates, "on");
  assert.equal(view.values.trackerGuide, local.trackerGuide);
  assert.equal(view.sources.trackerGuide, "thread");
  const sibling = await settingsFor(harness, { threadId: "thr_2" });
  assert.equal(sibling.values.tracker, "taskmd");
  assert.equal(sibling.sources.tracker, "project");
  assert.equal(sibling.values.trackerUpdates, "off");
  assert.equal(sibling.values.trackerGuide, global.trackerGuide);
  assert.equal(sibling.sources.trackerGuide, "global");
});

test("changing the value for all projects and removing it restores the default", async () => {
  const original = await setUp();
  let result = await original.behavior.runCli(
    ["set", "model", "gpt-6.2-astra", "--level", "global"],
    {},
  );
  assert.equal(result.exitCode, 0, result.stderr);
  assert.match(result.stdout ?? "", /Warning \(implement\): Choose a provider, model and reasoning level/);
  assert.deepEqual(await original.kv.get("global"), { model: "gpt-6.2-astra" });
  const { bb, harness } = await original.lifecycle.reload(plugin);
  assert.equal((await settingsFor(harness, {})).values.model, "gpt-6.2-astra");
  const view = (await harness.behavior.callRpc("settings_get", {})) as SettingsView;
  assert.equal(view.values.model, "gpt-6.2-astra");
  result = await harness.behavior.runCli(
    ["unset", "model", "--level", "global"],
    {},
  );
  assert.equal(result.exitCode, 0, result.stderr);
  assert.equal((await settingsFor(harness, {})).values.model, "");
  assert.equal(await bb.storage.kv.get("global"), undefined);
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
  assert.equal(initial.profiles.review.sameAsThread, true);
  assert.equal(initial.profiles.review.issue, null);

  for (const set of [selected, empty]) {
    const before = harness.inspection.realtimeSignals.length;
    await harness.behavior.callRpc("settings_update", { level: "global", set });
    assert.deepEqual(await harness.kv.get("global"), set);
    const view = await read();
    assert.deepEqual(view.levels.global, { ...initial.levels.global, ...set });
    assert.equal(view.profiles.review.issue, null);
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

test("settings report provider and model issues at the level being viewed", async (t) => {
  const harness = await setUp();
  t.after(() => harness.lifecycle.dispose());
  const pi = { provider: "pi", model: "openai-codex/gpt-6.2-sol", reasoning: "medium" };
  await harness.behavior.callRpc("settings_update", { level: "global", set: pi });
  const global = await settingsFor(harness, {});
  assert.deepEqual(global.profiles.implement, { ...pi, sameAsThread: false, issue: null });

  const target = { threadId: "thr_1" };
  const set = await harness.behavior.runCli(
    ["set", "model", "gpt-6.2-astra", "--level", "project"],
    target,
  );
  const warning = /"gpt-6\.2-astra" isn't offered by "pi"/;
  assert.equal(set.exitCode, 0, set.stderr);
  assert.match(set.stdout ?? "", warning);
  const text = await harness.behavior.runCli(["settings"], target);
  assert.match(text.stdout ?? "", warning);
  assert.match((await settingsFor(harness, target)).profiles.implement.issue ?? "", warning);

  const view = (await harness.behavior.callRpc("settings_update", {
    ...target,
    level: "thread",
    set: {
      model: pi.model,
      investigateReasoning: "high",
      reviewProvider: "codex",
      reviewModel: "gpt-6.2-astra",
    },
  })) as SettingsView;
  assert.equal(view.profiles.implement.issue, null);
  assert.equal(view.profileIssues.global.implement, null);
  assert.match(view.profileIssues.project.implement ?? "", warning);
  assert.equal(view.profiles.investigate.sameAsThread, false);
  assert.match(view.profiles.investigate.issue ?? "", /Choose a provider, model and reasoning/);
  assert.match(view.profiles.review.issue ?? "", /Choose a provider, model and reasoning/);
});

test("a catalogue refresh checks exact model names and ignores failed model discovery", async (t) => {
  const harness = await setUp();
  t.after(() => harness.lifecycle.dispose());
  const update = async (set: object) => (await harness.behavior.callRpc("settings_update", {
    level: "global",
    set,
  })) as SettingsView;
  const view = await update({
    provider: "pi", model: "gpt-6.2-sol", reasoning: "medium",
    investigateProvider: "unavailable", investigateModel: "unknown-model", investigateReasoning: "high",
    reviewProvider: "offline", reviewModel: "unknown-model", reviewReasoning: "high",
  });
  assert.match(view.profiles.implement.issue ?? "", /"gpt-6\.2-sol" isn't offered by "pi"/);
  assert.equal(view.profiles.investigate.issue, null);
  assert.equal(view.profiles.review.issue, null);

  harness.inspection.sdk.stub("providers.models", async (args: { providerId?: string }) => {
    const response = providerModels(args);
    return args.providerId === "pi" ? {
      ...response,
      models: [],
      selectedOnlyModels: [{ id: "other-id", model: "gpt-6.2-sol" }],
    } : response;
  });
  assert.equal((await settingsFor(harness, {})).profiles.implement.issue, null);
});

test("an unknown provider in saved settings is flagged", async (t) => {
  const harness = await setUp();
  t.after(() => harness.lifecycle.dispose());
  const view = (await harness.behavior.callRpc("settings_update", {
    level: "global",
    set: { provider: "not-a-provider", model: "gpt-6.2-astra", reasoning: "high" },
  })) as SettingsView;
  assert.match(view.profiles.implement.issue ?? "", /Unknown provider "not-a-provider"/);
});

test("the CLI refuses unknown provider IDs for every role without saving them", async (t) => {
  const harness = await setUp();
  t.after(() => harness.lifecycle.dispose());
  for (const key of ["provider", "investigateProvider", "reviewProvider"] as const) {
    const result = await harness.behavior.runCli(
      ["set", key, "not-a-provider", "--level", "global"],
      {},
    );
    assert.notEqual(result.exitCode, 0);
    assert.match(result.stderr ?? "", /Unknown provider "not-a-provider"/);
    assert.equal((await settingsFor(harness, {})).values[key], "");
  }
  const result = await harness.behavior.runCli(
    ["set", "provider", "offline", "--level", "global"],
    {},
  );
  assert.equal(result.exitCode, 0, result.stderr);
  assert.equal((await settingsFor(harness, {})).values.provider, "offline");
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
  assert.deepEqual(top?.skills, ["delegate", "catch-up"]);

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

test("startup restores the global configure cache and refreshes saved providers", async (t) => {
  const original = await setUp();
  await original.kv.set("global", {
    delegation: "strict",
    provider: "pi",
    model: "openai-codex/gpt-6.2-sol",
    reasoning: "medium",
  });
  const { harness } = await original.lifecycle.reload(plugin);
  t.after(() => harness.lifecycle.dispose());
  assert.equal(harness.inspection.sdk.callsTo("providers.models").length, 1);
  const configured = await harness.behavior.resolveAgentConfiguration(context({}));
  assert.match(configured?.instructions ?? "", /strict/);
  assert.equal(harness.inspection.sdk.callsTo("providers.models").length, 1);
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
