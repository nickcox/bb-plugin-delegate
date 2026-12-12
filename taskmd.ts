import { spawn } from "node:child_process";
import type { z } from "zod";
import { access, constants, open, realpath, stat } from "node:fs/promises";
import { sep } from "node:path";
import { taskLimit, taskmdRow, type TaskmdResult } from "./taskmd-contract.ts";

// Do not search the host PATH. Only accept native binaries at conventional
// installation paths, including Homebrew's versioned Cellar target.
export async function nativeBinary(path: string, root: string, workspace = root) {
  if ([root, workspace].some(dir => dir === sep || path.toLowerCase().startsWith(dir.toLowerCase() + sep))) return false;
  const info = await stat(path);
  if (!info.isFile() || info.nlink !== 1 || (info.mode & 0o002) ||
      (info.uid !== 0 && info.uid !== process.getuid?.())) return false;
  await access(path, constants.X_OK);
  const file = await open(path, "r");
  try {
    const bytes = Buffer.alloc(4);
    await file.read(bytes, 0, 4, 0);
    const magic = bytes.toString("hex");
    return process.platform === "linux" ? magic === "7f454c46"
      : process.platform === "darwin" && ["cffaedfe", "cafebabe", "cafebabf"].includes(magic);
  } finally {
    await file.close();
  }
}

export async function installedTaskmd(root: string, workspace = root) {
  if (process.platform !== "darwin" && process.platform !== "linux") return;
  const locations = ["/usr/local/bin/taskmd", "/usr/bin/taskmd"];
  if (process.platform === "darwin") locations.unshift("/opt/homebrew/bin/taskmd");
  for (const candidate of locations) {
    try {
      const path = await realpath(candidate);
      if (path !== candidate && !(process.platform === "darwin" &&
          /^\/(opt\/homebrew|usr\/local)\/Cellar\/taskmd\/[\w.+-]+\/bin\/taskmd$/.test(path))) continue;
      if (await nativeBinary(path, root, workspace)) return path;
    } catch {
      // Missing or inaccessible installation. Never fall back to PATH.
    }
  }
}

export function parseTasks(bytes: Buffer, root: string): TaskmdResult {
  try {
    const rows: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (!Array.isArray(rows)) return { error: "invalid" };
    const tasks = new Map<string, z.infer<typeof taskmdRow>>();
    let truncated = false;
    for (const row of rows) {
      if (!row || typeof row !== "object" || Array.isArray(row)) return { error: "invalid" };
      if (typeof row.status === "string" && /^(completed|cancelled|canceled)$/i.test(row.status.trim())) continue;
      const task: z.infer<typeof taskmdRow> = { id: taskmdRow.shape.id.parse(row.id) };
      if (tasks.has(task.id)) continue;
      for (const key of ["title", "status", "priority"] as const) {
        const label = taskmdRow.shape[key].safeParse(row[key]);
        if (label.success && label.data !== undefined) task[key] = label.data;
      }
      if (tasks.size === taskLimit) truncated = true;
      else tasks.set(task.id, task);
    }
    return { tracker: "taskmd", root, tasks: [...tasks.values()], truncated };
  } catch {
    return { error: "invalid" };
  }
}

export function runTaskmd(binary: string, root: string, signal: AbortSignal, timeout = 10_000): Promise<TaskmdResult> {
  if (signal.aborted) return Promise.resolve({ error: "cancelled" });
  return new Promise(resolve => {
    const child = spawn(binary, ["list", "--format", "json", "--no-color"], {
      cwd: root, shell: false, detached: true, stdio: ["ignore", "pipe", "pipe"],
      // Keep system Git for unified worktree reads, but no inherited hooks,
      // interpreters, credentials, taskmd overrides or repository PATH entries.
      env: {
        PATH: "/usr/bin:/bin", GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_CONFIG_COUNT: "2", GIT_CONFIG_KEY_0: "core.fsmonitor", GIT_CONFIG_VALUE_0: "false",
        GIT_CONFIG_KEY_1: "core.hooksPath", GIT_CONFIG_VALUE_1: "/dev/null", GIT_TERMINAL_PROMPT: "0",
      },
    });
    const stdout: Buffer[] = [];
    let size = 0;
    let failure: "cancelled" | "overflow" | "timeout" | "failed" | undefined;
    function stop(reason: NonNullable<typeof failure>) {
      if (failure) return;
      failure = reason;
      // POSIX detached children lead a new process group, including Git.
      if (child.pid) {
        try { process.kill(-child.pid, "SIGKILL"); } catch { child.kill("SIGKILL"); }
      }
    }
    const cancel = () => stop("cancelled");
    signal.addEventListener("abort", cancel, { once: true });
    const timer = setTimeout(() => stop("timeout"), timeout);
    for (const stream of [child.stdout, child.stderr]) {
      stream.on("error", () => stop("failed"));
      stream.on("data", (chunk: Buffer) => {
        if (failure) return;
        size += chunk.length;
        if (size > 4 * 1024 * 1024) stop("overflow");
        else if (stream === child.stdout) stdout.push(chunk);
      });
    }
    child.on("error", () => stop("failed"));
    child.once("close", code => {
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      if (failure || code !== 0) resolve({ error: failure ?? "failed" });
      else resolve(parseTasks(Buffer.concat(stdout), root));
    });
  });
}
