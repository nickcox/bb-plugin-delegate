import assert from "node:assert/strict";
import { test } from "node:test";
import { createFakePluginHost } from "@get-bb/plugin-sdk/testing";
import plugin from "../server.ts";
import { reviewSchema } from "../changes.ts";

const review = { child: "thr_child", base: "a".repeat(40), head: "b".repeat(40) };
const input = { supervisor: "thr_parent", ...review };
const patch = "diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1 +1 @@\n-old\n+diff --git not a header\n";

async function fixture(gitAvailable = true) {
  const child = { id: review.child, projectId: "p", parentThreadId: input.supervisor, environmentId: "tree" };
  const env = { id: "tree", projectId: "p", managed: true, isWorktree: true, isGitRepo: true,
    hostLifecycle: "active", lifecycle: { phase: "active" }, status: "ready" };
  const diff = { diff: patch, files: "M\ta\n", truncated: false, mergeBaseRef: review.base };
  const heads: string[] = [];
  const calls: unknown[] = [];
  const { bb, harness } = createFakePluginHost({ pluginId: "delegate", sdk: {
    threads: { get: async ({ threadId }: { threadId: string }) => threadId === child.id ? child : { id: threadId, projectId: "p" } },
    environments: { get: async () => env },
    plugins: { callRpc: async ({ method, input, pluginId, outputSchema }) => {
      calls.push({ pluginId, method, input });
      if (!gitAvailable) throw new Error("Git offline");
      return outputSchema.parse(method === "diff" ? { outcome: "available", diff } :
        { outcome: "available", workspace: { checkout: { headSha: heads.shift() ?? review.head } } });
    } },
  } });
  await plugin(bb);
  return { child, env, diff, heads, calls, read: (args: unknown = input) => harness.behavior.callRpc("changes", args) };
}

test("only a direct child in the same project and a ready managed worktree can reach Git", async () => {
  const { read, child, env, calls } = await fixture();
  assert.equal(reviewSchema.safeParse({ ...review, environmentId: "other" }).success, false);
  for (const bad of [{ child: "../tree" }, { head: "HEAD" }, { base: "abcdef" }, { environmentId: "other" }]) {
    await assert.rejects(read({ ...input, ...bad }));
  }
  for (const change of [{ parentThreadId: "thr_else" }, { projectId: "other" }, { environmentId: null }]) {
    const saved = { ...child };
    Object.assign(child, change);
    assert.match(JSON.stringify(await read()), /unavailable/);
    Object.assign(child, saved);
  }
  env.managed = false;
  assert.match(JSON.stringify(await read()), /unavailable/);
  assert.deepEqual(calls, []);
});

test("reads committed changes against the recorded base, separating text and binary files", async () => {
  const { read, calls, diff } = await fixture();
  diff.files += "A\timage.png\n";
  diff.diff += "diff --git a/image.png b/image.png\nBinary files differ\n";
  assert.deepEqual(await read(), { files: [{ path: "a", patch }, { path: "image.png", patch: null }] });
  const status = { pluginId: "bb--git", method: "workspaceStatus", input: { environmentId: "tree" } };
  assert.deepEqual(calls, [status, { pluginId: "bb--git", method: "diff", input: {
    environmentId: "tree", target: { type: "branch_committed", mergeBaseBranch: review.base },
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
  diff.diff = patch.repeat(101);
  diff.files = "M\ta\n".repeat(101);
  assert.match(JSON.stringify(await read()), /100 files/);
});
