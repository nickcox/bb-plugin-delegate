import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { experimental_trackChildProcesses } from "@get-bb/plugin-sdk/testing";
import { experimental_createHostEntryHarness } from "@get-bb/plugin-sdk/testing/host";
import { once } from "node:events";
import { createServer, type Socket } from "node:net";
import host, { createTaskmdHost } from "../src/host.ts";
import { installedTaskmd, nativeBinary, parseTasks, runTaskmd } from "../src/taskmd.ts";

async function scratch(t: test.TestContext) {
  const root = await mkdtemp(join(import.meta.dirname, ".taskmd-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return realpath(root);
}

const harness = experimental_createHostEntryHarness(host);
test.after(() => harness.experimental_dispose());

const parse = (value: unknown) => parseTasks(Buffer.from(JSON.stringify(value)), "/fixture");
test("only bounded open task metadata leaves the machine", () => {
  const task = { id: "001", title: "Title", priority: "high", status: "in-review" };
  assert.deepEqual(parse([{ ...task, content: "private", file_path: "private" }, task, { id: "D-1" },
    { id: "2", status: "completed" }, { id: "3", status: "cancelled" }]), {
    tracker: "taskmd", root: "/fixture", tasks: [task, { id: "D-1" }], truncated: false,
  });
  for (const count of [2000, 2001]) {
    const result = parse(Array.from({ length: count }, (_, i) => ({ id: String(i) })));
    assert.ok("tasks" in result);
    assert.equal(result.tasks.length, 2000);
    assert.equal(result.truncated, count > 2000);
  }
});

test("skip closed tasks, preserve Unicode and omit only unusable optional labels", () => {
  const emoji = { id: "001", title: "Équipe 👩‍💻 🏳️‍🌈 東京", status: "pending" };
  const result = parse([
    { id: "002", status: "completed", title: "Pair with 👩‍💻 team" },
    { id: "next", status: " Cancelled ", title: "x".repeat(513), priority: {} },
    emoji,
    { id: "003", title: "x".repeat(513), priority: "high", status: null },
    { id: "004", title: "private\n", status: "private\u202e", priority: {} },
    { id: "005", title: "private\u2066", status: "x".repeat(65), priority: "x".repeat(65) },
    { id: "006", title: "private\u0000", status: "blocked", priority: "private\u2028" },
  ]);
  assert.deepEqual(result, { tracker: "taskmd", root: "/fixture", truncated: false, tasks: [
    emoji, { id: "003", priority: "high" }, { id: "004" }, { id: "005" }, { id: "006", status: "blocked" },
  ] });
});

test("reject malformed JSON, reserved selectors and unsafe open IDs without echoing values", () => {
  for (const id of [null, 1, "", "-arg", "x/y", "a\nb", "next", "NEXT:goal", "Conversation", "a".repeat(129)]) {
    assert.deepEqual(parse([{ id }]), { error: "invalid" });
  }
  for (const value of [null, {}, [null], [[]], ["001"], [{ id: "1" }, {}], [{ id: "1" }, { id: "next" }]]) {
    assert.deepEqual(parse(value), { error: "invalid" });
  }
  assert.deepEqual(parseTasks(Buffer.from("private"), "/"), { error: "invalid" });
});

test("host checks only the workspace root and distinguishes absent, unusable and present configs", async t => {
  const root = await scratch(t);
  const check = (path = root, auto = true) => harness.experimental_call("taskmd", { root: path, auto, checkOnly: true });
  await mkdir(join(root, "nested"));
  await writeFile(join(root, "nested/.taskmd.yaml"), "");
  assert.deepEqual(await check(), { tracker: "bb-tasks" });
  assert.deepEqual(await check(join(root, "missing")), { error: "workspace" });
  assert.deepEqual(await check("relative"), { error: "workspace" });
  const expected = { tracker: "taskmd", root, tasks: [], truncated: false };
  assert.deepEqual(await check(root, false), expected);
  await writeFile(join(root, ".taskmd.yaml"), "");
  assert.deepEqual(await check(), expected);
  await mkdir(join(root, "bad/.taskmd.yaml"), { recursive: true });
  assert.deepEqual(await check(join(root, "bad")), { error: "workspace" });
});

test("a locally excluded config selects the original checkout only until the worktree has its own", async t => {
  const root = await scratch(t);
  const checkoutRoot = await scratch(t);
  const listed: string[][] = [];
  const worker = experimental_createHostEntryHarness(createTaskmdHost(async (cwd, _signal, workspace) => {
    listed.push([cwd, workspace]);
    return parseTasks(Buffer.from('[{"id":"001"}]'), cwd);
  }));
  t.after(() => worker.experimental_dispose());
  const check = (auto = true, checkOnly = true) => worker.experimental_call("taskmd", { root, checkoutRoot, auto, checkOnly });
  const local = { tracker: "taskmd", root, tasks: [], truncated: false };
  assert.deepEqual(await check(), { tracker: "bb-tasks" });
  assert.deepEqual(await check(false), local);
  const unknown = (auto: boolean, checkOnly: boolean) => worker.experimental_call("taskmd", {
    root, checkoutRoot: null, auto, checkOnly,
  });
  for (const auto of [true, false]) {
    assert.deepEqual(await unknown(auto, false), { error: "worktree" });
    assert.deepEqual(await unknown(auto, true), { error: "worktree" });
  }
  assert.deepEqual(listed, []);
  const config = join(checkoutRoot, ".taskmd.yaml");
  await mkdir(config);
  for (const auto of [true, false]) {
    assert.deepEqual(await check(auto, false), { error: "workspace" });
    assert.deepEqual(await worker.experimental_call("taskmd", {
      root, checkoutRoot: join(checkoutRoot, "missing"), auto, checkOnly: false,
    }), { error: "workspace" });
  }
  await rm(config, { recursive: true });
  await symlink(join(checkoutRoot, "missing"), config);
  for (const auto of [true, false]) assert.deepEqual(await check(auto, false), { error: "workspace" });
  assert.deepEqual(listed, []);
  await rm(config);
  await writeFile(config, "");
  const fallback = { ...local, root: checkoutRoot, mainCheckout: true };
  for (const auto of [true, false]) {
    assert.deepEqual(await check(auto, false), { ...fallback, tasks: [{ id: "001" }] });
    assert.deepEqual(await check(auto), fallback);
  }
  assert.deepEqual(listed, [[checkoutRoot, root], [checkoutRoot, root]]);
  const here = join(root, ".taskmd.yaml");
  await symlink(config, here);
  assert.deepEqual(await check(), { error: "workspace" });
  assert.deepEqual(await check(false), local);
  assert.deepEqual(await check(false, false), { ...local, tasks: [{ id: "001" }] });
  assert.deepEqual(listed.at(-1), [root, root]);
  await rm(here);
  await writeFile(here, "");
  for (const auto of [true, false]) assert.deepEqual(await unknown(auto, true), local);
  assert.deepEqual(await check(), local);
  await rm(config);
  await mkdir(config);
  assert.deepEqual(await check(false), local);
});

const posix = process.platform === "darwin" || process.platform === "linux";
test("lookup ignores PATH including repository binaries and symlinks, and rejects wrappers", { skip: !posix }, async t => {
  const root = await scratch(t);
  const path = process.env.PATH;
  t.after(() => { process.env.PATH = path; });
  process.env.PATH = `.:${root}`;
  const wrapper = join(root, "wrapper");
  await writeFile(wrapper, "#!/bin/sh\nexit 1", { mode: 0o755 });
  await symlink(process.execPath, join(root, "taskmd"));
  assert.equal(await nativeBinary(wrapper, "/other"), false);
  assert.equal(await nativeBinary(join(root, "taskmd"), root), false);
  assert.notEqual(await installedTaskmd(root), process.execPath);
  assert.equal(await installedTaskmd("/"), undefined);
  assert.equal(await installedTaskmd(root, "/"), undefined);
});

test("fixed invocation, failure, timeout, cancellation and combined output limit", { skip: !posix, timeout: 15000 }, async t => {
  const root = await scratch(t);
  const children = experimental_trackChildProcesses();
  t.after(() => { children.killRunning(); children.dispose(); });
  const controller = new AbortController();
  // Node treats the fixed first argument (list) as a script in the synthetic cwd.
  async function run(script: string, timeout = 2000) {
    await writeFile(join(root, "list"), script);
    return runTaskmd(process.execPath, root, controller.signal, timeout);
  }
  assert.deepEqual(await run(`
    if (process.env.HOME || process.env.PATH !== '/usr/bin:/bin' ||
        process.argv.slice(2).join(' ') !== '--format json --no-color') process.exit(1);
    console.log('[]');
  `), { tracker: "taskmd", root, tasks: [], truncated: false });
  assert.deepEqual(await run(`console.error('private'); process.exit(1)`), { error: "failed" });
  assert.deepEqual(await runTaskmd(join(root, "missing"), root, controller.signal), { error: "failed" });
  assert.deepEqual(await run(`process.stdout.write('x'.repeat(3000000)); process.stderr.write('y'.repeat(2000000));
    setInterval(() => {}, 1000)`), { error: "overflow" });
  assert.deepEqual(await run(`setInterval(() => {}, 1000)`, 300), { error: "timeout" });
  const pending = runTaskmd(process.execPath, root, controller.signal);
  controller.abort();
  assert.deepEqual(await pending, { error: "cancelled" });
  assert.deepEqual(children.running(), []);
});

for (const action of ["cancel", "dispose"]) {
  test(`${action} stops an active listing and its descendant`, { skip: !posix, timeout: 15000 }, async t => {
    const root = await scratch(t);
    // The descendant owns the only client socket. It doesn't inherit the listing's
    // pipes, so a parent exit alone cannot satisfy the socket-close assertion.
    const server = createServer();
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => { server.close(); });
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const child = `require('node:net').connect(${address.port}, '127.0.0.1');`;
    await writeFile(join(root, "list"), `import { spawn } from 'node:child_process';
      spawn(process.execPath, ['-e', ${JSON.stringify(child)}], { stdio: 'ignore' });`);
    const entry = createTaskmdHost((cwd, signal) => runTaskmd(process.execPath, cwd, signal));
    const worker = experimental_createHostEntryHarness(entry);
    const controller = new AbortController();
    t.after(() => controller.abort());
    const connected = once(server, "connection", { signal: AbortSignal.timeout(5000) });
    const pending = worker.experimental_call("taskmd", { root, auto: false, checkOnly: false }, { signal: controller.signal });
    const [socket] = await connected as [Socket];
    t.after(() => { socket.destroy(); });
    const closed = once(socket, "close", { signal: AbortSignal.timeout(3000) });
    if (action === "dispose") await worker.experimental_dispose();
    else controller.abort();
    await closed;
    assert.deepEqual(await pending, { error: "cancelled" });
    if (action === "cancel") await worker.experimental_dispose();
  });
}

test("installed taskmd lists only synthetic Git fixture tasks", { skip: !posix }, async t => {
  const root = await scratch(t);
  if (!await installedTaskmd(root)) return t.skip("No supported taskmd installation");
  execFileSync("/usr/bin/git", ["init", "-q"], { cwd: root, env: { HOME: root, PATH: "/usr/bin:/bin", GIT_CONFIG_NOSYSTEM: "1" } });
  await mkdir(join(root, "tasks"));
  await writeFile(join(root, ".taskmd.yaml"), "dir: tasks\n");
  const list = () => harness.experimental_call("taskmd", { root, auto: true, checkOnly: false });
  assert.deepEqual(await list(), { tracker: "taskmd", root, tasks: [], truncated: false });
  await writeFile(join(root, "tasks/001.md"), '---\nid: "001"\ntitle: Synthetic\nstatus: pending\npriority: high\n---\nPrivate body');
  assert.deepEqual(await list(), { tracker: "taskmd", root, truncated: false,
    tasks: [{ id: "001", title: "Synthetic", status: "pending", priority: "high" }] });
});
