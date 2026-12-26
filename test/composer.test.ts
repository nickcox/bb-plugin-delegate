import assert from "node:assert/strict";
import test from "node:test";
import type { PluginComposerApi } from "@get-bb/plugin-sdk/app";
import { defaultSource, runArguments, runFields, sendDelegate } from "../src/composer.ts";
import { latestResult } from "../src/latest-result.ts";
import { DEFAULT_SETTINGS } from "../src/settings.ts";

test("only forward commit history for runs that can land work", () => {
  const saved = { ...DEFAULT_SETTINGS, land: "ff" as const };
  const run = { commitHistory: "group" as const };
  assert.equal(runArguments(saved, run, "implement"), "commitHistory=group");
  assert.equal(runArguments(saved, run, "investigate"), "");
  assert.equal(runArguments(saved, { ...run, land: "none" }, "auto"), "land=none");
  assert.equal(runArguments(DEFAULT_SETTINGS, run, "implement"), "");
  assert.equal(runArguments(DEFAULT_SETTINGS, { ...run, land: "pr" }, "document"), "land=pr commitHistory=group");
  assert.equal(runArguments({ ...saved, ...run }, run, "auto"), "");
});

test("only explicit run teams and complete visible picker choices reach the request", () => {
  const run = { reviewProvider: "", reviewModel: "", reviewReasoning: "", model: "x", provider: "pi", reasoning: "high" };
  assert.equal(runArguments(DEFAULT_SETTINGS, {}, "auto"), "");
  assert.equal(runArguments(DEFAULT_SETTINGS, run, "investigate", "task", "taskmd", "Low cost"),
    'team="Low cost" tracker=taskmd');
  assert.equal(runArguments(DEFAULT_SETTINGS, run, "document", "composer", undefined, "Economy"),
    "team=Economy reviewProvider=same reviewModel=same reviewReasoning=same");
  assert.throws(() => runArguments(DEFAULT_SETTINGS, {}, "auto", "composer", undefined, "bad\nland=pr"));
});

const request = {
  source: "composer", kind: "auto", reference: "", instructions: "Check tests", settingsText: "",
} as const;
const original: PluginComposerApi["draft"] = {
  text: "See @app",
  mentions: [{ kind: "project", projectId: "p", label: "app", from: 4, to: 8 }],
  attachments: [{ type: "localFile", path: "a.txt", name: "a.txt", sourceProjectId: "p" }],
};

const empty = { text: "", mentions: [], attachments: [] };
const fileRequest = { ...request, source: "file", reference: "plan.md" } as const;

function fakeComposer(draft = original) {
  const sent: PluginComposerApi["draft"][] = [];
  return {
    key: "c", draft, sent, selection: null, scope: { kind: "new-thread" as const, projectId: "p" },
    isRunning: false, isSubmitting: false, isSubmittingBlocked: !draft.text,
    submittingBlockedReason: draft.text ? null : "Type a message first.",
    get isEmpty() { return !this.draft.text && !this.draft.attachments.length; },
    replace(next: Parameters<PluginComposerApi["replace"]>[0]) {
      const replacement = typeof next === "function" ? next(this.draft) : next;
      this.draft = { ...this.draft, ...replacement };
    },
    async submit(options?: Parameters<PluginComposerApi["submit"]>[0]) {
      assert.equal(this.isSubmittingBlocked, false);
      assert.deepEqual(options, { experimental_mode: "queue-if-active" });
      sent.push(this.draft);
      this.draft = { text: "", mentions: [], attachments: [] };
    },
  };
}

test("both composer paths default to conversation only in an empty existing thread", async () => {
  const scope = { kind: "thread", threadId: "thr_1", projectId: "p", environmentId: "env_1" } as const;
  assert.equal(defaultSource({ scope, isEmpty: true }), "conversation");
  assert.equal(defaultSource({ scope, isEmpty: false }), "composer");
  for (const draft of [empty, { ...original, text: "", mentions: [] }]) {
    const composer = fakeComposer(draft);
    // A ready attachment can enable bb's send button without a task.
    if (draft.attachments.length) composer.isSubmittingBlocked = false;
    const source = defaultSource(composer);
    assert.equal(source, "composer");
    await assert.rejects(sendDelegate(composer, { ...request, source }), /Type the task/);
    assert.equal(composer.draft, draft);
    assert.equal(composer.sent.length, 0);
  }
});

