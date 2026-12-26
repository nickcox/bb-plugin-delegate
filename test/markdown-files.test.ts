import assert from "node:assert/strict";
import test from "node:test";
import { createFakeSdk, makeThreadResponse } from "@get-bb/plugin-sdk/testing";
import { fileWorkspace, markdownFiles, markdownPath, normalisePath, validateMarkdownFile } from "../src/markdown-files.ts";

const signal = new AbortController().signal;
const thread = {
  scope: { kind: "thread", threadId: "t", projectId: "p", environmentId: "remote" },
  selection: null,
} as const;
const scope = { kind: "new-thread", projectId: "p" } as const;
const workspace = fileWorkspace(thread, "remote");
const project = fileWorkspace({ scope, selection: null }, null);
const reuse = fileWorkspace({ scope, selection: { environment: { type: "reuse", environmentId: "tree" } } }, null);
const ready = { id: "tree", projectId: "p", hostId: "machine", path: "/tree", status: "ready", isWorktree: true };
const plan = "docs/Release plan.MD";
const file = (path: string, folderPath: string | null = null) => ({
  path, folderPath, name: path.split("/").at(-1)!, kind: "file" as const, positions: [], score: 0,
});
const page = { paths: [file(plan)], truncated: false };
const options = { limit: "100", includeFiles: "true", includeDirectories: "false", folders: "main", signal };

function fake() {
  const { sdk, harness } = createFakeSdk({ pluginId: "delegate", overrides: {
    threads: { get: async () => makeThreadResponse({ environmentId: "remote" }) },
    environments: { paths: async () => page },
    projects: { paths: async () => page },
  } });
  harness.stub("environments.get", ({ environmentId }: { environmentId: string }) => ({ ...ready, id: environmentId }));
  harness.stub("projects.get", () => ({ sources: [
    { hostId: "machine", path: "/checkout", isDefault: true },
    { hostId: "primary", path: "/main" },
  ] }));
  harness.stub("system.config", () => ({ primaryHostId: "primary" }));
  harness.stub("files.read", () => ({ content: "never sent" }));
  return { sdk, harness };
}

test("thread searches stay in the main environment folder and never fall back", async () => {
  const { sdk, harness } = fake();
  await markdownFiles(sdk, workspace, "", signal);
  assert.deepEqual(harness.callsTo("environments.paths"), [".md", ".markdown"].map(query => [
    { ...options, query, environmentId: "remote" },
  ]));
  harness.stub("environments.paths", () => { throw new Error("offline"); });
  await assert.rejects(markdownFiles(sdk, workspace, "docs", signal), /offline/);
  await assert.rejects(markdownFiles(sdk, fileWorkspace(thread, null), "docs", signal), /No workspace/);
  assert.equal(harness.callsTo("projects.paths").length, 0);
  assert.equal(harness.callsTo("files.read").length, 0);
});

test("extra-folder paths are excluded even when they duplicate main paths", async () => {
  const { sdk, harness } = fake();
  const paths = [file(plan, "/extra"), file("only.md", "/extra"), file(plan), file("../other.md"),
    file("docs/plan.txt"), { ...file("folder.md"), kind: "directory" }];
  for (const target of [workspace, project]) {
    harness.stub("environmentId" in target ? "environments.paths" : "projects.paths", () => ({ paths, truncated: true }));
    assert.deepEqual(await markdownFiles(sdk, target, "", signal), { paths: [plan], truncated: true });
  }
  assert.deepEqual(harness.callsTo("projects.paths")[0], [{ ...options, query: ".md", projectId: "p" }]);
  harness.stub("files.read", () => { throw new Error("not in main"); });
  await assert.rejects(validateMarkdownFile(sdk, project, "only.md", signal), /Could not verify/);
  assert.deepEqual(harness.callsTo("files.read"), [[{ hostId: "primary", rootPath: "/main", path: "/main/only.md", signal }]]);
});

test("new threads search and verify the selected environment, host or primary checkout", async () => {
  const { sdk, harness } = fake();
  await markdownFiles(sdk, reuse, "plan.md", signal);
  await validateMarkdownFile(sdk, reuse, plan, signal);
  assert.deepEqual(harness.callsTo("environments.paths"), [[{ ...options, query: "plan.md", environmentId: "tree" }]]);
  assert.deepEqual(harness.callsTo("environments.get"), Array(2).fill([{ environmentId: "tree", signal }]));
  const host = fileWorkspace({ scope, selection: { environment: {
    type: "host", hostId: "machine", workspace: { type: "managed-worktree", baseBranch: { kind: "default" } },
  } } }, null);
  const provider = fileWorkspace({ scope, selection: { environment: {
    type: "provider", machine: { type: "existing", hostId: "machine" }, inputs: null, environmentProviderId: "worktree",
  } } }, null);
  for (const target of [host, provider, project]) {
    await markdownFiles(sdk, target, "plan.md", signal);
    await validateMarkdownFile(sdk, target, plan, signal);
  }
  const lookup = { ...options, query: "plan.md", projectId: "p" };
  const selected = { ...lookup, hostId: "machine" };
  assert.deepEqual(harness.callsTo("projects.paths"), [[selected], [selected], [lookup]]);
  assert.deepEqual(harness.callsTo("files.read"), ["/tree", "/checkout", "/checkout", "/main"].map(rootPath => [
    { hostId: rootPath === "/main" ? "primary" : "machine", rootPath, path: `${rootPath}/${plan}`, signal },
  ]));
  assert.equal(harness.callsTo("threads.get").length, 0);
});

