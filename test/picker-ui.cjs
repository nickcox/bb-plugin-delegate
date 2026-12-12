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

test("Markdown picker in the run dialog", async t => {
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
});
