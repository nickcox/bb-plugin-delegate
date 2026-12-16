import type { PluginComposerApi, useSdk } from "@get-bb/plugin-sdk/app";

type Composer = Pick<PluginComposerApi, "scope" | "selection">;
type FrontendSdk = ReturnType<typeof useSdk>;
type Sdk = {
  threads: Pick<FrontendSdk["threads"], "get">;
  environments: Pick<FrontendSdk["environments"], "get" | "paths">;
  projects: Pick<FrontendSdk["projects"], "get" | "paths">;
  system: Pick<FrontendSdk["system"], "config">;
  files: Pick<FrontendSdk["files"], "read">;
};
export const SEARCH_LIMIT = 256;
export type Workspace =
  | { environmentId: string; threadId: string; hint?: never }
  | { environmentId: string; projectId: string; hint?: never }
  | { projectId: string; hostId?: string; hint: string }
  | { unavailable: true; hint: string };

// Include prospective worktree and provider choices even when two selections
// have to search the same project checkout.
export function fileScope(composer: Composer) {
  const { scope, selection } = composer;
  return JSON.stringify([scope, scope.kind === "new-thread" ? selection?.environment : null]);
}

export function fileWorkspace({ scope, selection }: Composer, environmentId: string | null): Workspace {
  if (scope.kind === "thread" && environmentId) return { threadId: scope.threadId, environmentId };
  if (scope.kind !== "new-thread" || !scope.projectId) {
    return { unavailable: true, hint: "No workspace is available for this composer." };
  }
  const environment = selection?.environment;
  if (environment?.type === "reuse") {
    if (!environment.environmentId?.trim()) return { unavailable: true, hint: "Choose an existing workspace first." };
    return { environmentId: environment.environmentId, projectId: scope.projectId };
  }
  const startFirst = { unavailable: true, hint: "Start the thread first to search the selected folder." } as const;
  let hostId: string | undefined;
  if (environment?.type === "host") {
    const { workspace } = environment;
    if (workspace.type === "personal" || (workspace.type === "unmanaged" && workspace.path !== null)) {
      return startFirst;
    }
    hostId = environment.hostId;
  } else if (environment?.type === "provider") {
    // bb 0.51 also represents host workspace choices as provider selections.
    const { environmentProviderId, inputs, machine } = environment;
    if (environmentProviderId === "personal-workspace") return startFirst;
    if (environmentProviderId === "project-checkout" && inputs !== null &&
        typeof inputs === "object" && "path" in inputs && inputs.path != null) {
      return startFirst;
    }
    if (machine?.type === "existing") hostId = machine.hostId;
  }
  return {
    projectId: scope.projectId,
    hostId,
    hint: hostId ? "Searching the project checkout on the selected host. A new workspace may differ."
      : "Searching the default project checkout. A new workspace may differ.",
  };
}