test("a failed send restores the draft and retry sends one command with the original pills", async () => {
  const composer = fakeComposer();
  const submit = composer.submit;
  composer.submit = async () => {
    composer.draft = structuredClone(composer.draft);
    throw new Error("offline");
  };
  await assert.rejects(sendDelegate(composer, request), /offline/);
  assert.deepEqual(composer.draft, original);
  composer.submit = submit;
  await sendDelegate(composer, request);
  const [message] = composer.sent;
  assert.equal(message.text, "/delegate\n\nSee @app\n\nExtra instructions:\nCheck tests");
  assert.deepEqual(message.mentions.map((m) => m.kind), ["command", "project"]);
  const pill = message.mentions[1];
  assert.equal(message.text.slice(pill.from, pill.to), "@app");
  assert.deepEqual(message.attachments, original.attachments);
});

test("cancelling the editor wait restores the draft and releases the send lock for retry", async () => {
  for (const source of ["conversation", "file", "task"] as const) {
    const composer = fakeComposer(empty);
    const controller = new AbortController();
    const run = { ...fileRequest, source };
    const pending = sendDelegate(composer, run, undefined, controller.signal);
    assert.match(composer.draft.text, /^\/delegate/);
    controller.abort();
    composer.isSubmittingBlocked = false;
    await assert.rejects(pending, { name: "AbortError" });
    assert.deepEqual(composer.draft, empty);
    assert.deepEqual(composer.sent, []);
    await sendDelegate(composer, run);
    assert.equal(composer.sent.length, 1);
  }
});

test("cancellation keeps edits, changed mentions and new attachments", async () => {
  for (const change of [{ text: "new", mentions: [] }, { mentions: [] }, { attachments: original.attachments }]) {
    const composer = fakeComposer(empty);
    const controller = new AbortController();
    const pending = sendDelegate(composer, fileRequest, undefined, controller.signal);
    const edited = { ...composer.draft, ...change };
    composer.draft = edited;
    controller.abort();
    await assert.rejects(pending, { name: "AbortError" });
    assert.deepEqual(composer.draft, change.attachments ? { ...empty, ...change } : edited);
    assert.deepEqual(composer.sent, []);
  }
});

test("dismissal after submit starts cannot cancel a successful send", async () => {
  const composer = fakeComposer();
  const controller = new AbortController();
  const pending = sendDelegate(composer, request, undefined, controller.signal);
  assert.equal(composer.sent.length, 1);
  controller.abort();
  await pending;
  assert.deepEqual(composer.draft, empty);
});

test("a settings refresh failure before submit restores the draft", async () => {
  const composer = fakeComposer(empty);
  let current = true;
  const pending = sendDelegate(composer, fileRequest, () => current);
  current = false;
  composer.isSubmittingBlocked = false;
  await assert.rejects(pending, /failed to refresh/);
  assert.deepEqual(composer.draft, empty);
  assert.deepEqual(composer.sent, []);
});

test("rollback keeps newer attachments and does not replace newer text or mentions", async () => {
  for (const change of [{ attachments: [] }, { text: "new", mentions: [] }, { mentions: [] }]) {
    const composer = fakeComposer();
    let expected = original;
    composer.submit = async () => {
      composer.draft = { ...composer.draft, ...change };
      expected = change.attachments ? { ...original, ...change } : composer.draft;
      throw new Error("rejected");
    };
    await assert.rejects(sendDelegate(composer, request), /rejected/);
    assert.deepEqual(composer.draft, expected);
  }
});

test("an empty composer waits for the host render before sending agreed steps, files or tasks", async () => {
  for (const source of ["conversation", "file", "task"] as const) {
    const composer = fakeComposer(empty);
    if (source !== "conversation") composer.submittingBlockedReason = "Enter a prompt or attach a file.";
    const sending = sendDelegate(composer, { ...request, source, reference: "ref" });
    await new Promise((resolve) => setTimeout(resolve, 1));
    composer.isSubmittingBlocked = false;
    await sending;
    assert.match(composer.sent[0].text, /^\/delegate task=(conversation|ref)/);
  }
});

test("switching new-thread environments during the empty-editor wait cancels a file or tracker send", async () => {
  for (const source of ["file", "task"] as const) {
    const environment = { type: "reuse" as const, environmentId: "a" };
    const composer = { ...fakeComposer(empty), selection: { environment } };
    const sending = sendDelegate(composer, { ...fileRequest, source });
    environment.environmentId = "b";
    composer.isSubmittingBlocked = false;
    await assert.rejects(sending, /workspace changed/);
    assert.equal(composer.sent.length, 0);
    assert.deepEqual(composer.draft, empty);
  }
});

