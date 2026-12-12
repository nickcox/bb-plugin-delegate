// Optional mock dialog check. See REGRESSION.md for the isolated test dependencies.
const assert = require("node:assert/strict");
const test = require("node:test");
const bundle = require("node:path").resolve("node_modules/.picker-test/bundle.cjs");
const tool = require("node:module").createRequire(bundle);

async function loadDialog() {
  await tool("esbuild").build({
    stdin: {
      contents: 'export * from "./run-dialog.tsx"; export { DEFAULT_SETTINGS } from "./settings.ts";',
      resolveDir: process.cwd(),
    },
    bundle: true, platform: "node", format: "cjs", jsx: "automatic",
    external: ["react", "react-dom"], outfile: bundle,
    plugins: [{ name: "fake-bb", setup(build) {
      build.onResolve({ filter: /^@get-bb\/plugin-sdk\/app$/ }, () => ({ path: "sdk", namespace: "fake" }));
      build.onLoad({ filter: /.*/, namespace: "fake" }, () => ({ contents: `
        export const useComposer = () => global.composer, useComposers = () => [global.composer],
          useSdk = () => global.sdk, useRpc = () => global.rpc, useRealtime = () => {},
          experimental_Icon = () => null, experimental_ProviderModelPicker = () => null;
      ` }));
    } }],
  });
  return require(bundle);
}

