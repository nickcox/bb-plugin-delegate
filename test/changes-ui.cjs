const assert = require("node:assert/strict");
const test = require("node:test");
const bundle = require("node:path").resolve("node_modules/.picker-test/changes.cjs");

test("the report opens the supervisor panel and passes each text patch to bb", async () => {
  const { window } = new (require("jsdom").JSDOM)('<div id="app"></div>');
  Object.assign(global, { window, document: window.document, IS_REACT_ACT_ENVIRONMENT: true });
  const { act, createElement: h } = require("react");
  const root = require("react-dom/client").createRoot(document.querySelector("#app"));
  const attributes = { child: "thr_child", head: "b".repeat(40), base: "a".repeat(40) };
  const file = { path: "a.ts", patch: "@@ -1 +1 @@\n-old\n+new\n" };
  let directive, tab, opened, request, rendered, navigated;
  let returnedId;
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
    return { id: returnedId ?? threadId, parentThreadId, projectId, title };
  } } };
  global.sdk = {
    useSdk: () => sdk,
    useBbNavigate: () => ({ toThread: id => { navigated = id; } }),
    definePluginApp: fn => fn, experimental_THREAD_INFO_ROW_GROUPS: {},
    experimental_useAppPanel: () => ({ openTab: options => { opened = options; return true; } }),
    useRpc: () => rpc,
    experimental_Diff: props => { rendered = props; return null; },
  };
  await require("esbuild").build({
    entryPoints: ["src/app.tsx"], bundle: true, platform: "node", format: "cjs", jsx: "automatic",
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
  const renderReport = async () => act(async () => root.render(h(directive.component, { attributes, message })));
  await renderReport();
  const [link, button] = document.querySelectorAll("button");
  assert.equal(link.textContent, "Review changes");
  link.click();
  assert.equal(navigated, attributes.child);
  assert.equal(opened, undefined);
  assert.equal(link.nextElementSibling.textContent, attributes.head.slice(0, 10));
  assert.equal(link.nextElementSibling.nextElementSibling, button);
  assert.ok(button.querySelector('svg[aria-hidden="true"]'));
  assert.equal(button.parentElement.style.flexWrap, "wrap");
  assert.equal(button.parentElement.style.paddingBlock, "12px");
  assert.equal(button.textContent, "View changes");
  await act(async () => button.click());
  assert.equal(opened.title, "Changes: Review changes");
  assert.deepEqual(opened.params, attributes);
  projectId = "target";
  title = "Implement: Target changes";
  attributes.child = "thr_target";
  await renderReport();
  const target = document.querySelector("button");
  assert.equal(target.textContent, "Target changes");
  target.click();
  assert.equal(navigated, attributes.child);
  const view = target.parentElement.lastElementChild;
  await act(async () => view.click());
  assert.equal(opened.title, "Changes: Target changes");
  title = "Document: Setup guide";
  await act(async () => view.click());
  assert.equal(opened.title, "Changes: Setup guide");
  parentThreadId = "thr_other";
  await act(async () => view.click());
  assert.equal(opened.title, "Delegate changes");
  assert.deepEqual([...document.querySelectorAll("button")], [view]);
  parentThreadId = message.threadId;
  returnedId = "thr_wrong";
  await act(async () => view.click());
  assert.equal(opened.title, "Delegate changes");
  assert.doesNotMatch(document.body.textContent, /Target changes/);
  returnedId = undefined;
  for (title of [null, "  ", "Implement:   ", undefined]) {
    opened = null;
    await act(async () => view.click());
    assert.equal(view.parentElement.firstElementChild.textContent, attributes.child);
    assert.equal(document.querySelectorAll("button").length, title === undefined ? 1 : 2);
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