export function normalisePath(value: string) {
  const unquoted = value.trim().replace(/^(["'])(.*)\1$/, "$2");
  return unquoted.replace(/^(?:\.\/)+/, "").replace(/\\ /g, " ");
}

export function markdownPath(path: string) {
  return path === path.trim() && /\.(md|markdown)$/i.test(path) &&
    !/[\\:\x00-\x1f]/.test(path) && !path.startsWith("~/") &&
    path.split("/").every(part => part !== "" && part !== "." && part !== "..");
}

// bb ranks subsequence matches before applying the limit. Include the extension
// so that unrelated file types are less likely to fill the entire page.
function searchTerms(query: string) {
  const extensions = [".md", ".markdown"];
  const dot = query.lastIndexOf(".");
  const partial = dot < 0 ? [] : extensions.filter(ext => ext.startsWith(query.slice(dot).toLowerCase()));
  const terms = partial.length ? partial.map(ext => query.slice(0, dot) + ext)
    : extensions.map(ext => query + ext);
  return terms.some(term => term.length > SEARCH_LIMIT) ? [query] : terms;
}

async function checkThread(sdk: Sdk, workspace: Workspace, signal: AbortSignal) {
  signal.throwIfAborted();
  if ("threadId" in workspace && workspace.threadId) {
    const thread = await sdk.threads.get({ threadId: workspace.threadId, signal });
    signal.throwIfAborted();
    if (thread.environmentId !== workspace.environmentId) {
      throw new Error("The thread workspace changed. Reopen Delegate to search it.");
    }
  }
}

export async function markdownFiles(sdk: Sdk, workspace: Workspace, query: string, signal: AbortSignal) {
  if ("unavailable" in workspace) throw new Error(workspace.hint);
  if (query.length > SEARCH_LIMIT) {
    throw new Error(`Search is limited to ${SEARCH_LIMIT} characters. Paste the full path and choose Delegate to check it directly.`);
  }
  if ("environmentId" in workspace && "projectId" in workspace) {
    await readRoot(sdk, workspace, signal);
    signal.throwIfAborted();
  }
  const results = await Promise.all(searchTerms(query).map(text => {
    // bb 0.51 supports folders and folderPath but SDK 0.6.157 omits their types.
    const options = {
      query: text, limit: "100", signal, folders: "main", includeFiles: "true", includeDirectories: "false",
    } as const;
    if ("environmentId" in workspace) return sdk.environments.paths({ environmentId: workspace.environmentId, ...options });
    const { projectId, hostId } = workspace;
    return sdk.projects.paths(hostId ? { projectId, hostId, ...options } : { projectId, ...options });
  }));
  await checkThread(sdk, workspace, signal);
  const paths = new Set<string>();
  for (const result of results) {
    for (const entry of result.paths) {
      if ("folderPath" in entry && entry.folderPath != null) continue;
      if (entry.kind === "file" && markdownPath(entry.path)) paths.add(entry.path);
    }
  }
  return { paths: [...paths], truncated: results.some(result => result.truncated) };
}

// Match the main root used by environments.paths or projects.paths. Without a
// host selector bb uses the primary host, not the first project source.
async function readRoot(sdk: Sdk, workspace: Workspace, signal: AbortSignal) {
  if ("unavailable" in workspace) throw new Error(workspace.hint);
  if ("environmentId" in workspace) {
    signal.throwIfAborted();
    let environment;
    try {
      environment = await sdk.environments.get({ environmentId: workspace.environmentId, signal });
    } catch {
      signal.throwIfAborted();
      throw new Error("The workspace is not available. Start or reopen the thread and try again.");
    }
    signal.throwIfAborted();
    if ("projectId" in workspace &&
        (environment?.id !== workspace.environmentId || environment.projectId !== workspace.projectId)) {
      throw new Error("The selected workspace is not available in this project. Reopen Delegate.");
    }
    if (environment?.status === "ready" && environment.hostId?.trim() && environment.path?.trim()) {
      return { hostId: environment.hostId, rootPath: environment.path };
    }
  } else {
    const project = await sdk.projects.get({ projectId: workspace.projectId, signal });
    const hostId = workspace.hostId ?? (await sdk.system.config({ signal })).primaryHostId;
    const source = project.sources.find(source => source.hostId === hostId);
    if (hostId && source?.path) return { hostId, rootPath: source.path };
  }
  throw new Error("The workspace is not available. Start or reopen the thread and try again.");
}

export async function validateMarkdownFile(sdk: Sdk, workspace: Workspace, path: string, signal: AbortSignal) {
  if (!markdownPath(path)) throw new Error("Enter a workspace-relative .md or .markdown path.");
  // A thread can move while the dialog is open or during a remote read.
  await checkThread(sdk, workspace, signal);
  const { hostId, rootPath } = await readRoot(sdk, workspace, signal);
  signal.throwIfAborted();
  // Search can be cached and excludes ignored files. Only on send, use bb's
  // size-limited read with real-path containment. Never keep or send the body.
  const absolute = `${rootPath.replace(/[\\/]$/, "")}/${path}`;
  try {
    await sdk.files.read({ hostId, rootPath, path: absolute, signal });
  } catch (cause) {
    signal.throwIfAborted();
    // Unlike workspace search, bb's rooted reads reject a symlink as the root.
    if (cause instanceof Error && cause.message.includes("must not be a symlink")) {
      throw new Error("The workspace folder is a symbolic link. Open its target folder in bb and try again.");
    }
    throw new Error("Could not verify this file. Check that it exists inside the workspace, is readable and meets bb’s file size limit.");
  }
  await checkThread(sdk, workspace, signal);
}