test("Markdown and task pickers in the run dialog", async t => {
  const { JSDOM } = tool("jsdom");
  const { window } = new JSDOM('<div id="app"></div>', { url: "https://example.local", pretendToBeVisual: true });
  for (const key of ["window", "document", "HTMLElement", "Element", "HTMLInputElement", "MutationObserver",
    "getComputedStyle", "NodeFilter", "Node", "Event", "CustomEvent", "KeyboardEvent", "MouseEvent",
    "DocumentFragment", "requestAnimationFrame", "cancelAnimationFrame", "ShadowRoot"]) global[key] = window[key];
  window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
  window.HTMLElement.prototype.scrollIntoView = () => {};
  global.ResizeObserver = class { observe() {} disconnect() {} };
  const { screen, waitFor } = tool("@testing-library/dom");
  const user = tool("@testing-library/user-event").default.setup();
  const { RunDialogOverlay, openRunDialog, DEFAULT_SETTINGS } = await loadDialog();
  const sent = [];
  global.composer = {
    scope: { kind: "thread", threadId: "t" }, key: "c", selection: null, text: "draft", isEmpty: false,
    draft: { text: "draft", mentions: [], attachments: [] },
    replace(next) { this.draft = { ...this.draft, ...next }; },
    async submit() { sent.push(this.draft.text); },
  };
  global.rpc = { call: async () => ({
    environmentId: "e", threadId: "t", values: DEFAULT_SETTINGS,
    profiles: { implement: { issue: null }, investigate: { issue: null }, review: { issue: null } },
  }) };
  const plan = "docs/One plan.md";
  const slowSearch = Promise.withResolvers();
  const slowRead = Promise.withResolvers();
  let searching, reading, offline = false;
  global.sdk = {
    threads: { get: async () => ({ environmentId: "e" }) },
    environments: {
      get: async () => ({ hostId: "remote", path: "/tree", status: "ready" }),
      paths: async ({ query, signal }) => {
        if (offline) throw Error("offline");
        if (query === "One.md") { searching = signal; await slowSearch.promise; }
        const names = query === ".md" ? [plan, "two.md"] : query === "two.md" ? ["two.md"]
          : ["One.md", "plan.md", "missing/plan.md"].includes(query) ? [plan] : [];
        return { paths: names.map(path => ({ kind: "file", path })), truncated: false };
      },
    },
    files: { read: async ({ path, signal }) => {
      if (path !== `/tree/${plan}`) throw Error("missing");
      reading = signal;
      await slowRead.promise;
    } },
  };
  const root = require("react-dom/client").createRoot(document.getElementById("app"));
  t.after(() => { root.unmount(); window.close(); });
  openRunDialog(global.composer);
  root.render(require("react").createElement(RunDialogOverlay));
  const task = await screen.findByLabelText("Task");
  await user.selectOptions(task, "file");
  const input = screen.getByLabelText("File path");
  const send = () => user.click(screen.getByRole("button", { name: "Delegate" }));
  await user.click(input);
  await screen.findByRole("option", { name: "two.md" });
  await user.keyboard("{ArrowDown}");
  assert.equal(document.getElementById(input.getAttribute("aria-activedescendant")).textContent, plan);
  await user.keyboard("{ArrowDown}{ArrowUp}{Enter}");
  assert.equal(input.value, plan);
  assert.equal(document.activeElement, input);
  await user.clear(input);
  await user.keyboard("{Escape}");
  assert.ok(screen.getByRole("dialog"));
  assert.equal(input.getAttribute("aria-expanded"), "false");

  await user.type(input, "One");
  await waitFor(() => assert.ok(searching));
  await user.clear(input);
  await user.type(input, "two");
  await screen.findByRole("option", { name: "two.md" });
  assert.ok(searching.aborted);
  slowSearch.resolve();
  await new Promise(done => setImmediate(done));
  await user.click(screen.getByRole("option", { name: "two.md" }));
  assert.equal(input.value, "two.md");
  await user.clear(input);
  await user.pointer({ keys: "[TouchA]", target: await screen.findByRole("option", { name: "two.md" }) });
  assert.equal(input.value, "two.md");
  await user.click(input);
  await user.tab();
  assert.equal(input.getAttribute("aria-expanded"), "false");

  offline = true;
  await user.clear(input);
  await user.type(input, "abc");
  await screen.findByText("offline");
  offline = false;
  await user.click(screen.getByText("Retry"));
  await screen.findByText("No matching Markdown files.");
  await user.clear(input);
  await user.type(input, "plan.md");
  await screen.findByText("One plan.md");
  await user.keyboard("{Enter}");
  assert.equal(input.value, plan);
  await user.clear(input);
  await user.paste("missing/plan.md");
  await screen.findByText("One plan.md");
  await user.keyboard("{Enter}");
  assert.equal(input.value, "missing/plan.md");
  await send();
  await screen.findByText(/Could not verify/);
  assert.equal(sent.length, 0);

  await user.clear(input);
  await user.paste('"./docs/One\\ plan.md"');
  await user.keyboard("{Escape}");
  await send();
  await waitFor(() => assert.ok(reading));
  await user.selectOptions(task, "task");
  assert.equal(screen.getByLabelText("Task ID or selector").value, "");
  assert.ok(reading.aborted);
  slowRead.resolve();
  await user.selectOptions(task, "file");
  assert.equal(sent.length, 0);
  await send();
  await waitFor(() => assert.deepEqual(sent, [`/delegate task="${plan}"\n\nExtra instructions:\ndraft`]));

  const calls = [];
  const tasks = [{ id: "DOC-12", title: "Next release", status: "in_progress", priority: "high" }, { id: "ENG-7" }];
  let response = async () => ({ tasks, truncated: false });
  let changed = false;
  let linked = "original";
  const checks = [];
  global.rpc.call = async (method, args) => {
    if (method === "settings_get") return {
      environmentId: args.threadId ? "e" : null, threadId: args.threadId ?? null, projectId: args.projectId ?? "p",
      values: DEFAULT_SETTINGS,
      profiles: { implement: { issue: null }, investigate: { issue: null }, review: { issue: null } },
    };
    assert.equal(method, "task_discover");
    if (args.expectedTrackerProjectId) {
      checks.push(args.expectedTrackerProjectId);
      if (changed) return { message: "Workspace changed", retry: false };
      if (args.expectedTrackerProjectId !== linked) return { message: "Link changed", retry: true };
      return { trackerProjectId: linked, tasks: [], truncated: false };
    }
    calls.push(args);
    if (!linked) return { message: "No linked project", retry: true };
    return { trackerProjectId: linked, ...await response() };
  };
  const field = () => screen.getByLabelText("Task ID or selector");
  const openTasks = async () => {
    await waitFor(() => assert.equal(screen.queryByRole("dialog"), null));
    global.composer.draft = { text: "draft", mentions: [], attachments: [] };
    openRunDialog(global.composer);
    await user.selectOptions(await screen.findByLabelText("Task"), "task");
  };
  await openTasks();
  assert.equal(calls.length, 0);
  await user.click(field());
  await screen.findByRole("option", { name: /DOC-12.*Next release.*in progress · Priority: high/ });
  assert.deepEqual(calls[0], { projectId: "p", tracker: "auto", override: false,
    workspace: { kind: "thread", threadId: "t", environmentId: "e" } });
  await user.type(field(), "next");
  await user.keyboard("{Enter}");
  assert.equal(field().value, "next");
  await user.clear(field());
  await user.type(field(), "RELEASE");
  await user.keyboard("{ArrowUp}{Enter}");
  assert.equal(field().value, "DOC-12");
  assert.equal(document.activeElement, field());
  await user.selectOptions(screen.getByLabelText("Task"), "file");
  await user.selectOptions(screen.getByLabelText("Task"), "task");
  await user.click(field());
  await user.keyboard("{Escape}");
  assert.equal(field().getAttribute("aria-expanded"), "false");
  assert.equal(calls.length, 1);
  changed = true;
  await send();
  await screen.findByText("Workspace changed");
  assert.equal(sent.length, 1);
  assert.equal(field().value, "");
  changed = false;
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await openTasks();
  await user.click(field());
  await user.click(await screen.findByRole("option", { name: /DOC-12/ }));
  await send();
  await waitFor(() => assert.equal(sent[1], "/delegate task=DOC-12\n\nExtra instructions:\ndraft"));

  await openTasks();
  await user.click(field());
  response = async () => { throw Error("offline"); };
  await user.click(await screen.findByText("Refresh"));
  response = async () => ({ tasks: [], truncated: false });
  await user.click(await screen.findByText("Retry"));
  await screen.findByText("No open tasks.");
  response = async () => ({ tasks, truncated: true });
  await user.click(screen.getByText("Refresh"));
  await screen.findByText(/only the first 2 open tasks/);
  await user.type(field(), "eng");
  await user.click(screen.getByRole("option", { name: "ENG-7" }));
  assert.equal(field().value, "ENG-7");
  const tracker = screen.getByLabelText("Task tracker");
  await user.selectOptions(tracker, "taskmd");
  assert.equal(field().value, "");
  const before = calls.length;
  await user.type(field(), "unknown");
  assert.equal(calls.length, before);
  await user.selectOptions(tracker, "bb-tasks");
  assert.equal(field().value, "unknown");
  response = async () => ({ message: "No linked project", retry: true });
  await user.clear(field());
  await user.paste("next:DOC-12");
  await screen.findByText("No linked project");
  assert.equal(calls.at(-1).override, true);
  await user.keyboard("{Enter}");
  await send();
  await waitFor(() => assert.equal(sent[2], "/delegate tracker=bb-tasks task=next:DOC-12\n\nExtra instructions:\ndraft"));

  global.composer.scope = { kind: "new-thread", projectId: "new" };
  const reuse = environmentId => ({ environment: { type: "reuse", environmentId } });
  global.composer.selection = reuse("old");
  const slow = Promise.withResolvers();
  response = () => slow.promise;
  await openTasks();
  await user.click(field());
  const move = async id => {
    const previous = field();
    global.composer.selection = reuse(id);
    root.render(require("react").createElement(RunDialogOverlay));
    await waitFor(() => assert.notEqual(field(), previous));
  };
  await move("current");
  response = async () => ({ tasks: [tasks[1]], truncated: false });
  await user.click(field());
  assert.deepEqual(calls.at(-1).workspace, { kind: "reuse", environmentId: "current" });
  assert.equal(calls.at(-1).projectId, "new");
  slow.resolve({ tasks: [tasks[0]], truncated: false });
  await new Promise(done => setImmediate(done));
  await user.click(await screen.findByRole("option", { name: "ENG-7" }));
  await move("other");
  assert.equal(field().value, "");
  await user.type(field(), "UNKNOWN-9");
  await user.keyboard("{Enter}");
  await send();
  await waitFor(() => assert.equal(sent[3], "/delegate task=UNKNOWN-9\n\nExtra instructions:\ndraft"));
  assert.deepEqual(checks, ["original", "original"]);

  for (const refresh of [false, true]) {
    for (const replacement of [null, "replacement"]) {
      linked = "original";
      response = async () => ({ tasks: linked === "original" ? tasks : [{ id: "NEW-1" }], truncated: false });
      await openTasks();
      await user.click(field());
      await user.click(await screen.findByRole("option", { name: /DOC-12/ }));
      linked = replacement;
      const checkCount = checks.length;
      const sentCount = sent.length;
      if (refresh) {
        await user.click(field());
        await user.click(screen.getByText("Refresh"));
        if (linked) await screen.findByRole("option", { name: "NEW-1" });
        else await screen.findByText("No linked project");
      } else {
        await send();
        await screen.findByText("Link changed");
        await user.click(field());
        await screen.findByText("Retry");
      }
      assert.equal(field().value, "");
      assert.equal(screen.queryByRole("option", { name: /DOC-12/ }), null);
      assert.equal(screen.getByRole("button", { name: "Delegate" }).disabled, true);
      assert.equal(sent.length, sentCount);
      if (refresh && linked) {
        await user.click(screen.getByRole("option", { name: "NEW-1" }));
        await send();
        assert.equal(checks.at(-1), "replacement");
      } else {
        await user.type(field(), "DOC-12");
        await send();
        assert.equal(checks.length, checkCount + (refresh ? 0 : 1));
      }
      await waitFor(() => assert.equal(sent.length, sentCount + 1));
    }
  }
});