test("reuse verifies the selected project and ready workspace before searching or reading a pasted path", async () => {
  for (const change of [{ projectId: "other" }, { projectId: undefined }, { id: "other" }, { status: "creating" },
    { hostId: null }, { path: null }, null, undefined]) {
    const { sdk, harness } = fake();
    harness.stub("environments.get", async () => {
      if (change === undefined) throw Error("offline");
      return change && { ...ready, ...change };
    });
    await assert.rejects(markdownFiles(sdk, reuse, "", signal), /not available/);
    await assert.rejects(validateMarkdownFile(sdk, reuse, "ignored.md", signal), /not available/);
    assert.equal(harness.callsTo("environments.paths").length, 0);
    assert.equal(harness.callsTo("projects.paths").length, 0);
    assert.equal(harness.callsTo("files.read").length, 0);
  }
});

test("reuse rejects a missing ID and rechecks project ownership after a successful search", async () => {
  const { sdk, harness } = fake();
  const missing = fileWorkspace({ scope, selection: { environment: { type: "reuse", environmentId: "" } } }, null);
  await assert.rejects(markdownFiles(sdk, missing, "", signal), /Choose an existing workspace/);
  await assert.rejects(validateMarkdownFile(sdk, missing, plan, signal), /Choose an existing workspace/);
  assert.equal(harness.calls.length, 0);
  await markdownFiles(sdk, reuse, "plan.md", signal);
  harness.stub("environments.get", () => ({ ...ready, projectId: "other" }));
  await assert.rejects(validateMarkdownFile(sdk, reuse, plan, signal), /not available/);
  assert.equal(harness.callsTo("files.read").length, 0);
});

test("cancelled reuse lookups never start workspace searches or reads", async () => {
  const { sdk, harness } = fake();
  for (const operation of [markdownFiles, validateMarkdownFile]) {
    const controller = new AbortController();
    harness.stub("environments.get", () => { controller.abort(); return ready; });
    await assert.rejects(operation(sdk, reuse, plan, controller.signal), { name: "AbortError" });
  }
  assert.equal(harness.callsTo("environments.paths").length, 0);
  assert.equal(harness.callsTo("files.read").length, 0);
});

test("a prospective custom or personal folder cannot use the project checkout", async () => {
  const { sdk, harness } = fake();
  const machine = { type: "existing", hostId: "machine" } as const;
  for (const environment of [
    { type: "host", hostId: machine.hostId, workspace: { type: "unmanaged", path: "/custom" } },
    { type: "host", hostId: machine.hostId, workspace: { type: "personal" } },
    { type: "provider", environmentProviderId: "project-checkout", machine, inputs: { path: "/custom" } },
    { type: "provider", environmentProviderId: "personal-workspace", machine, inputs: null },
  ] as const) {
    const target = fileWorkspace({ scope, selection: { environment } }, null);
    assert.ok("unavailable" in target);
    await assert.rejects(markdownFiles(sdk, target, "", signal), /Start the thread first/);
    await assert.rejects(validateMarkdownFile(sdk, target, plan, signal), /Start the thread first/);
  }
  assert.equal(harness.calls.length, 0);
});

test("project-checkout without a custom path still uses the selected machine", async () => {
  const cases = [null, {}, { path: null }, { branch: { kind: "existing", name: "main" } }] as const;
  for (const inputs of cases) {
    const { sdk, harness } = fake();
    const target = fileWorkspace({ scope, selection: { environment: {
      type: "provider", environmentProviderId: "project-checkout", inputs,
      machine: { type: "existing", hostId: "machine" },
    } } }, null);
    await markdownFiles(sdk, target, "plan.md", signal);
    await validateMarkdownFile(sdk, target, plan, signal);
    assert.deepEqual(harness.callsTo("projects.paths"), [[{ ...options, query: "plan.md", projectId: "p", hostId: "machine" }]]);
    assert.deepEqual(harness.callsTo("files.read"), [[{ hostId: "machine", rootPath: "/checkout", path: `/checkout/${plan}`, signal }]]);
  }
});

