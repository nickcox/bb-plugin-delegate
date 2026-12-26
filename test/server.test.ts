import assert from "node:assert/strict";
import { test } from "node:test";
import type { BbPluginApi } from "@get-bb/plugin-sdk";
import {
  createFakePluginHost,
  makePluginAgentConfigurationContext,
  makeThreadResponse,
} from "@get-bb/plugin-sdk/testing";
import plugin, { type SettingsView } from "../src/server.ts";
import { runArguments } from "../src/composer.ts";
import { PROFILE_KEYS, pickerTarget } from "../src/settings.ts";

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
        catalog: async () => providerIds.map((id) => ({ id, enabled: true, available: true })),
        list: async () => providerIds.map((id) => ({ id, available: true })),
        models: async (args: { providerId?: string }) => providerModels(args),
      },
      threads: {
        get: async ({ threadId }: { threadId: string }) =>
          makeThreadResponse({
            id: threadId,
            projectId: "proj_a",
            environmentId: "env_a",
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
  assert.equal("teams" in view, false);
  assert.equal("selections" in view, false);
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

test("legacy model keys are ignored without changing behaviour or applying stale selections", async t => {
  const original = await setUp();
  await original.kv.set("global", { land: "pr", model: "old", reviewModel: "old" });
  await original.kv.set("project:proj_a", {
    provider: "obsolete", passes: 3, profiles: { model: 4, land: "ff" }, teamId: "default", generation: "old",
  });
  const { harness } = await original.lifecycle.reload(plugin);
  t.after(() => harness.lifecycle.dispose());
  harness.inspection.sdk.stub("threads.getPluginMetadata", () => ({ settings: {
    reviewReasoning: "low", trackerUpdates: "off", teamId: "unknown", generation: "initial",
  } }));
  await harness.behavior.callRpc("team_update", { action: "save", name: "Second" });
  const view = await settingsFor(harness, { threadId: "thr_1" });
  assert.deepEqual(view.selections, { global: "default", project: null, thread: null });
  assert.deepEqual(view.levels.project, { passes: 3 });
  assert.deepEqual(view.levels.thread, { trackerUpdates: "off" });
  assert.equal(view.values.land, "pr");
  assert.ok(Object.values(view.profiles).every(profile => profile.sameAsThread && profile.reasoning === "high"));
});

test("stored teams tolerate future profile keys without relaxing RPC validation", async t => {
  const original = await setUp();
  const profiles = { provider: "pi", model: modelIds.pi, reasoning: "medium", futureModel: "new" };
  await original.kv.set("global", { delegation: "strict", trackerUpdates: "off", teams: {
    generation: "one", global: "saved", items: [{ id: "saved", name: "Saved", profiles }],
  } });
  const { harness } = await original.lifecycle.reload(plugin);
  t.after(() => harness.lifecycle.dispose());
  const view = await harness.behavior.callRpc("settings_get", {}) as SettingsView;
  assert.equal(view.selections.global, "saved");
  assert.equal(view.values.delegation, "strict");
  assert.equal(view.values.trackerUpdates, "off");
  assert.deepEqual(view.profiles.implement, {
    provider: "pi", model: modelIds.pi, reasoning: "medium", sameAsThread: false, issue: null,
  });
  await assert.rejects(harness.behavior.callRpc("team_update", { action: "edit", id: "saved", set: profiles, unset: [] }));
});

test("team save explains invalid names", async t => {
  const host = await setUp();
  t.after(() => host.lifecycle.dispose());
  for (const [name, message] of [["-bad", /Start with a letter or number/], ["Inherit", /other than Inherit/],
    ["x".repeat(81), /at most 80 characters/]] as const) {
    // End option parsing so the SDK passes a leading hyphen as part of the name.
    const result = await host.behavior.runCli(["team", "save", "--", name], {});
    assert.notEqual(result.exitCode, 0);
    assert.match(result.stderr ?? "", message);
  }
});

test("team CLI previews, saved selections, local resets and validation are independent", async t => {
  const host = await setUp();
  t.after(() => host.lifecycle.dispose());
  const target = { threadId: "thr_1" };
  const cli = async (...args: string[]) => {
    const result = await host.behavior.runCli([...args, "--json"], target);
    assert.equal(result.exitCode, 0, result.stderr);
    return JSON.parse(result.stdout!) as SettingsView;
  };
  const rpc = (method: string, input: unknown) => host.behavior.callRpc(method, input);
  const review = { reviewProvider: "pi", reviewModel: modelIds.pi, reviewReasoning: "high" };
  await rpc("settings_update", { level: "global", set: { ...review, land: "pr", trackerUpdates: "off" } });
  await cli("team", "save", "Economy");
  const saved = await cli("settings");
  const id = saved.teams[1].id;
  assert.equal(saved.selections.global, "default");
  assert.equal(saved.teamId, undefined);
  await rpc("team_update", { action: "edit", id, set: { model: "missing" }, unset: [] });
  assert.equal((await cli("settings")).values.model, "");
  const selected = await cli("set", "team", "Economy", "--level", "global");
  await assert.rejects(rpc("settings_update", {
    level: "global", expectedGlobal: "default", set: { model: "stale" },
  }), /global selection changed/);
  assert.equal((await cli("settings")).values.model, "missing");
  assert.ok(selected.profileIssues.global.implement);
  assert.equal(selected.profiles.review.issue, null);
  assert.equal(selected.profiles.review.model, modelIds.pi);
  const same = { reviewProvider: "", reviewModel: "", reviewReasoning: "" };
  await rpc("settings_update", { ...target, level: "project", set: { ...same, land: "none" } });
  assert.ok((await cli("settings")).profiles.review.sameAsThread);
  const explicit = await cli("set", "team", "Economy", "--level", "thread");
  assert.equal(explicit.selections.thread, id);
  assert.equal(explicit.profiles.review.model, modelIds.pi);
  await rpc("settings_update", { ...target, level: "thread", set: { ...same, model: "thread-model" } });
  const beforeRun = await cli("settings");
  assert.ok(beforeRun.profiles.review.sameAsThread);
  const run = await cli("settings", "--team", "Economy", "--override", "reviewReasoning=medium");
  assert.equal(run.teamId, id);
  assert.equal(run.profiles.review.model, modelIds.pi);
  assert.equal(run.profiles.review.reasoning, "medium");
  assert.equal(run.values.land, "none");
  assert.equal(run.values.trackerUpdates, "off");
  assert.equal(run.profiles.implement.model, "missing");
  assert.deepEqual(run.values, beforeRun.values);
  assert.deepEqual(run.sources, beforeRun.sources);
  assert.equal(run.summary, beforeRun.summary);
  assert.match(run.summary, /thread-model/);
  await rpc("settings_update", { ...target, level: "thread", unset: ["model"] });
  const inherit = await cli("unset", "team", "--level", "thread");
  assert.deepEqual(inherit.levels.thread, same);
  await rpc("settings_update", { ...target, level: "thread", selection: id, unset: Object.keys(same) });
  await rpc("team_update", { action: "rename", id, name: "Budget" });
  const renamed = await cli("settings");
  assert.equal(renamed.selections.thread, id);
  assert.equal(renamed.profiles.review.model, modelIds.pi);
  for (const args of [["settings", "--team", "Economy"], ["team", "save", "budget"], ["team", "save", " "],
    ["set", "team", "unknown", "--level", "global"], ["unset", "team", "--level", "global"]]) {
    assert.notEqual((await host.behavior.runCli([...args, "--json"], target)).exitCode, 0);
  }
  for (const bad of [{ action: "edit", id, set: { land: "ff" }, unset: [] },
    { action: "edit", id, set: {}, unset: ["trackerUpdates"] }, { action: "rename", id, name: "Default" },
    { action: "save", name: "bad\nname" }, { action: "delete", id }, { action: "delete", id, confirm: true },
    { action: "delete", id, confirm: true, replacement: id }, { action: "delete", id, confirm: true, replacement: "gone" }]) {
    await assert.rejects(rpc("team_update", bad));
  }
  assert.deepEqual((await cli("settings")).selections, renamed.selections);
});

test("deletion invalidates references and returning to one permanently clears surviving selections", async t => {
  const host = await setUp();
  const target = { threadId: "thr_1" };
  const manage = async (input: unknown) => (await host.behavior.callRpc("team_update", input)) as { id: string };
  const a = await manage({ action: "save", name: "A" });
  const b = await manage({ action: "save", name: "B" });
  const set = { model: "local", passes: 3 };
  for (const level of ["project", "thread"]) {
    await host.behavior.callRpc("settings_update", { ...target, level, selection: a.id, set });
  }
  await manage({ action: "delete", id: a.id, confirm: true });
  const inherited = await settingsFor(host, target);
  assert.deepEqual(inherited.selections, { global: "default", project: null, thread: null });
  for (const level of ["project", "thread"] as const) {
    assert.deepEqual(inherited.levels[level], set);
    await host.behavior.callRpc("settings_update", { ...target, level, selection: b.id });
  }
  await manage({ action: "delete", id: "default", confirm: true, replacement: b.id });
  await assert.rejects(manage({ action: "delete", id: b.id, confirm: true }));
  await assert.rejects(host.behavior.callRpc("settings_update", { ...target, level: "project", selection: b.id }));
  const { harness } = await host.lifecycle.reload(plugin);
  t.after(() => harness.lifecycle.dispose());
  await harness.behavior.callRpc("team_update", { action: "save", name: "Default" });
  const after = await settingsFor(harness, target);
  assert.deepEqual(after.selections, { global: b.id, project: null, thread: null });
  assert.deepEqual(after.levels.thread, set);
  assert.deepEqual(after.levels.project, set);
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
  const stored = await original.kv.get<{ teams: { items: { profiles: unknown }[] } }>("global");
  assert.deepEqual(stored?.teams.items[0].profiles, { model: "gpt-6.2-astra" });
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
  assert.deepEqual((await bb.storage.kv.get<typeof stored>("global"))?.teams.items[0].profiles, {});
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
    const stored = await harness.kv.get<{ teams: { items: { profiles: unknown }[] } }>("global");
    assert.deepEqual(stored?.teams.items[0].profiles, set);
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

test("concurrent catalogue reads use the thread environment or project, never another target", async (t) => {
  const harness = await setUp();
  t.after(() => harness.lifecycle.dispose());
  const set = { provider: "pi", model: "workspace-model", reasoning: "high" };
  await harness.behavior.callRpc("settings_update", { level: "global", set });
  harness.inspection.sdk.stub("providers.models", async (args: {
    providerId: string; environmentId?: string; projectId?: string;
  }) => {
    const response = providerModels(args);
    if (args.providerId !== "pi") return response;
    const available = args.environmentId === "env_a" && !args.projectId ||
      args.projectId === "proj_b" && !args.environmentId;
    return { ...response, models: available ? [{ model: set.model }] : [] };
  });
  const [thread, project, other, global] = await Promise.all([
    settingsFor(harness, { threadId: "thr_1" }), settingsFor(harness, { projectId: "proj_a" }),
    settingsFor(harness, { projectId: "proj_b" }), settingsFor(harness, {}),
  ]);
  assert.equal(thread.profiles.implement.issue, null);
  assert.equal(thread.profileIssues.global.implement, null);
  assert.equal(other.profiles.implement.issue, null);
  assert.match(project.profiles.implement.issue ?? "", /isn't offered/);
  assert.match(global.profiles.implement.issue ?? "", /isn't offered/);
  harness.inspection.sdk.stub("threads.get", async () => makeThreadResponse({
    id: "thr_2", projectId: "proj_b", environmentId: null, providerId: "claude-code",
  }));
  assert.equal((await settingsFor(harness, { threadId: "thr_2" })).profiles.implement.issue, null);
});

test("known unavailability differs from a failed catalogue lookup", async (t) => {
  const harness = await setUp();
  t.after(() => harness.lifecycle.dispose());
  harness.inspection.sdk.stub("providers.models", async ({ providerId }: { providerId: string }) => {
    if (providerId === "pi") return { ...providerModels({ providerId }), providers: [{ id: "pi", available: false }] };
    if (providerId === "codex") return { ...providerModels({ providerId }), providers: [] };
    throw new Error("offline");
  });
  harness.inspection.sdk.stub("providers.catalog", async () => [
    { id: "codex", enabled: false }, { id: "claude-code", enabled: true, available: true },
  ]);
  const target = { threadId: "thr_1" };
  const view = await harness.behavior.callRpc("settings_update", {
    ...target, level: "thread", set: {
      provider: "pi", model: modelIds.pi, reasoning: "medium",
      reviewProvider: "codex", reviewModel: modelIds.codex, reviewReasoning: "high",
    },
  }) as SettingsView;
  assert.match(view.profiles.implement.issue ?? "", /unavailable/);
  assert.match(view.profiles.review.issue ?? "", /unavailable/);
  assert.equal(view.profiles.investigate.issue, null);
  harness.inspection.sdk.stub("providers.catalog", async () => { throw new Error("offline"); });
  assert.equal((await settingsFor(harness, target)).profiles.review.issue, null);
  for (const code of ["provider_unavailable", "missing_executable", "failed", "timeout"]) {
    harness.inspection.sdk.stub("providers.models", async ({ providerId }: { providerId: string }) => ({
      ...providerModels({ providerId }), modelLoadError: { providerId, code, detail: null },
    }));
    const issue = (await settingsFor(harness, target)).profiles.review.issue;
    if (code === "failed" || code === "timeout") assert.equal(issue, null);
    else assert.match(issue ?? "", /unavailable/);
  }
});

test("fallback availability comes from the thread environment, not the default host", async (t) => {
  const harness = await setUp();
  t.after(() => harness.lifecycle.dispose());
  const target = { threadId: "thr_1" };
  harness.inspection.sdk.stub("providers.models", async ({ providerId }: { providerId: string }) => {
    if (providerId === "codex") return { ...providerModels({ providerId }), providers: [] };
    throw new Error("model discovery failed");
  });
  harness.inspection.sdk.stub("providers.catalog", async () => [
    { id: "claude-code", enabled: true, available: false },
    { id: "codex", enabled: true, available: true },
  ]);
  const scopes: string[] = [];
  harness.inspection.sdk.stub("providers.list", async ({ environmentId }: { environmentId: string }) => {
    scopes.push(environmentId);
    return [{ id: "claude-code", available: true }, { id: "codex", available: false }];
  });
  const view = await harness.behavior.callRpc("settings_update", {
    ...target, level: "project", set: {
      provider: "claude-code", model: modelIds["claude-code"], reasoning: "high",
      reviewProvider: "codex", reviewModel: modelIds.codex, reviewReasoning: "high",
    },
  }) as SettingsView;
  assert.deepEqual(scopes, ["env_a", "env_a"]);
  assert.equal(view.profiles.implement.issue, null);
  assert.match(view.profiles.review.issue ?? "", /unavailable/);
  const project = await settingsFor(harness, { projectId: "proj_a" });
  assert.equal(project.profiles.implement.issue, null);
  assert.equal(scopes.length, 2, "list cannot be scoped to a project alone");
  harness.inspection.sdk.stub("providers.list", async () => { throw new Error("offline"); });
  const failed = await settingsFor(harness, target);
  assert.equal(failed.profiles.implement.issue, null);
  assert.equal(failed.profiles.review.issue, null);
  harness.inspection.sdk.stub("providers.list", async () => []);
  assert.equal((await settingsFor(harness, target)).profiles.implement.issue, null);
  harness.inspection.sdk.stub("providers.catalog", async () => []);
  assert.match((await settingsFor(harness, target)).profiles.implement.issue ?? "", /Unknown provider/);
});

test("validate explicit and inherited reasoning against known model choices only", async (t) => {
  const harness = await setUp();
  t.after(() => harness.lifecycle.dispose());
  harness.inspection.sdk.stub("providers.models", async ({ providerId }: { providerId: string }) => ({
    ...providerModels({ providerId }), models: [], selectedOnlyModels: [{
      model: modelIds[providerId], reasoningDiscovery: providerId === "pi" ? "unknown" : "known",
      supportedReasoningEfforts: [{ reasoningEffort: "medium" }],
    }],
  }));
  const view = await harness.behavior.callRpc("settings_update", {
    threadId: "thr_1", level: "project", set: {
      provider: "pi", model: modelIds.pi, reasoning: "high",
      reviewProvider: "codex", reviewModel: modelIds.codex, reviewReasoning: "high",
    },
  }) as SettingsView;
  assert.equal(view.profiles.implement.issue, null);
  assert.match(view.profiles.review.issue ?? "", /Reasoning level "high"/);
  assert.match(view.profiles.investigate.issue ?? "", /Reasoning level "high"/);
  assert.equal(view.profiles.investigate.sameAsThread, true);
  const incomplete = await harness.behavior.callRpc("settings_update", {
    threadId: "thr_1", level: "project", unset: ["reviewReasoning"],
  }) as SettingsView;
  assert.match(incomplete.profiles.review.issue ?? "", /Choose a provider, model and reasoning/);
});

test("only a known empty reasoning list permits an omitted level and rejects an explicit one", async (t) => {
  const harness = await setUp();
  t.after(() => harness.lifecycle.dispose());
  const target = { threadId: "thr_1" };
  harness.inspection.sdk.stub("threads.defaultExecutionOptions", async () => ({
    model: modelIds["claude-code"], reasoningLevel: "medium", permissionMode: "auto",
    serviceTier: "default", source: "client/thread/start",
  }));
  let discovery = "known";
  harness.inspection.sdk.stub("providers.models", async ({ providerId }: { providerId: string }) => {
    if (discovery === "failed") throw new Error("offline");
    return {
      ...providerModels({ providerId }),
      models: [modelIds[providerId], "other-model"].map((model) => ({
        model, reasoningDiscovery: discovery, supportedReasoningEfforts: [], defaultReasoningEffort: "medium",
      })),
    };
  });
  const view = await harness.behavior.callRpc("settings_update", {
    ...target, level: "project", set: {
      provider: "pi", model: modelIds.pi,
      reviewProvider: "codex", reviewModel: modelIds.codex, reviewReasoning: "high",
    },
  }) as SettingsView;
  assert.equal(view.profiles.implement.issue, null);
  assert.deepEqual(view.profiles.investigate, {
    provider: "claude-code", model: modelIds["claude-code"], reasoning: "", sameAsThread: true, issue: null,
  });
  assert.match(view.profiles.review.issue ?? "", /no selectable reasoning levels/);
  const result = await harness.behavior.runCli([
    "settings", "--json", "--override", "reviewReasoning=same", "--override", "investigateReasoning=medium",
  ], target);
  assert.equal(result.exitCode, 0, result.stderr);
  const effective = JSON.parse(result.stdout ?? "") as SettingsView;
  assert.equal(effective.profiles.review.issue, null);
  assert.equal(effective.profiles.review.reasoning, "");
  assert.match(effective.profiles.investigate.issue ?? "", /no selectable reasoning levels/);
  const partial = await harness.behavior.runCli([
    "settings", "--json", "--override", "investigateModel=other-model",
    "--override", "reviewProvider=same", "--override", "reviewModel=same", "--override", "reviewReasoning=same",
  ], target);
  assert.equal(partial.exitCode, 0, partial.stderr);
  const profiles = (JSON.parse(partial.stdout ?? "") as SettingsView).profiles;
  assert.deepEqual(profiles.review, view.profiles.investigate);
  assert.deepEqual(profiles.investigate, {
    provider: "claude-code", model: "other-model", reasoning: "", sameAsThread: false, issue: null,
  });
  for (discovery of ["unknown", "failed"]) {
    const unchecked = await settingsFor(harness, target);
    assert.match(unchecked.profiles.implement.issue ?? "", /Choose a provider/);
    assert.equal(unchecked.profiles.investigate.reasoning, "medium");
    assert.equal(unchecked.profiles.review.issue, null);
  }
});

test("picker routes discovery and validation to the same thread environment and rejects stale targets", async (t) => {
  const harness = await setUp();
  t.after(() => harness.lifecycle.dispose());
  const thread = { threadId: "thr_1" };
  const target = pickerTarget(await settingsFor(harness, thread));
  assert.deepEqual(target.routing, { kind: "environment", environmentId: "env_a" });
  const selection = { provider: "pi", model: modelIds.pi, reasoning: "high" };
  const check = () => harness.behavior.callRpc("profile_pick", { ...target.input, ...selection });
  const scopes: string[] = [];
  harness.inspection.sdk.stub("providers.models", async (args: { providerId: string; environmentId: string }) => {
    scopes.push(args.environmentId);
    return providerModels(args);
  });
  await check();
  assert.deepEqual(scopes, ["env_a"]);
  harness.inspection.sdk.stub("threads.get", async () => makeThreadResponse({
    id: thread.threadId, projectId: "proj_a", environmentId: "env_b", providerId: "claude-code",
  }));
  await assert.rejects(check(), /environment changed/);
  const refreshed = pickerTarget(await settingsFor(harness, thread));
  assert.deepEqual(refreshed.routing, { kind: "environment", environmentId: "env_b" });
});

test("picker keeps default discovery for global, project and environmentless thread settings", async (t) => {
  const harness = await setUp();
  t.after(() => harness.lifecycle.dispose());
  harness.inspection.sdk.stub("threads.get", async () => makeThreadResponse({
    id: "thr_1", projectId: "proj_a", environmentId: null, providerId: "claude-code",
  }));
  for (const target of [{}, { projectId: "proj_a" }, { threadId: "thr_1" }]) {
    const settings = await settingsFor(harness, target);
    assert.equal(settings.environmentId, null);
    const picker = pickerTarget(settings);
    assert.equal(picker.routing, undefined);
    assert.deepEqual(picker.input, "threadId" in target ? { ...target, expectedEnvironmentId: null } : target);
  }
});

test("picker clears stale reasoning and one-run arguments survive CLI resolution for all roles", async (t) => {
  const harness = await setUp();
  t.after(() => harness.lifecycle.dispose());
  const target = { threadId: "thr_1" };
  const selection = { provider: "pi", model: modelIds.pi, reasoning: "high" };
  harness.inspection.sdk.stub("providers.models", async (args: {
    providerId: string; environmentId?: string;
  }) => ({
    ...providerModels(args),
    models: [{
      model: modelIds[args.providerId], supportedReasoningEfforts: [],
      reasoningDiscovery: args.environmentId === "env_a" ? "known" : "unknown",
    }],
  }));
  const pick = await harness.behavior.callRpc("profile_pick", { ...target, ...selection }) as SettingsView["profiles"]["implement"];
  assert.deepEqual(pick, { ...selection, sameAsThread: false, reasoning: "", issue: null });
  const saved = await harness.behavior.callRpc("settings_update", {
    ...target, level: "project", set: { reviewProvider: "pi", reviewModel: "obsolete", reviewReasoning: "high" },
  }) as SettingsView;
  assert.ok(saved.profiles.review.issue);
  for (const role of ["implement", "document", "investigate", "review"] as const) {
    const keys = PROFILE_KEYS[role];
    const text = runArguments(saved.values, {
      [keys.provider]: pick.provider, [keys.model]: pick.model, [keys.reasoning]: pick.reasoning,
    }, "auto");
    const pairs = text.split(" ");
    assert.ok(pairs.includes(`${keys.reasoning}=same`));
    const result = await harness.behavior.runCli([
      "settings", "--json", ...pairs.flatMap((pair) => ["--override", pair]),
    ], target);
    assert.equal(result.exitCode, 0, result.stderr);
    const view = JSON.parse(result.stdout ?? "") as SettingsView;
    assert.deepEqual(view.profiles[role], pick);
    assert.deepEqual(view.values, saved.values);
  }
  assert.deepEqual((await settingsFor(harness, target)).levels, saved.levels);
});

test("picker permits blank reasoning only for known empty choices", async (t) => {
  const harness = await setUp();
  t.after(() => harness.lifecycle.dispose());
  const pick = async (reasoning: string) => await harness.behavior.callRpc("profile_pick", {
    projectId: "proj_a", provider: "pi", model: modelIds.pi, reasoning,
  }) as SettingsView["profiles"]["implement"];
  let discovery = "unknown";
  const choices: { reasoningEffort: string }[] = [];
  harness.inspection.sdk.stub("providers.models", async ({ projectId }: { projectId?: string }) => {
    if (discovery === "failed") throw new Error("offline");
    return {
      ...providerModels({ providerId: "pi" }),
      models: projectId === "proj_a" ? [{
        model: modelIds.pi, reasoningDiscovery: discovery, supportedReasoningEfforts: choices,
      }] : [],
    };
  });
  assert.ok((await pick("")).issue);
  assert.equal((await pick("high")).reasoning, "high");
  discovery = "failed";
  assert.ok((await pick("")).issue);
  discovery = "known";
  assert.equal((await pick("")).issue, null);
  choices.push({ reasoningEffort: "medium" });
  assert.ok((await pick("")).issue);
  assert.ok((await pick("high")).issue);
  assert.equal((await pick("medium")).issue, null);
});

test("run picker profiles survive changes to saved settings for every role", async t => {
  const harness = await setUp();
  t.after(() => harness.lifecycle.dispose());
  const target = { threadId: "thr_1" };
  for (const role of ["implement", "document", "investigate", "review"] as const) {
    const keys = PROFILE_KEYS[role];
    const profile = (provider: string, model: string, reasoning: string) => ({
      [keys.provider]: provider, [keys.model]: model, [keys.reasoning]: reasoning,
    });
    const save = async (set: object) => await harness.behavior.callRpc("settings_update", {
      ...target, level: "thread", set,
    }) as SettingsView;
    const pick = profile("codex", modelIds.codex, "high");
    const inherit = profile("", "", "");
    for (const [before, selection] of [
      [profile("codex", "previous", "high"), pick], [pick, pick], [inherit, inherit],
    ]) {
      const saved = await save(before);
      const args = runArguments(saved.values, selection, "auto").split(" ");
      assert.equal(args.length, 3);
      const changed = await save(profile("pi", modelIds.pi, "low"));
      const result = await harness.behavior.runCli([
        "settings", "--json", ...args.flatMap(pair => ["--override", pair]),
      ], target);
      assert.equal(result.exitCode, 0, result.stderr);
      const view = JSON.parse(result.stdout ?? "") as SettingsView;
      assert.deepEqual(view.profiles[role], selection === inherit ? saved.profiles[role] : {
        provider: "codex", model: modelIds.codex, reasoning: "high", sameAsThread: false, issue: null,
      });
      assert.deepEqual((await settingsFor(harness, target)).levels, changed.levels);
    }
  }
});

test("run-only CLI overrides check effective profiles without changing saved settings", async (t) => {
  const harness = await setUp();
  t.after(() => harness.lifecycle.dispose());
  const target = { threadId: "thr_1" };
  const saved = await harness.behavior.callRpc("settings_update", {
    ...target, level: "thread", set: { provider: "codex", reviewModel: "missing" },
  }) as SettingsView;
  const before = harness.inspection.realtimeSignals.length;
  const result = await harness.behavior.runCli([
    "settings", "--json", "--override", `model=${modelIds.codex}`, "--override", "reasoning=medium",
    "--override", "reviewProvider=same", "--override", "reviewModel=same", "--override", "reviewReasoning=same",
    "--override", "investigateReasoning=medium",
  ], target);
  assert.equal(result.exitCode, 0, result.stderr);
  const view = JSON.parse(result.stdout ?? "") as SettingsView;
  assert.deepEqual(view.profiles.implement, {
    provider: "codex", model: modelIds.codex, reasoning: "medium", issue: null, sameAsThread: false,
  });
  assert.deepEqual(view.profiles.review, saved.profiles.investigate);
  assert.deepEqual(view.profiles.investigate, {
    ...saved.profiles.investigate, reasoning: "medium", sameAsThread: false,
  });
  assert.ok(view.profileIssues.thread.implement);
  assert.deepEqual(view.values, saved.values);
  assert.deepEqual(await harness.behavior.callRpc("settings_get", target), saved);
  assert.equal(harness.inspection.realtimeSignals.length, before);
  const bad = await harness.behavior.runCli(["settings", "--json", "--override", "investigateModel=bad"], target);
  assert.match(JSON.parse(bad.stdout ?? "").profiles.investigate.issue, /isn't offered/);
  const invalid = await harness.behavior.runCli(["settings", "--json", "--override", "passes=3"], target);
  assert.notEqual(invalid.exitCode, 0);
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

test("Document settings persist independently and warn at the affected level", async t => {
  const harness = await setUp();
  t.after(() => harness.lifecycle.dispose());
  const target = { threadId: "thr_1" };
  const before = await settingsFor(harness, target);
  assert.equal(before.profiles.document.sameAsThread, true);
  const result = await harness.behavior.runCli(["set", "documentProvider", "pi", "--level", "global"], target);
  assert.equal(result.exitCode, 0, result.stderr);
  assert.match(result.stdout ?? "", /Warning \(document\)/);
  await harness.behavior.callRpc("settings_update", {
    ...target, level: "project", set: { documentModel: modelIds.pi, documentReasoning: "high" },
  });
  const saved = await settingsFor(harness, target);
  assert.ok(saved.profileIssues.global.document);
  assert.deepEqual(saved.profiles.document, {
    provider: "pi", model: modelIds.pi, reasoning: "high", sameAsThread: false, issue: null,
  });
  assert.deepEqual(saved.profiles.implement, before.profiles.implement);
});

test("the CLI refuses unknown provider IDs for every role without saving them", async (t) => {
  const harness = await setUp();
  t.after(() => harness.lifecycle.dispose());
  for (const key of ["provider", "documentProvider", "investigateProvider", "reviewProvider"] as const) {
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
  assert.deepEqual(fresh?.skills, ["delegate", "catch-up"]);
  const fork = await harness.behavior.resolveAgentConfiguration(context({ originKind: "fork" }));
  assert.deepEqual(fork?.skills, ["delegate"]);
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
  assert.deepEqual(child?.skills, []);

  const childFork = await harness.behavior.resolveAgentConfiguration(
    context({ parentThreadId: "thr_parent", originKind: "fork" }),
  );
  assert.equal(childFork?.instructions ?? null, null);
  assert.deepEqual(childFork?.skills, []);

  const sideChat = await harness.behavior.resolveAgentConfiguration(
    context({ originKind: "fork" }),
  );
  assert.equal(sideChat?.instructions ?? null, null);
  assert.deepEqual(sideChat?.skills, ["delegate"]);
  await harness.lifecycle.dispose();
});

test("startup restores policy without fetching models until settings are read", async (t) => {
  const original = await setUp();
  await original.kv.set("global", {
    delegation: "strict",
    teams: { global: "a", generation: "one", items: [{ id: "a", name: "One", profiles: {
      provider: "pi", model: "openai-codex/gpt-6.2-sol", reasoning: "medium",
    } }] },
  });
  await original.kv.set("project:proj_a", { passes: 3 });
  await original.kv.set("project:proj_b", { provider: "codex", model: modelIds.codex });
  const { harness } = await original.lifecycle.reload(plugin);
  t.after(() => harness.lifecycle.dispose());
  const configured = await harness.behavior.resolveAgentConfiguration(context({}));
  assert.match(configured?.instructions ?? "", /strict/);
  assert.match(configured?.instructions ?? "", /explicit user request .*overrides this policy/i);
  assert.equal(harness.inspection.sdk.callsTo("providers.models").length, 0);
  const view = await settingsFor(harness, { projectId: "proj_a" });
  assert.equal(view.values.passes, 3);
  assert.equal(harness.inspection.sdk.callsTo("providers.models").length, 1);
});

test("configure restores distinct global, project and thread policies after startup", async (t) => {
  const original = await setUp();
  for (const [level, delegation] of [["global", "prefer"], ["project", "strict"], ["thread", "off"]]) {
    await original.behavior.callRpc("settings_update", {
      threadId: "thr_1", level, set: { delegation },
    });
  }
  const { bb, harness } = await original.lifecycle.reload(plugin);
  t.after(() => harness.lifecycle.dispose());
  const configure = (options: Parameters<typeof context>[0]) =>
    harness.behavior.resolveAgentConfiguration(context(options));
  assert.match((await configure({ projectId: "proj_b" }))?.instructions ?? "", /prefer/);
  assert.match((await configure({}))?.instructions ?? "", /strict/);
  const pluginMetadata = await bb.sdk.threads.getPluginMetadata({ threadId: "thr_1" });
  assert.ok(pluginMetadata);
  assert.equal((await configure({ pluginMetadata }))?.instructions ?? null, null);
});

for (const level of ["global", "project", "thread"] as const) {
  test(`overlapping ${level} patches preserve sets and unsets`, async (t) => {
    const harness = await setUp();
    t.after(() => harness.lifecycle.dispose());
    const target = { threadId: "thr_1" };
    const update = (patch: object) => harness.behavior.callRpc("settings_update", { ...target, level, ...patch });
    await Promise.all([update({ set: { passes: 2 } }), update({ set: { land: "pr" } })]);
    const first = await settingsFor(harness, target);
    assert.equal(first.values.land, "pr");
    assert.equal(first.values.passes, 2);
    await Promise.all([update({ unset: ["land"] }), update({ set: { split: "off" } })]);
    const next = await settingsFor(harness, target);
    assert.equal(next.values.land, "none");
    assert.equal(next.values.split, "off");
    assert.equal(next.values.passes, 2);
  });
}

for (const level of ["thread", "project", "global"] as const) {
  test(`delayed ${level} lookup cannot overwrite a later save, even across a failed lookup`, async t => {
    const harness = await setUp();
    t.after(() => harness.lifecycle.dispose());
    let release!: () => void;
    const delay = new Promise<void>(resolve => { release = resolve; });
    let lookups = 0;
    harness.inspection.sdk.stub("threads.get", async ({ threadId }: { threadId: string }) => {
      const n = ++lookups;
      if (n === 1) await delay;
      if (n === 2) throw new Error("lookup failed");
      return makeThreadResponse({ id: threadId, projectId: "proj_a" });
    });
    const target = { threadId: "thr_1" };
    const save = (land: string) => harness.behavior.callRpc("settings_update", { ...target, level, set: { land } });
    const first = save("pr");
    const failed = assert.rejects(save("ff"), /lookup failed/);
    // Let the fake host dispatch both RPCs before invoking the CLI.
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(lookups, 2);
    const last = level === "thread" ? save("none") : harness.behavior.runCli(
      ["set", "land", "none", "--level", level, "--project", "proj_a"], {},
    ).then(result => assert.equal(result.exitCode, 0, result.stderr));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(lookups, level === "thread" ? 3 : 2);
    assert.equal(harness.inspection.realtimeSignals.length, 0);
    release();
    await Promise.all([first, failed, last]);
    assert.equal((await settingsFor(harness, target)).levels[level].land, "none");
  });
}

test("CLI provider validation cannot delay a save past a later RPC write", async t => {
  const harness = await setUp();
  t.after(() => harness.lifecycle.dispose());
  let release!: () => void;
  const delay = new Promise<void>(resolve => { release = resolve; });
  let calls = 0;
  harness.inspection.sdk.stub("providers.catalog", async () => {
    if (++calls === 1) await delay;
    return providerIds.map(id => ({ id, enabled: true, available: true }));
  });
  const first = harness.behavior.runCli(["set", "provider", "pi", "--level", "project", "--project", "proj_a"], {});
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 1);
  const last = harness.behavior.callRpc("settings_update", {
    threadId: "thr_1", level: "project", set: { provider: "codex" },
  });
  await new Promise(resolve => setImmediate(resolve));
  release();
  assert.equal((await first).exitCode, 0);
  await last;
  assert.equal((await settingsFor(harness, { projectId: "proj_a" })).values.provider, "codex");
});

test("a failed metadata write does not block the next queued update", async (t) => {
  const harness = await setUp();
  t.after(() => harness.lifecycle.dispose());
  let attempts = 0;
  let saved: object | null = null;
  harness.inspection.sdk.stub("threads.updatePluginMetadata", async ({ set }: { set: object }) => {
    if (++attempts === 1) throw new Error("save failed");
    saved = set;
    return set;
  });
  const update = (passes: number) => harness.behavior.callRpc("settings_update", {
    threadId: "thr_1", level: "thread", set: { passes },
  });
  await Promise.all([assert.rejects(update(2), /save failed/), update(3)]);
  assert.deepEqual(saved, { settings: { passes: 3 } });
});

test("CLI and RPC reject conflicting IDs before reading or saving a project", async (t) => {
  const harness = await setUp();
  t.after(() => harness.lifecycle.dispose());
  const target = { threadId: "thr_1", projectId: "proj_b" };
  const message = /belongs to project proj_a, not proj_b/;
  await assert.rejects(harness.behavior.callRpc("settings_get", target), message);
  await assert.rejects(harness.behavior.callRpc("settings_update", {
    ...target, level: "project", set: { passes: 3 },
  }), message);
  for (const command of [["settings"], ["set", "passes", "3", "--level", "project"]]) {
    const result = await harness.behavior.runCli([...command, "--thread", "thr_1", "--project", "proj_b"], {});
    assert.notEqual(result.exitCode, 0);
    assert.match(result.stderr ?? "", message);
  }
  assert.equal(await harness.kv.get("project:proj_b"), undefined);
  assert.equal(await harness.kv.get("project:proj_a"), undefined);
  const result = await harness.behavior.runCli(
    ["set", "passes", "3", "--level", "project", "--project", "proj_b"], { threadId: "thr_1" },
  );
  assert.equal(result.exitCode, 0, result.stderr);
  assert.deepEqual(await harness.kv.get("project:proj_b"), { passes: 3 });
});

test("failed execution options leave saves successful but inherited profiles unresolved", async (t) => {
  const harness = await setUp();
  t.after(() => harness.lifecycle.dispose());
  harness.inspection.sdk.stub("threads.defaultExecutionOptions", async () => { throw new Error("offline"); });
  const target = { threadId: "thr_1" };
  const view = await harness.behavior.callRpc("settings_update", {
    ...target, level: "project", set: { passes: 3 },
  }) as SettingsView;
  assert.match(view.profiles.review.issue ?? "", /Could not resolve/);
  const result = await harness.behavior.runCli(["set", "split", "off", "--level", "project"], target);
  assert.equal(result.exitCode, 0, result.stderr);
  assert.deepEqual(await harness.kv.get("project:proj_a"), { passes: 3, split: "off" });
});

test("a failed post-save metadata read reports that the change persisted", async (t) => {
  const harness = await setUp();
  t.after(() => harness.lifecycle.dispose());
  harness.inspection.sdk.stub("threads.getPluginMetadata", async () => { throw new Error("offline"); });
  const target = { threadId: "thr_1" };
  await assert.rejects(harness.behavior.callRpc("settings_update", {
    ...target, level: "global", set: { passes: 3 },
  }), /Settings saved, but/);
  const result = await harness.behavior.runCli(["unset", "passes", "--level", "global"], target);
  assert.match(result.stderr ?? "", /Settings saved, but/);
  assert.equal(await harness.kv.get("global"), undefined);
});