test("the one-run tracker choice applies only to the task source", () => {
  const run = { tracker: "bb-tasks" } as const;
  assert.equal(runArguments(DEFAULT_SETTINGS, run, "investigate", "task"), "tracker=bb-tasks");
  assert.equal(runArguments(DEFAULT_SETTINGS, run, "implement"), "");
  assert.equal(runArguments({ ...DEFAULT_SETTINGS, ...run }, run, "auto", "task"), "");
  for (const tracker of ["bb-tasks", "taskmd"] as const) {
    const saved = { ...DEFAULT_SETTINGS, tracker };
    assert.equal(runArguments(saved, {}, "auto", "task", tracker), `tracker=${tracker}`);
    assert.equal(runArguments(saved, { tracker: "auto" }, "auto", "task", tracker), `tracker=${tracker}`);
    assert.equal(runArguments(DEFAULT_SETTINGS, { tracker }, "auto", "task", tracker), `tracker=${tracker}`);
    assert.equal(runArguments(saved, run, "auto", "file", tracker), "");
  }
});

test("the shared send path guards active turns before replacement and again before submit", async () => {
  const composer = fakeComposer();
  composer.isRunning = true;
  await assert.rejects(sendDelegate(composer, request), /current turn/);
  assert.equal(composer.draft, original);
  composer.isRunning = false;
  const waiting = fakeComposer(empty);
  const sending = sendDelegate(waiting, fileRequest);
  await assert.rejects(sendDelegate(waiting, fileRequest), /already being sent/);
  waiting.isRunning = true;
  waiting.isSubmittingBlocked = false;
  await assert.rejects(sending, /current turn/);
  assert.deepEqual(waiting.draft, empty);
  assert.equal(waiting.sent.length, 0);
});

test("changing threads while the editor updates cancels a conversation send", async () => {
  const composer = {
    ...fakeComposer(empty),
    scope: { kind: "thread" as const, threadId: "top", projectId: "p", environmentId: "env" },
  };
  const sending = sendDelegate(composer, { ...request, source: "conversation" });
  composer.scope.threadId = "child";
  composer.isSubmittingBlocked = false;
  await assert.rejects(sending, /thread changed/);
  assert.deepEqual(composer.draft, empty);
  assert.equal(composer.sent.length, 0);
});

test("a project change during the readiness wait cancels the pending send", async () => {
  const composer = fakeComposer(empty);
  const sending = sendDelegate(composer, fileRequest);
  composer.scope.projectId = "other";
  composer.isSubmittingBlocked = false;
  await assert.rejects(sending, /project changed/);
  assert.deepEqual(composer.draft, empty);
  assert.equal(composer.sent.length, 0);
});

test("edits while waiting for readiness are neither sent nor replaced", async () => {
  const composer = fakeComposer(empty);
  const sending = sendDelegate(composer, fileRequest);
  composer.replace({ text: "another task", mentions: [] });
  composer.isSubmittingBlocked = false;
  await assert.rejects(sending, /draft changed/);
  assert.equal(composer.sent.length, 0);
  assert.equal(composer.draft.text, "another task");
});

test("a pending upload that fails before the first poll cannot send without the attachment", async () => {
  for (const draft of [original, empty]) {
    const composer = fakeComposer(draft);
    composer.isSubmittingBlocked = true;
    composer.submittingBlockedReason = "Uploading attachments...";
    const sending = sendDelegate(composer, fileRequest);
    assert.equal(composer.draft, draft);
    // The upload failed. The public SDK now reports ready without an attachment error.
    composer.isSubmittingBlocked = false;
    composer.submittingBlockedReason = null;
    await assert.rejects(sending, /Uploading attachments.*retry/);
    assert.equal(composer.sent.length, 0);
  }
});

test("a long upload cannot hand a later draft or project to the host's submit handler", async () => {
  const composer = fakeComposer(empty);
  let calls = 0;
  composer.submit = async () => { calls++; };
  const sending = sendDelegate(composer, fileRequest);
  composer.submittingBlockedReason = "Uploading attachments...";
  await assert.rejects(sending, /Uploading attachments.*retry/);
  assert.deepEqual(composer.draft, empty);
  composer.scope.projectId = "another";
  composer.replace(original);
  await new Promise((resolve) => setTimeout(resolve, 520));
  composer.isSubmittingBlocked = false;
  assert.equal(calls, 0);
  assert.deepEqual(composer.draft, original);
});

test("a persistent empty block times out without calling submit", async () => {
  const composer = fakeComposer(empty);
  let calls = 0;
  composer.submit = async () => { calls++; };
  await assert.rejects(sendDelegate(composer, fileRequest), /retry/);
  assert.equal(calls, 0);
  assert.deepEqual(composer.draft, empty);
});

