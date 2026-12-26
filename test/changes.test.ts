import assert from "node:assert/strict";
import { test } from "node:test";
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import plugin from "../src/server.ts";
import { reviewSchema } from "../src/changes.ts";

const review = { child: "thr_child", base: "a".repeat(40), head: "b".repeat(40) };
const input = { supervisor: "thr_parent", ...review };
const patch = "diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1 +1 @@\n-old\n+diff --git not a header\n";

async function fixture(gitAvailable = true) {
  const parent = { id: input.supervisor, projectId: "p" };
  const child = { id: review.child, projectId: "p", parentThreadId: input.supervisor, environmentId: "tree" };
  const env = { id: "tree", projectId: "p", managed: true, isWorktree: true, isGitRepo: true,
    hostLifecycle: "active", lifecycle: { phase: "active" }, status: "ready" };
  const diff = { diff: patch, files: "M\ta\n", truncated: false, mergeBaseRef: review.base };
  const heads: string[] = [];
  const calls: unknown[] = [];
  const threadReads: string[] = [];
  const { bb, harness } = createFakePluginHost({ pluginId: "delegate", sdk: {
    threads: { get: async ({ threadId }: { threadId: string }) => {
      threadReads.push(threadId);
      if (threadId === "thr_rejected") throw new Error("Thread unavailable");
      return threadId === input.supervisor ? parent : threadId === review.child ? child : null;
    } },
    environments: { get: async ({ environmentId }: { environmentId: string }) => {
      if (environmentId === "missing") throw new Error("Worktree unavailable");
      return env;
    } },
    plugins: { callRpc: async ({ method, input, pluginId, outputSchema }) => {
      calls.push({ pluginId, method, input });
      if (!gitAvailable) throw new Error("Git offline");
      return outputSchema.parse(method === "diff" ? { outcome: "available", diff } :
        { outcome: "available", workspace: { checkout: { headSha: heads.shift() ?? review.head } } });
    } },
  } });
  await plugin(bb);
  return { parent, child, env, diff, heads, calls, threadReads, read: (args: unknown = input) => harness.behavior.callRpc("changes", args) };
}

test("only a direct child with a ready managed worktree in its own project can reach Git", async () => {
  const { read, parent, child, env, calls, threadReads } = await fixture();
  assert.equal(reviewSchema.safeParse({ ...review, environmentId: "other" }).success, false);
  for (const bad of [{ child: "../tree" }, { head: "HEAD" }, { base: "abcdef" }, { environmentId: "other" }]) {
    await assert.rejects(read({ ...input, ...bad }));
  }
  assert.match(JSON.stringify(await read({ ...input, child: input.supervisor })), /unavailable/);
  assert.deepEqual(threadReads, []);
  for (const id of ["thr_missing", "thr_rejected"]) {
    assert.match(JSON.stringify(await read({ ...input, child: id })), /unavailable/);
    assert.match(JSON.stringify(await read({ ...input, supervisor: id })), /unavailable/);
  }
  for (const change of [{ parentThreadId: "thr_else" }, { projectId: "other" }, { environmentId: null },
    { environmentId: "missing" }, { id: "thr_wrong" }]) {
    const saved = { ...child };
    Object.assign(child, change);
    assert.match(JSON.stringify(await read()), /unavailable/);
    Object.assign(child, saved);
  }
  for (const change of [{ managed: false }, { status: "pending" }, { lifecycle: { phase: "deleted" } },
    { hostLifecycle: "inactive" }, { isWorktree: false }, { isGitRepo: false }, { projectId: "other" }, { id: "other" }]) {
    const saved = { ...env };
    Object.assign(env, change);
    assert.match(JSON.stringify(await read()), /unavailable/);
    Object.assign(env, saved);
  }
  parent.projectId = child.projectId = env.projectId = "";
  assert.match(JSON.stringify(await read()), /unavailable/);
  assert.deepEqual(calls, []);
});

test("a direct child in another project can show its own worktree but not the supervisor's", async () => {
  const { child, env, read, calls } = await fixture();
  child.projectId = "target";
  assert.match(JSON.stringify(await read()), /unavailable/);
  assert.deepEqual(calls, []);
  env.projectId = "target";
  assert.deepEqual(await read(), { files: [{ path: "a", patch }] });
});

test("reads committed changes against the recorded base, separating text and binary files", async () => {
  const { read, calls, diff } = await fixture();
  diff.files += "A\timage.png\n";
  diff.diff += "diff --git a/image.png b/image.png\nBinary files differ\n";
  assert.deepEqual(await read(), { files: [{ path: "a", patch }, { path: "image.png", patch: null }] });
  const status = { pluginId: "bb--git", method: "workspaceStatus", input: { environmentId: "tree" } };
  assert.deepEqual(calls, [status, { pluginId: "bb--git", method: "diff", input: {
    environmentId: "tree", maxDiffBytes: 1_000_000, maxFileListBytes: 100_000, target: { type: "branch_committed", mergeBaseBranch: review.base },
  } }, status]);
});

test("rejects a different HEAD before or after the diff, or a different merge base", async () => {
  const { heads, calls, read, diff } = await fixture();
  heads.push(review.base, review.head, review.base);
  assert.match(JSON.stringify(await read()), /HEAD/);
  assert.equal(calls.length, 1);
  assert.match(JSON.stringify(await read()), /HEAD/);
  diff.mergeBaseRef = review.head;
  assert.match(JSON.stringify(await read()), /original base/);
});

test("distinguishes empty changes from incomplete or oversized previews", async () => {
  const { diff, read } = await fixture();
  diff.diff = diff.files = "";
  assert.deepEqual(await read(), { files: [] });
  const offline = await fixture(false);
  assert.match(JSON.stringify(await offline.read()), /Git plugin/);
  diff.truncated = true;
  assert.match(JSON.stringify(await read()), /truncated/);
  diff.truncated = false;
  diff.diff = "é".repeat(500_001);
  assert.match(JSON.stringify(await read()), /panel limit/);
  diff.diff = patch;
  diff.files = "é".repeat(50_001);
  assert.match(JSON.stringify(await read()), /panel limit/);
  diff.diff = patch.repeat(101);
  diff.files = "M\ta\n".repeat(101);
  assert.match(JSON.stringify(await read()), /100 files/);
});