test("search narrows by extension before ranking, preserves fuzzy matches and handles long paths", async () => {
  for (const [query, terms] of [
    ["relplan", ["relplan.md", "relplan.markdown"]], ["src/", ["src/.md", "src/.markdown"]],
    ["plan.m", ["plan.md", "plan.markdown"]], ["plan.mar", ["plan.markdown"]], ["plan.MD", ["plan.md"]],
    ["a".repeat(256), ["a".repeat(256)]],
  ] as const) {
    const { sdk, harness } = fake();
    assert.deepEqual((await markdownFiles(sdk, workspace, query, signal)).paths, [plan]);
    assert.deepEqual(harness.callsTo("environments.paths"), terms.map(query => [{ ...options, query, environmentId: "remote" }]));
  }
  const { sdk, harness } = fake();
  const long = "dir/".repeat(70) + plan;
  await assert.rejects(markdownFiles(sdk, project, long, signal), /256/);
  assert.equal(harness.calls.length, 0);
  await validateMarkdownFile(sdk, project, long, signal);
});

test("normalise pasted references without permitting traversal or absolute paths", async () => {
  const { sdk, harness } = fake();
  for (const input of [plan, `./${plan}`, `"./${plan}"`, `'${plan}'`, "docs/Release\\ plan.MD"]) {
    assert.equal(normalisePath(input), plan);
  }
  for (const input of ["", "file.txt", "plan.md.exe", "/tmp/p.md", "~/p.md", "C:/p.md", "\\\\server\\p.md",
    "docs/../p.md", "..\\p.md", "docs//p.md", "one\ntwo.md", "bad\0.md", "'./../p.md'", ".//tmp/p.md"]) {
    const path = normalisePath(input);
    assert.equal(markdownPath(path), false, input);
    await assert.rejects(validateMarkdownFile(sdk, workspace, path, signal), /workspace-relative/);
  }
  assert.equal(harness.calls.length, 0);
});

test("exact rooted reads admit ignored files and reject stale suggestions and escaping symlinks", async () => {
  const { sdk, harness } = fake();
  await validateMarkdownFile(sdk, workspace, "ignored.md", signal);
  assert.equal(harness.callsTo("environments.paths").length, 0);
  await markdownFiles(sdk, workspace, "plan", signal);
  for (const reason of ["deleted", "escapes read root", "directory", "too large"]) {
    harness.stub("files.read", () => { throw new Error(reason); });
    await assert.rejects(validateMarkdownFile(sdk, workspace, plan, signal), /Could not verify/);
  }
  assert.deepEqual(harness.callsTo("files.read")[1], [{ hostId: "machine", rootPath: "/tree", path: `/tree/${plan}`, signal }]);
  harness.stub("environments.get", () => ({ status: "destroyed", path: null }));
  await assert.rejects(validateMarkdownFile(sdk, workspace, plan, signal), /not available/);
  assert.equal(harness.callsTo("projects.get").length, 0);
});

test("a symlinked workspace root can list files but never triggers an unrooted retry", async () => {
  const { sdk, harness } = fake();
  assert.deepEqual((await markdownFiles(sdk, workspace, "plan.md", signal)).paths, [plan]);
  harness.stub("files.read", () => { throw new Error('Root path "/tree" must not be a symlink'); });
  await assert.rejects(validateMarkdownFile(sdk, workspace, plan, signal), /Open its target folder/);
  assert.deepEqual(harness.callsTo("files.read"), [[{ hostId: "machine", rootPath: "/tree", path: `/tree/${plan}`, signal }]]);
  assert.equal(harness.callsTo("projects.fileContent").length, 0);
});

test("late results cannot validate a cancelled request or a moved thread", async () => {
  const { sdk, harness } = fake();
  const controller = new AbortController();
  let resolve!: () => void;
  const pending = new Promise<void>(done => { resolve = done; });
  harness.stub("files.read", () => pending);
  const first = validateMarkdownFile(sdk, workspace, plan, controller.signal);
  await new Promise(done => setImmediate(done));
  assert.equal(harness.callsTo("files.read").length, 1);
  controller.abort();
  resolve();
  await assert.rejects(first, { name: "AbortError" });
  harness.stub("files.read", () => {
    harness.stub("threads.get", () => makeThreadResponse({ environmentId: "another" }));
    return { content: "from the old workspace" };
  });
  await assert.rejects(validateMarkdownFile(sdk, workspace, plan, signal), /workspace changed/);
  await assert.rejects(validateMarkdownFile(sdk, workspace, plan, signal), /workspace changed/);
  assert.equal(harness.callsTo("files.read").length, 2);
  await assert.rejects(markdownFiles(sdk, workspace, "plan", signal), /workspace changed/);
});