test("an intervening submission or attachment change cancels the send", async () => {
  for (const submitting of [true, false]) {
    const composer = fakeComposer(empty);
    const sending = sendDelegate(composer, fileRequest);
    composer.isSubmittingBlocked = false;
    if (submitting) composer.isSubmitting = true;
    else composer.draft = { ...composer.draft, attachments: original.attachments };
    await assert.rejects(sending, submitting ? /already being sent/ : /draft changed/);
    assert.deepEqual(composer.draft, { ...empty, attachments: submitting ? [] : original.attachments });
    assert.equal(composer.sent.length, 0);
  }
});

test("switching kind retains shared limits but excludes hidden options and profiles", () => {
  const run = {
    land: "pr", review: "independent", passes: 17, model: "impl",
    documentModel: "writer", investigateModel: "investigator", reviewModel: "reviewer",
  } as const;
  assert.ok(runFields("investigate", run.review).includes("passes"));
  assert.deepEqual(runArguments(DEFAULT_SETTINGS, run, "investigate").split(" ").sort(),
    ["investigateModel=investigator", "passes=17"]);
  const implementation = runArguments(DEFAULT_SETTINGS, run, "implement");
  assert.match(implementation, /land=pr/);
  assert.match(implementation, /reviewModel=reviewer/);
  assert.doesNotMatch(implementation, /investigateModel|documentModel/);
  assert.deepEqual(runArguments(DEFAULT_SETTINGS, run, "document").split(" ").sort(),
    ["documentModel=writer", "land=pr", "passes=17", "review=independent", "reviewModel=reviewer"]);
  assert.doesNotMatch(runArguments(DEFAULT_SETTINGS, { ...run, review: "supervisor" }, "document"), /reviewModel/);
  assert.doesNotMatch(runArguments(DEFAULT_SETTINGS, { ...run, review: "supervisor" }, "auto"), /reviewModel/);
});

function deferred() {
  let resolve!: (value: string) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<string>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

test("deferred reads cannot replace another target, a later result or an update", async () => {
  const a = latestResult<string>();
  const b = latestResult<string>();
  const slow = deferred();
  const readingA = a.request(() => slow.promise);
  const readingB = b.request(() => slow.promise);
  assert.equal(b.getSnapshot().value, null);
  await b.save(async () => "updated B");
  slow.resolve("old");
  await Promise.all([readingA, readingB]);
  assert.deepEqual(b.getSnapshot(), { value: "updated B", error: null, saveError: null });
  const failure = deferred();
  const failing = b.request(() => failure.promise);
  await b.request(async () => "latest B");
  failure.reject(new Error("obsolete"));
  await failing;
  assert.deepEqual(b.getSnapshot(), { value: "latest B", error: null, saveError: null });
});

test("an initial read error is distinct from an empty result and can be retried", async () => {
  const list = latestResult<string[]>();
  await list.request(async () => { throw new Error("offline"); });
  assert.deepEqual(list.getSnapshot(), { value: null, error: "offline", saveError: null });
  await list.request(async () => []);
  assert.deepEqual(list.getSnapshot(), { value: [], error: null, saveError: null });
});

test("a save waits for the latest read without retrying a superseded refresh", async () => {
  const settings = latestResult<string>();
  const update = deferred(), refresh = deferred(), latest = deferred();
  let refreshes = 0;
  let finished = false;
  const saving = settings.save(() => update.promise, () => {
    refreshes++;
    void settings.request(() => refresh.promise);
  }).then(() => { finished = true; });
  await settings.request(async () => "before save");
  update.resolve("saved");
  await update.promise;
  assert.equal(refreshes, 1);
  const reading = settings.request(() => latest.promise);
  refresh.resolve("obsolete");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(finished, false);
  assert.equal(refreshes, 1);
  latest.reject(new Error("offline"));
  await Promise.all([reading, saving]);
  assert.equal(settings.getSnapshot().error, "offline");
});

test("realtime reads before and after a rejected save cannot hide its error", async () => {
  const settings = latestResult<string>();
  const update = deferred();
  const saving = settings.save(() => update.promise);
  await settings.request(async () => "refreshed");
  update.reject(new Error("not saved"));
  await saving;
  assert.equal(settings.getSnapshot().saveError, "not saved");
  await settings.request(async () => "newer");
  assert.deepEqual(settings.getSnapshot(), { value: "newer", error: null, saveError: "not saved" });
  await settings.save(async () => "saved");
  assert.deepEqual(settings.getSnapshot(), { value: "saved", error: null, saveError: null });
});
