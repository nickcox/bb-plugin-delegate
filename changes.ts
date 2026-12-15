import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";

const threadId = z.string().max(128).regex(/^thr_[a-zA-Z0-9_-]+$/);
const sha = z.string().regex(/^[0-9a-f]{40}$/);
export const reviewSchema = z.strictObject({ child: threadId, base: sha, head: sha });
export const changesInput = reviewSchema.extend({ supervisor: threadId });
export const changesOutput = z.union([
  z.object({ error: z.string() }),
  z.object({ files: z.array(z.object({ path: z.string(), patch: z.string().nullable() })) }),
]);
export type Changes = z.infer<typeof changesOutput>;

const statusSchema = z.object({
  outcome: z.literal("available"),
  workspace: z.object({ checkout: z.object({ headSha: z.string().nullable() }) }),
});
const maxDiffBytes = 1_000_000;
const maxFileListBytes = 100_000;
const diffSchema = z.object({
  outcome: z.literal("available"),
  diff: z.object({ diff: z.string(), files: z.string(), truncated: z.boolean(), mergeBaseRef: z.string().nullable() }),
});

// Git returns a name-status list and one unified diff in the same file order.
// Hunk lines always carry a prefix, even if their text looks like a file header.
function splitDiff({ diff, files, truncated }: z.infer<typeof diffSchema>["diff"]): Changes {
  if (truncated || Buffer.byteLength(diff) > maxDiffBytes || Buffer.byteLength(files) > maxFileListBytes) {
    return { error: "Git truncated the diff or it exceeds the panel limit. Inspect it in the child worktree." };
  }
  if (!diff && !files) return { files: [] };
  const names = files.replace(/\n$/, "").split("\n");
  const patches = diff.split(/(?=^diff --git )/m);
  if (names.length > 100) return { error: "More than 100 files changed. Inspect them in the child worktree." };
  if (!diff.startsWith("diff --git ") || names.length !== patches.length || names.some(name => !name.includes("\t"))) {
    return { error: "Could not match Git patches to files. Inspect the diff in the child worktree." };
  }
  return { files: patches.map((patch, i) => ({
    path: names[i].split("\t").at(-1)!,
    patch: /^@@ /m.test(patch) && patch.length <= 250_000 ? patch : null,
  })) };
}

export async function readChanges(
  sdk: BbPluginApi["sdk"], { supervisor, child, base, head }: z.infer<typeof changesInput>, signal: AbortSignal,
): Promise<Changes> {
  const missing = { error: "The child thread or its managed worktree is unavailable." };
  if (supervisor === child) return missing;
  const [parent, thread] = await Promise.all([supervisor, child].map(threadId =>
    sdk.threads.get({ threadId, signal }).catch(() => null)));
  if (!parent || !thread || parent.id !== supervisor || thread.id !== child || thread.parentThreadId !== supervisor ||
      !parent.projectId || thread.projectId !== parent.projectId || !thread.environmentId) return missing;
  const environmentId = thread.environmentId;
  const env = await sdk.environments.get({ environmentId, signal }).catch(() => null);
  if (!env || env.id !== environmentId || env.projectId !== parent.projectId || env.status !== "ready" ||
      env.lifecycle?.phase !== "active" || env.hostLifecycle !== "active" || !env.managed || !env.isWorktree || !env.isGitRepo) return missing;

  // branch_committed fixes only the base. Never return patches if HEAD moved during the read.
  const matches = async () => {
    const status = await sdk.plugins.callRpc({
      pluginId: "bb--git", method: "workspaceStatus", input: { environmentId }, outputSchema: statusSchema, signal,
    });
    return status.workspace.checkout.headSha === head;
  };
  const moved = { error: "The child HEAD no longer matches the reviewed commit. Review the new HEAD first." };
  try {
    if (!await matches()) return moved;
    const { diff } = await sdk.plugins.callRpc({
      pluginId: "bb--git", method: "diff", outputSchema: diffSchema, signal,
      input: { environmentId, maxDiffBytes, maxFileListBytes, target: { type: "branch_committed", mergeBaseBranch: base } },
    });
    if (!await matches()) return moved;
    if (diff.mergeBaseRef !== base) return { error: "Git could not verify the original base commit." };
    return splitDiff(diff);
  } catch {
    return { error: "Could not read the comparison. Check the Git plugin, child worktree and original base commit." };
  }
}
