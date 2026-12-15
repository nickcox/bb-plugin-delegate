// Optional offline check using the isolated tools in REGRESSION.md.
const assert = require("node:assert/strict");
const test = require("node:test");
const bundle = require("node:path").resolve("node_modules/.picker-test/changes.cjs");
const tool = require("node:module").createRequire(bundle);

test("the report opens the supervisor panel and passes each text patch to bb", async () => {
  const { window } = new (tool("jsdom").JSDOM)('<div id="app"></div>');
  Object.assign(global, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const { act, createElement: h } = require("react");
  const root = require("react-dom/client").createRoot(document.querySelector("#app"));
  const attributes = { child: "thr_child", head: "b".repeat(40), base: "a".repeat(40) };
  const file = { path: "a.ts", patch: "@@ -1 +1 @@\n-old\n+new\n" };
  let directive, tab, opened, request, rendered;
  const rpc = { call: async (...args) => {
    request = args;
    return { files: [file, { path: "logo.png", patch: null }] };
  } };
  const message = { threadId: "thr_parent", projectId: "p" };
  let parentThreadId = message.threadId;
  let projectId = message.projectId;
  let title = "  iMPLEMENT:   Review changes  ";
  const sdk = { threads: { get: async ({ threadId }) => {
    if (title === undefined) throw Error("Unavailable");
    return { id: threadId, parentThreadId, projectId, title };
  } } };
  global.sdk = {
    useSdk: () => sdk,
    definePluginApp: fn => fn, experimental_THREAD_INFO_ROW_GROUPS: {},
    experimental_useAppPanel: () => ({ openTab: options => { opened = options; return true; } }),
    useRpc: () => rpc,
    experimental_Diff: props => { rendered = props; return null; },
  };
  await tool("esbuild").build({
    entryPoints: ["app.tsx"], bundle: true, platform: "node", format: "cjs", jsx: "automatic",
    external: ["react", "react-dom"], outfile: bundle,
    plugins: [{ name: "fake-bb", setup(build) {
      build.onResolve({ filter: /^@get-bb\/plugin-sdk\/app$/ }, () => ({ path: "sdk", namespace: "fake" }));
      build.onLoad({ filter: /.*/, namespace: "fake" }, () => ({ contents: "module.exports = global.sdk;" }));
    } }],
  });
  require(bundle).default({
    slots: { messageDirective: d => { directive = d; }, experimental_tab: t => { tab = t; },
      experimental_appOverlay() {}, experimental_threadContextCardRow() {}, settingsSection() {} },
    composer: { customize() {} },
  });
  assert.equal(directive.id, "delegate-changes");
  await act(() => root.render(h(directive.component, { attributes, message })));
  const button = document.querySelector("button");
  assert.equal(button.textContent, "View changes");
  await act(async () => button.click());
  assert.equal(opened.title, "Changes: Review changes");
  assert.deepEqual(opened.params, attributes);
  projectId = "target";
  title = "Implement: Target changes";
  await act(async () => button.click());
  assert.equal(opened.title, "Changes: Target changes");
  parentThreadId = "thr_other";
  await act(async () => button.click());
  assert.equal(opened.title, "Delegate changes");
  parentThreadId = message.threadId;
  for (title of [null, "  ", "Implement:   ", undefined]) {
    opened = null;
    await act(async () => button.click());
    assert.equal(opened.title, "Delegate changes");
    assert.deepEqual(opened.params, attributes);
  }
  assert.deepEqual(opened.tab, { id: tab.id, context: { kind: "thread" }, availability: "action" });
  assert.notEqual(tab.useVisible?.({ threadId: "thr_parent" }), false);
  await act(async () => root.render(h(tab.component, { threadId: "thr_parent", params: opened.params })));
  assert.deepEqual(request, ["changes", { supervisor: "thr_parent", ...attributes }]);
  assert.deepEqual(rendered, file);
  assert.match(document.body.textContent, /logo.png.*No text preview/);
  await act(() => root.unmount());
  window.close();
});
