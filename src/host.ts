import { experimental_defineHostEntry } from "@get-bb/plugin-sdk/host";
import { lstat, realpath, stat } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { hostContract, type TaskmdResult } from "./taskmd-contract.ts";
import { installedTaskmd, runTaskmd } from "./taskmd.ts";

async function hasConfig(root: string, requireRegular = true) {
  try {
    const config = await lstat(join(root, ".taskmd.yaml"));
    // Explicit taskmd handles an existing local config itself, including symlinks.
    if (requireRegular && !config.isFile()) throw new Error("Invalid taskmd configuration file");
    return true;
  } catch (error) {
    // Only a missing file in a known directory permits fallback.
    if ((error as NodeJS.ErrnoException).code === "ENOENT" && (await stat(root)).isDirectory()) return false;
    throw error;
  }
}

async function directory(path: string) {
  if (!isAbsolute(path)) throw new Error("Invalid workspace path");
  const root = await realpath(path);
  if (!(await stat(root)).isDirectory()) throw new Error("Invalid workspace directory");
  return root;
}

export function createTaskmdHost(list: (root: string, signal: AbortSignal, workspace: string) => Promise<TaskmdResult>) {
  const disposal = new AbortController();
  const active = new Set<Promise<TaskmdResult>>();
  return experimental_defineHostEntry({
    contract: hostContract,
    handlers: {
      async taskmd(input, context): Promise<TaskmdResult> {
        const signal = AbortSignal.any([context.signal, context.lifecycle.signal, disposal.signal]);
        try {
          const workspace = await directory(input.root);
          let root = workspace;
          if ((input.auto || input.checkoutRoot !== undefined) && !await hasConfig(workspace, input.auto)) {
            if (input.checkoutRoot === null) return { error: "worktree" };
            if (input.checkoutRoot !== undefined) {
              const checkout = await directory(input.checkoutRoot);
              if (await hasConfig(checkout)) root = checkout;
            }
            if (input.auto && root === workspace) return { tracker: "bb-tasks" };
          }
          const location = root !== workspace ? { mainCheckout: true } : {};
          if (input.checkOnly) return { tracker: "taskmd", root, ...location, tasks: [], truncated: false };
          const listing = list(root, signal, workspace);
          active.add(listing);
          try {
            const result = await listing;
            return "tasks" in result ? { ...result, ...location } : result;
          } finally { active.delete(listing); }
        } catch {
          return { error: "workspace" };
        }
      },
    },
    async dispose() {
      disposal.abort();
      await Promise.allSettled(active);
    },
  });
}

export default createTaskmdHost(async (root, signal, workspace) => {
  const binary = await installedTaskmd(root, workspace);
  return binary ? runTaskmd(binary, root, signal) : { error: "missing" };
});
