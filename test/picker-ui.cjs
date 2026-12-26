const assert = require("node:assert/strict");
const test = require("node:test");
const bundle = require("node:path").resolve("node_modules/.picker-test/bundle.cjs");

async function loadDialog() {
  await require("esbuild").build({
    stdin: {
      contents: 'export { SettingsFields } from "./src/fields.tsx"; export { default as register } from "./src/app.tsx"; export * from "./src/run-dialog.tsx"; export { GlobalSettingsSection } from "./src/settings-surfaces.tsx"; export { DEFAULT_SETTINGS } from "./src/settings.ts";',
      resolveDir: process.cwd(),
    },
    bundle: true, platform: "node", format: "cjs", jsx: "automatic",
    external: ["react", "react-dom"], outfile: bundle,
    plugins: [{ name: "fake-bb", setup(build) {
      build.onResolve({ filter: /^@get-bb\/plugin-sdk\/app$/ }, () => ({ path: "sdk", namespace: "fake" }));
      build.onLoad({ filter: /.*/, namespace: "fake" }, () => ({ contents: `
        export const definePluginApp = register => register, experimental_THREAD_INFO_ROW_GROUPS = {},
          experimental_Diff = null, experimental_useAppPanel = null, useBbNavigate = null,
          experimental_ThreadContextCardRow = null;
        export const useComposer = () => global.composer, useComposers = () => [global.composer],
          experimental_useSidebarThreads = () => ({ status: 'ready', threads: global.sidebar }),
          useSdk = () => global.sdk, useRpc = () => global.rpc,
          useRealtime = (_, refresh) => { global.refreshSettings = refresh; },
          experimental_Icon = () => null, experimental_ProviderModelPicker = ({ value, onChange, disabled }) => {
            const React = require('react');
            React.useLayoutEffect(() => { if (disabled) global.pickerTest?.onDisable(); }, [disabled]);
            return React.createElement('button', {
              disabled, 'data-selection': JSON.stringify(value),
              onClick: () => onChange(global.pickerTest.next),
            }, 'Confirm model');
          };
      ` }));
    } }],
  });
  return require(bundle);
}

test("Markdown and task pickers in the run dialog", async t => {
  const { JSDOM } = require("jsdom");
  const { window } = new JSDOM('<div id="app"></div>', { url: "https://example.local", pretendToBeVisual: true });
  for (const key of ["window", "document", "HTMLElement", "Element", "HTMLInputElement", "HTMLTextAreaElement", "MutationObserver",
    "getComputedStyle", "NodeFilter", "Node", "Event", "CustomEvent", "KeyboardEvent", "MouseEvent",
    "DocumentFragment", "requestAnimationFrame", "cancelAnimationFrame", "ShadowRoot"]) global[key] = window[key];
  let compact = false;
  window.matchMedia = query => ({
    get matches() { return compact && query === '(max-width: 767px)'; },
    addEventListener() {}, removeEventListener() {},
  });
  window.HTMLElement.prototype.scrollIntoView = () => {};
  global.ResizeObserver = class { observe() {} disconnect() {} };
  const { screen, waitFor } = require("@testing-library/dom");
  const user = require("@testing-library/user-event").default.setup();
  const { SettingsFields, register, RunDialogOverlay, openRunDialog, DEFAULT_SETTINGS, GlobalSettingsSection } = await loadDialog();
  const single = { teams: [{ id: 'default', name: 'Default' }], selections: { global: 'default', project: null, thread: null } };
  const sent = [];
  global.composer = {
    scope: { kind: "thread", threadId: "t" }, key: "c", selection: null, text: "draft", isEmpty: false,
    draft: { text: "draft", mentions: [], attachments: [] },
    replace(next) { this.draft = { ...this.draft, ...(typeof next === "function" ? next(this.draft) : next) }; },
    async submit() { sent.push(this.draft.text); },
  };
  global.rpc = { call: async () => ({
    ...single, environmentId: "e", threadId: "t", values: DEFAULT_SETTINGS,
    profiles: { implement: { issue: null }, document: { issue: null }, investigate: { issue: null }, review: { issue: null } },
  }) };
  const plan = "docs/One plan.md";
  const slowSearch = Promise.withResolvers();
  const slowRead = Promise.withResolvers();
  let searching, reading, offline = false;
  global.sdk = {
    threads: { get: async () => ({ environmentId: "e", parentThreadId: null }) },
    environments: {
      get: async ({ environmentId }) => ({ id: environmentId, projectId: "p", hostId: "remote", path: "/tree", status: "ready", isWorktree: true }),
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
  global.sidebar = [{ id: 't', parentThreadId: null }];
  let controls;
  register({ slots: new Proxy({}, { get: () => () => {} }), composer: { customize: config => { controls = config; } } });
  const plus = controls.plusMenu[0], quick = controls.sendMenu[0];
  const render = () => require('react-dom').flushSync(() => root.render(require('react').createElement(RunDialogOverlay)));
  await t.test('provider defaults stay editable until Save, while same-provider edits apply immediately', async t => {
    const rpc = global.rpc;
    t.after(() => {
      require('react-dom').flushSync(() => root.render(null));
      global.rpc = rpc;
      delete global.pickerTest;
    });
    const checks = [], writes = [];
    let disabled = false;
    global.pickerTest = { onDisable() { disabled = true; } };
    global.rpc = { async call(method, { provider, model, reasoning }) {
      assert.equal(method, 'profile_pick');
      checks.push({ provider, model, reasoning });
      return { provider, model, reasoning, issue: model === 'invalid' ? 'Model unavailable' : null };
    } };
    const original = { provider: 'pi', model: 'first', reasoning: 'high' };
    let values = { ...DEFAULT_SETTINGS, ...original };
    const draw = () => root.render(require('react').createElement(SettingsFields, {
      values, target: { input: {} }, issues: { implement: null }, runFields: ['implement'],
      onChange(set) { writes.push(set); values = { ...values, ...set }; draw(); },
    }));
    require('react-dom').flushSync(draw);
    const picker = () => screen.getByText('Confirm model');
    const selection = ({ provider, model, reasoning }) => ({ providerId: provider, model, reasoningLevel: reasoning });
    const pick = async profile => {
      global.pickerTest.next = selection(profile);
      await user.click(picker());
    };
    const echo = async profile => {
      for (const extra of [{}, { serviceTier: 'default' }]) {
        global.pickerTest.next = { ...selection(profile), ...extra };
        await user.click(picker());
        assert.deepEqual(JSON.parse(picker().dataset.selection), selection(profile));
      }
    };
    await echo(original);
    assert.deepEqual(checks, []);
    assert.deepEqual(writes, []);
    const automatic = { provider: 'codex', model: 'default', reasoning: 'medium' };
    const final = { ...automatic, model: 'chosen', reasoning: 'high' };
    const opened = picker();
    for (const action of ['Cancel', 'Save']) {
      for (const profile of [automatic, final]) {
        await pick(profile);
        await echo(profile);
        assert.equal(disabled, false, 'disabling the picker closes it');
        assert.ok(picker() === opened, 'remounting the picker closes it');
        assert.deepEqual(JSON.parse(picker().dataset.selection), selection(profile));
        assert.deepEqual(checks, []);
        assert.deepEqual(writes, []);
      }
      await user.click(screen.getByText(action));
      if (action === 'Cancel') assert.deepEqual(JSON.parse(picker().dataset.selection), selection(original));
    }
    await echo(final);
    const expected = [final];
    assert.deepEqual(checks, expected);
    assert.deepEqual(writes, expected);
    const model = { ...final, model: 'other' };
    for (const profile of [model, { ...model, reasoning: 'low' }]) {
      await pick(profile);
      await echo(profile);
      expected.push(profile);
      assert.deepEqual(checks, expected);
      assert.deepEqual(writes, expected);
    }
    const invalid = { ...model, model: 'invalid' };
    await pick(invalid);
    await screen.findByText('Model unavailable');
    await echo(invalid);
    assert.ok(screen.getByText('Model unavailable'));
    assert.deepEqual(checks, [...expected, invalid]);
    assert.deepEqual(writes, expected);
  });
  await t.test('composer actions require a confirmed parentless thread or a resolved new project', async t => {
    const composer = global.composer;
    const { get } = global.sdk.threads;
    const late = Promise.withResolvers();
    global.sdk.threads.get = async ({ threadId }) => {
      if (threadId === 'loading') return late.promise;
      if (threadId === 'offline') throw Error('offline');
      return { parentThreadId: threadId.startsWith('child') ? 'parent' : null };
    };
    const { createElement: h, Fragment } = require('react');
    const show = scope => {
      composer.scope = scope;
      require('react-dom').flushSync(() => root.render(h(Fragment, null, h(RunDialogOverlay), h(controls.actions[0].component))));
    };
    const button = () => screen.queryByRole('button', { name: 'Delegate…' });
    for (const threadId of ['loading', 'child', 'child-fork', 'offline']) {
      show({ kind: 'thread', threadId });
      if (threadId === 'child') late.resolve({ parentThreadId: null });
      await new Promise(resolve => setTimeout(resolve, 0));
      assert.equal(button(), null);
      for (const row of [plus, quick]) {
        assert.ok(row.disabled(composer));
        await row.run({ composer });
      }
      assert.equal(screen.queryByRole('dialog'), null);
      assert.equal(composer.draft.text, 'draft');
      assert.deepEqual(sent, []);
    }
    for (const scope of [{ kind: 'thread', threadId: 'top' }, { kind: 'thread', threadId: 'fork' },
      { kind: 'new-thread', projectId: 'p' }]) {
      show(scope);
      await waitFor(() => assert.ok(button()));
      assert.equal(plus.disabled(composer), false);
      assert.equal(quick.disabled(composer), false);
      await quick.run({ composer });
      assert.match(sent.pop(), /^\/delegate/);
      composer.draft = { text: 'draft', mentions: [], attachments: [] };
      if (scope.threadId === 'top') await user.click(button());
      else plus.run({ composer });
      await screen.findByRole('dialog');
      show({ kind: 'thread', threadId: 'child' });
      assert.equal(screen.queryByRole('dialog'), null);
    }
    await t.test('live reparenting cancels pending sends and return visits need no lookup', async () => {
      let reads = 0;
      global.sdk.threads.get = async () => { reads++; return { parentThreadId: null }; };
      const scope = { kind: 'thread', threadId: 't' };
      const update = parentThreadId => {
        global.sidebar = [{ id: 't', parentThreadId }];
        show(scope);
      };
      show(scope);
      assert.ok(button());
      show({ kind: 'new-thread', projectId: null });
      assert.equal(button(), null);
      show(scope);
      assert.ok(button());
      assert.equal(plus.disabled(composer), false);
      assert.equal(quick.disabled(composer), false);
      const empty = { text: '', mentions: [], attachments: [] };
      Object.assign(composer, { draft: empty, text: '', isEmpty: true, isSubmittingBlocked: true,
        submittingBlockedReason: 'Type a message first.' });
      for (const row of [quick, plus]) {
        const pending = row.run({ composer });
        if (row === plus) {
          await screen.findByLabelText('Task');
          await user.click(screen.getByRole('button', { name: 'Delegate' }));
        }
        assert.match(composer.draft.text, /^\/delegate/);
        update('parent');
        assert.equal(button(), null);
        assert.equal(screen.queryByRole('dialog'), null);
        assert.ok(plus.disabled(composer) && quick.disabled(composer));
        await quick.run({ composer });
        plus.run({ composer });
        update(null);
        assert.ok(button());
        assert.equal(plus.disabled(composer), false);
        if (row === quick) await assert.rejects(pending, /thread changed/);
        await waitFor(() => assert.deepEqual(composer.draft, empty));
        assert.deepEqual(sent, []);
        assert.equal(screen.queryByRole('dialog'), null);
      }
      assert.equal(reads, 0);
      Object.assign(composer, { draft: { ...empty, text: 'draft' }, text: 'draft', isEmpty: false, isSubmittingBlocked: false });
    });
    await t.test('missing live entry is checked again before either send', async () => {
      for (const row of [quick, plus]) {
        let parentThreadId = null;
        global.sdk.threads.get = async () => ({ parentThreadId });
        show({ kind: 'thread', threadId: row.label });
        await waitFor(() => assert.ok(button()));
        parentThreadId = 'parent';
        if (row === plus) {
          plus.run({ composer });
          await screen.findByLabelText('Task');
          await user.click(screen.getByRole('button', { name: 'Delegate' }));
        } else await assert.rejects(quick.run({ composer }), /child threads/);
        await waitFor(() => assert.equal(button(), null));
        assert.equal(screen.queryByRole('dialog'), null);
        assert.equal(composer.draft.text, 'draft');
        assert.deepEqual(sent, []);
      }
    });
    await t.test('live parentage overrides a pending fallback and preserves edits', async () => {
      const pending = Promise.withResolvers();
      global.sdk.threads.get = async () => ({ parentThreadId: null });
      const scope = { kind: 'thread', threadId: 'missing' };
      show(scope);
      await waitFor(() => assert.ok(button()));
      global.sdk.threads.get = () => pending.promise;
      const sending = quick.run({ composer });
      assert.equal(composer.draft.text, 'draft');
      composer.draft = { ...composer.draft, text: 'edited' };
      global.sidebar = [...global.sidebar, { id: 'missing', parentThreadId: 'parent' }];
      show(scope);
      pending.resolve({ parentThreadId: null });
      await assert.rejects(sending, { name: 'AbortError' });
      assert.equal(composer.draft.text, 'edited');
      assert.equal(button(), null);
      assert.deepEqual(sent, []);
      composer.draft = { ...composer.draft, text: 'draft' };
    });
    global.sdk.threads.get = get;
    composer.scope = { kind: 'thread', threadId: 't' };
  });
  render();
  await waitFor(() => assert.equal(plus.disabled(global.composer), false));
  await t.test('run defaults preserve the file, instructions, draft and one-off choices', async () => {
    const { within } = require('@testing-library/dom');
    const original = global.rpc.call;
    const draft = global.composer.draft;
    const project = { land: 'ff' }, thread = { review: 'supervisor', land: 'none' };
    const delayed = Promise.withResolvers();
    const writes = [];
    const reads = [];
    global.rpc.call = async (method, args) => {
      if (method === 'settings_get' && reads.length) await reads.shift().promise;
      if (method === 'settings_update') {
        writes.push(args);
        if (writes.length === 1) await delayed.promise;
        if (writes.length === 4) throw Error('save offline');
        Object.assign(args.level === 'thread' ? thread : project, args.set);
      }
      const own = args.threadId ? thread : {};
      return { ...await original(), threadId: args.threadId ?? null, projectId: 'p',
        levels: { global: DEFAULT_SETTINGS, project, thread: own }, projectValues: { ...DEFAULT_SETTINGS, ...project },
        profileIssues: { thread: {}, project: {} }, values: { ...DEFAULT_SETTINGS, ...project, ...own } };
    };
    const edit = async name => {
      const trigger = await screen.findByRole('button', { name: `Edit defaults for this ${name}` });
      await user.click(trigger);
      const dialog = within(await screen.findByRole('dialog', { name: 'Delegate settings' }));
      assert.ok(dialog.getByText('Document'));
      assert.equal(dialog.getByRole('tab', { selected: true }).textContent, `This ${name}`);
      return dialog;
    };
    openRunDialog(global.composer);
    await user.selectOptions(await screen.findByLabelText('Task'), 'file');
    const documentProfile = () => screen.queryByText('Document', { selector: ':not(option)' });
    const chooseKind = kind => user.selectOptions(screen.getByLabelText('Kind'), kind);
    assert.ok(documentProfile());
    await chooseKind('document');
    assert.ok(documentProfile());
    assert.equal(screen.queryByText('Implementer'), null);
    assert.equal(screen.queryByText('Investigator'), null);
    assert.equal(screen.queryByLabelText('Commit history'), null);
    await user.selectOptions(screen.getByLabelText('Accepted work'), 'pr');
    await user.selectOptions(screen.getByLabelText('Commit history'), 'group');
    await chooseKind('investigate');
    assert.equal(screen.queryByLabelText('Commit history'), null);
    await chooseKind('document');
    await user.selectOptions(screen.getByLabelText('Accepted work'), 'none');
    assert.equal(screen.queryByLabelText('Commit history'), null);
    assert.equal(screen.queryByText('Reviewer'), null);
    for (const kind of ['implement', 'investigate']) {
      await chooseKind(kind);
      assert.equal(documentProfile(), null);
    }
    await chooseKind('auto');
    await user.type(screen.getByLabelText('File path'), 'notes.md');
    await user.type(screen.getByLabelText('Extra instructions'), 'check tests');
    await user.selectOptions(screen.getByLabelText('Divide into tasks'), 'off');
    const checkDescription = (text, labels) => {
      const links = screen.getAllByRole('button', { name: /^Edit defaults for this/ });
      assert.equal(links[0].parentElement.textContent, text);
      assert.deepEqual(links.map(link => link.textContent), labels);
    };
    checkDescription('Changes apply to this run only. Edit thread or project defaults.', ['thread', 'project']);
    let dialog = await edit('project');
    assert.equal(dialog.getByLabelText('Commit history').value, 'repo');
    await user.selectOptions(dialog.getByLabelText('Independent review'), 'independent');
    await user.keyboard('{Escape}');
    await waitFor(() => assert.equal(document.activeElement.textContent, 'project'));
    const submit = () => screen.getByRole('button', { name: 'Delegate' });
    assert.ok(submit().disabled);
    global.refreshSettings();
    const refresh = Promise.withResolvers(), latest = Promise.withResolvers();
    reads.push(refresh, latest);
    delayed.resolve();
    await waitFor(() => assert.equal(reads.length, 1));
    global.refreshSettings();
    refresh.resolve();
    await user.click(submit());
    assert.ok(submit().disabled);
    assert.deepEqual(sent, []);
    latest.resolve();
    await waitFor(() => assert.ok(!screen.queryByText('Saving settings…')));
    assert.equal(screen.getByLabelText('Independent review').value, 'supervisor');
    dialog = await edit('thread');
    assert.equal(dialog.queryByLabelText('Commit history'), null);
    await user.selectOptions(dialog.getByLabelText('Independent review'), 'auto');
    await user.click(dialog.getByRole('button', { name: 'Close' }));
    assert.equal(screen.getByLabelText('Independent review').value, 'auto');
    await chooseKind('document');
    assert.ok(documentProfile());
    assert.ok(screen.getByText('Reviewer'));
    assert.equal(screen.getByLabelText('Divide into tasks').value, 'off');
    assert.equal(screen.getByLabelText('Task').value, 'file');
    assert.equal(screen.getByLabelText('File path').value, 'notes.md');
    assert.equal(screen.getByLabelText('Extra instructions').value, 'check tests');
    await user.click(screen.getByText('Cancel'));
    global.composer.scope = { kind: 'new-thread', projectId: 'p' };
    render();
    openRunDialog(global.composer);
    dialog = await edit('project');
    assert.equal(dialog.getAllByRole('tab').length, 1);
    await user.selectOptions(dialog.getByLabelText('Independent review'), 'supervisor');
    await user.keyboard('{Escape}');
    checkDescription('Changes apply to this run only. Edit project defaults.', ['project']);
    assert.equal(screen.getByLabelText('Independent review').value, 'supervisor');
    assert.deepEqual(writes.map(({ level, threadId, projectId }) => [level, threadId, projectId]),
      [['project', 't', 'p'], ['thread', 't', 'p'], ['project', undefined, 'p']]);
    dialog = await edit('project');
    await user.selectOptions(dialog.getByLabelText('Independent review'), 'auto');
    await dialog.findByText('save offline');
    await user.keyboard('{Escape}');
    assert.ok(submit().disabled);
    await user.click(screen.getByText('Retry'));
    await waitFor(() => assert.ok(!submit().disabled));
    await edit('project');
    global.composer.scope = { kind: 'new-thread', projectId: 'another' };
    render();
    await screen.findByLabelText('Task');
    assert.ok(!screen.queryByRole('dialog', { name: 'Delegate settings' }));
    assert.equal(global.composer.draft, draft);
    assert.deepEqual(sent, []);
    await user.click(screen.getByText('Cancel'));
    global.composer.scope = { kind: 'thread', threadId: 't' };
    compact = true;
    global.composer.selection = undefined;
    render();
    openRunDialog(global.composer);
    await screen.findByLabelText('Task');
    assert.ok(screen.getByRole('dialog').hasAttribute('data-persistent-drawer-content'));
    await user.click(screen.getAllByLabelText("Supervisor's model; choose a model")[0]);
    const links = screen.getAllByRole('button', { name: /^Edit defaults for this/ });
    assert.equal(links.length, 2);
    assert.ok(links.every(button => button.disabled));
    await user.click(screen.getAllByText('Cancel')[0]);
    assert.ok(links.every(button => !button.disabled));
    for (const [index, name] of ['thread', 'thread', 'project'].entries()) {
      dialog = await edit(name);
      if (index === 0) await user.click(dialog.getByRole('tab', { name: 'This project' }));
      await user.keyboard('{Escape}');
      await waitFor(() => assert.equal(document.activeElement.getAttribute('aria-label'), `Edit defaults for this ${name}`));
    }
    await user.keyboard('{Escape}');
    await waitFor(() => assert.ok(!screen.queryByRole('dialog')));
    compact = false;
    global.composer.selection = null;
    global.rpc.call = original;
    render();
  });
  openRunDialog(global.composer);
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
  let savedTracker = "auto", trackerGuide = "";
  let listingSignal, checkSignal, pendingCheck;
  global.rpc.call = async (method, args) => {
    if (method === "settings_get") return {
      ...single, environmentId: args.threadId ? "e" : null, threadId: args.threadId ?? null, projectId: args.projectId ?? "p",
      values: { ...DEFAULT_SETTINGS, tracker: savedTracker, trackerGuide },
      levels: { global: DEFAULT_SETTINGS, project: {}, thread: {} },
      profileIssues: { thread: {}, project: {} },
      profiles: { document: { issue: null }, implement: { issue: null }, investigate: { issue: null }, review: { issue: null } },
    };
    assert.fail(method);
  };
  global.sdk.plugins = { callRpc: async ({ pluginId, method, input, signal, outputSchema }) => {
    assert.equal(pluginId, "delegate");
    assert.equal(method, "task_discover");
    assert.ok(signal instanceof AbortSignal && !signal.aborted);
    return outputSchema.parse(await discover(input, signal));
  } };
  async function discover(args, signal) {
    if (args.expectedTrackerProjectId) {
      checkSignal = signal;
      checks.push(args.expectedTrackerProjectId);
      if (pendingCheck) await pendingCheck.promise;
      if (changed) return { message: "Workspace changed", retry: false };
      if (args.expectedTrackerProjectId !== linked) return { message: "Link changed", retry: true };
      return { trackerProjectId: linked, tasks: [], truncated: false };
    }
    listingSignal = signal;
    calls.push(args);
    if (!linked) return { message: "No linked project", retry: true };
    return { trackerProjectId: linked, ...await response() };
  }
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
  await user.click(screen.getByRole('button', { name: 'Edit defaults for this thread' }));
  await screen.findByRole('dialog', { name: 'Delegate settings' });
  await user.keyboard('{Escape}');
  assert.equal(field().value, 'DOC-12');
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
  await waitFor(() => assert.equal(sent[1], "/delegate tracker=bb-tasks task=DOC-12\n\nExtra instructions:\ndraft"));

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
  response = async () => ({ message: "Install taskmd", retry: true });
  await user.type(field(), "unknown");
  await screen.findByText("Install taskmd");
  assert.equal(calls.length, before + 1);
  assert.equal(calls.at(-1).tracker, "taskmd");
  await user.selectOptions(tracker, "custom");
  await user.type(field(), "-manual");
  assert.equal(calls.length, before + 1);
  await user.selectOptions(tracker, "bb-tasks");
  assert.equal(field().value, "unknown-manual");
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
  const oldListing = listingSignal;
  await move("current");
  assert.ok(oldListing.aborted);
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

  const taskmd = `taskmd:${"a".repeat(64)}`;
  linked = taskmd;
  const synthetic = async () => ({ tasks: [{ id: "001", title: "Synthetic task", status: "pending" }], truncated: false });
  response = synthetic;
  await openTasks();
  await user.selectOptions(screen.getByLabelText("Task tracker"), "taskmd");
  await user.click(field());
  await user.click(await screen.findByRole("option", { name: /001.*Synthetic task/ }));
  await user.click(field());
  response = async () => ({ tasks: [], truncated: false });
  await user.click(screen.getByText("Refresh"));
  await screen.findByText("No open tasks.");
  assert.equal(field().value, "");
  response = async () => ({ message: "Install taskmd", retry: true });
  await user.click(screen.getByText("Refresh"));
  await screen.findByText("Install taskmd");
  await user.type(field(), "next:001");
  const manual = sent.length;
  await send();
  await waitFor(() => assert.equal(sent[manual], "/delegate tracker=taskmd task=next:001\n\nExtra instructions:\ndraft"));

  response = async () => ({ ...await synthetic(), mainCheckout: true });
  for (const changeTracker of [true, false]) {
    linked = taskmd;
    await openTasks();
    const count = calls.length;
    const sentCount = sent.length;
    await user.type(field(), "synthetic");
    await screen.findByText(/Using the project checkout on this machine for tasks/);
    await user.click(await screen.findByRole("option", { name: /001.*Synthetic task/ }));
    if (changeTracker) linked = "bb-project";
    await send();
    if (changeTracker) {
      await screen.findByText("Link changed");
      assert.equal(field().value, "");
      assert.equal(sent.length, sentCount);
      await user.click(screen.getByRole("button", { name: "Cancel" }));
    } else {
      await waitFor(() => assert.equal(sent[sentCount], "/delegate tracker=taskmd task=001\n\nExtra instructions:\ndraft"));
    }
    assert.equal(checks.at(-1), taskmd);
    assert.equal(calls.length, count + 1);
  }

  savedTracker = "taskmd";
  response = async () => ({ tasks: [{ id: "Makefile" }], truncated: false });
  await openTasks();
  await user.click(field());
  await user.click(await screen.findByRole("option", { name: "Makefile" }));
  await send();
  await waitFor(() => assert.equal(sent.at(-1), "/delegate tracker=taskmd task=Makefile\n\nExtra instructions:\ndraft"));

  await openTasks();
  await user.click(field());
  await user.click(await screen.findByRole("option", { name: "Makefile" }));
  pendingCheck = Promise.withResolvers();
  const previousCheck = checkSignal;
  const beforeCheck = sent.length;
  await send();
  await waitFor(() => assert.notEqual(checkSignal, previousCheck));
  await move("changed-during-check");
  assert.ok(checkSignal.aborted);
  pendingCheck.resolve();
  const pendingListing = Promise.withResolvers();
  response = () => pendingListing.promise;
  await user.click(field());
  const first = listingSignal;
  await user.selectOptions(screen.getByLabelText("Task tracker"), "bb-tasks");
  assert.ok(first.aborted);
  await user.click(field());
  const second = listingSignal;
  assert.ok(!second.aborted);
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await waitFor(() => assert.ok(second.aborted));
  pendingListing.resolve({ tasks, truncated: false });
  assert.equal(sent.length, beforeCheck);

  const disabled = () => screen.getByRole("button", { name: "Delegate" }).disabled;
  const selectTracker = value => user.selectOptions(screen.getByLabelText("Task tracker"), value);
  const noTracker = /Choose a task tracker or change the task source/;
  const missingGuide = /Save a custom tracker guide/;
  savedTracker = "none";
  await openTasks();
  await user.type(field(), "DOC-12");
  await screen.findByText(noTracker);
  assert.ok(disabled());
  await selectTracker("custom");
  await screen.findByText(missingGuide);
  assert.ok(disabled());
  await selectTracker("bb-tasks");
  assert.equal(field().value, "DOC-12");
  assert.ok(!disabled());
  await send();
  await waitFor(() => assert.equal(sent.at(-1), "/delegate tracker=bb-tasks task=DOC-12\n\nExtra instructions:\ndraft"));

  savedTracker = "custom";
  trackerGuide = "   ";
  await openTasks();
  await user.type(field(), "next");
  await screen.findByText(missingGuide);
  assert.ok(disabled());
  await selectTracker("none");
  await screen.findByText(noTracker);
  assert.ok(disabled());
  await user.selectOptions(screen.getByLabelText("Task"), "composer");
  assert.ok(!disabled());
  await send();
  await waitFor(() => assert.equal(sent.at(-1), "/delegate\n\ndraft"));

  trackerGuide = "docs/tracker.md";
  const listings = calls.length;
  await openTasks();
  await user.type(field(), "next:GOAL-1");
  assert.ok(!disabled());
  await send();
  await waitFor(() => assert.equal(sent.at(-1), "/delegate task=next:GOAL-1\n\nExtra instructions:\ndraft"));
  assert.equal(calls.length, listings);

  // A failed realtime refresh during a file check must leave the form open.
  await waitFor(() => assert.equal(screen.queryByRole("dialog"), null));
  global.composer.scope = { kind: "thread", threadId: "t" };
  global.composer.selection = null;
  global.composer.draft = { text: "draft", mentions: [], attachments: [] };
  const profile = { provider: "pi", model: "test-model", reasoning: "high" };
  const validation = Promise.withResolvers();
  const retry = Promise.withResolvers();
  let checking, loads = 0, picks = 0;
  global.sdk.files.read = async ({ signal }) => { checking = signal; await validation.promise; };
  global.rpc.call = async (method, input) => {
    if (method === "profile_pick") {
      picks++;
      const { provider, model, reasoning } = input;
      return { provider, model, reasoning, issue: null };
    }
    assert.equal(method, "settings_get");
    if (++loads === 2) throw Error("settings offline");
    if (loads === 3) await retry.promise;
    return {
      ...single, threadId: "t", environmentId: "e", values: { ...DEFAULT_SETTINGS, ...profile },
      profiles: { document: { issue: null }, implement: { issue: null }, investigate: { issue: null }, review: { issue: null } },
    };
  };
  const count = sent.length;
  render();
  await waitFor(() => assert.equal(plus.disabled(global.composer), false));
  openRunDialog(global.composer);
  await user.selectOptions(await screen.findByLabelText("Task"), "file");
  await user.type(screen.getByLabelText("File path"), "plan.md");
  await user.type(screen.getByLabelText("Extra instructions"), "Keep this");
  global.pickerTest = { next: { providerId: 'pi', model: 'edited-model', reasoningLevel: 'high' }, onDisable() {} };
  await user.click(screen.getByText("Confirm model"));
  delete global.pickerTest;
  await send();
  await waitFor(() => assert.ok(checking));
  global.refreshSettings();
  await screen.findByText(/Could not refresh settings.*settings offline/);
  assert.ok(checking.aborted);
  validation.resolve();
  await user.click(screen.getByText("Retry"));
  assert.ok(disabled());
  await send();
  assert.equal(sent.length, count);
  assert.equal(global.composer.draft.text, "draft");
  retry.resolve();
  await waitFor(() => assert.ok(!disabled()));
  assert.equal(screen.getByLabelText("File path").value, "plan.md");
  assert.equal(screen.getByLabelText("Extra instructions").value, "Keep this");
  await send();
  await waitFor(() => assert.equal(sent.length, count + 1));
  assert.match(sent.at(-1), /provider=pi model=edited-model reasoning=high task=plan.md/);
  assert.equal(loads, 3);
  assert.equal(picks, 1);

  await waitFor(() => assert.equal(screen.queryByRole("dialog"), null));
  const empty = { text: "", mentions: [], attachments: [] };
  const beforeConversation = sent.length;
  const composer = global.composer = {
    ...global.composer, draft: empty, submittingBlockedReason: "Type a message first.",
    get text() { return this.draft.text; },
    get isEmpty() { return !this.text; },
  };
  for (const action of ["Cancel", "Escape", "replace", "submit"]) {
    composer.isSubmittingBlocked = true;
    openRunDialog(composer);
    assert.equal((await screen.findByLabelText("Task")).value, "conversation");
    await send();
    assert.match(composer.draft.text, /^\/delegate .*task=conversation/);
    // Render the plugin's own draft change before the editor becomes ready.
    require("react-dom").flushSync(() => root.render(require("react").createElement(RunDialogOverlay)));
    assert.ok(disabled());
    if (action === "Cancel") await user.click(screen.getByRole("button", { name: "Cancel" }));
    if (action === "Escape") await user.keyboard("{Escape}");
    if (action === "replace") openRunDialog(composer);
    composer.isSubmittingBlocked = false;
    if (action !== "submit") {
      await waitFor(() => assert.deepEqual(composer.draft, empty));
      assert.equal(sent.length, beforeConversation);
    }
    if (action === "replace") await user.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => assert.ok(!screen.queryByRole("dialog")));
  }
  assert.equal(sent.length, beforeConversation + 1);
  assert.equal(sent.at(-1), composer.draft.text);

  await t.test('manage, preview and select models through the real settings RPC', async t => {
    const { createFakePluginHost, makeThreadResponse } = await import('@get-bb/plugin-sdk/testing');
    const { default: plugin } = await import('../src/server.ts');
    const { within } = require('@testing-library/dom');
    const { bb, harness } = createFakePluginHost({ pluginId: 'delegate', sdk: {
      threads: {
        get: async () => makeThreadResponse({ id: 't', projectId: 'p', environmentId: 'e', providerId: 'pi' }),
        getPluginMetadata: async () => null,
        defaultExecutionOptions: async () => ({ model: 'astra', reasoningLevel: 'high' }),
      },
      providers: { models: async () => ({ providers: [{ id: 'pi', available: true }],
        models: [{ model: 'astra' }, { model: 'sol' }], selectedOnlyModels: [] }) },
    } });
    await plugin(bb);
    t.after(() => harness.lifecycle.dispose());
    global.rpc.call = (method, input) => harness.behavior.callRpc(method, input);
    const globalPage = () => root.render(require('react').createElement(GlobalSettingsSection));
    const click = async name => user.click(await screen.findByRole('button', { name }));
    const select = async (label, name) => user.selectOptions(await screen.findByLabelText(label), name);
    const read = () => global.rpc.call('settings_get', {});
    await global.rpc.call('settings_update', { level: 'global', set: { provider: 'pi', model: 'sol', reasoning: 'high' } });
    globalPage();
    await screen.findByText('Manage teams');
    assert.equal(screen.queryByLabelText('Team'), null);
    assert.equal(screen.queryByText('Default'), null);
    await click('Manage teams');
    assert.equal(screen.queryByText('Delete'), null);
    const nameInput = screen.getByLabelText('Team name');
    for (const [name, message] of [['-bad', /Start with a letter or number/], ['Inherit', /other than Inherit/],
      ['x'.repeat(81), /at most 80 characters/]]) {
      await user.type(nameInput, name);
      assert.match(screen.getByRole('alert').textContent, message);
      assert.ok(screen.getByText('Save as new team').disabled);
      assert.ok(screen.getByText('Rename').disabled);
      await user.clear(nameInput);
    }
    await user.type(nameInput, 'Economy');
    await click('Save as new team');
    await screen.findByLabelText('Team');
    const id = (await read()).teams[1].id;
    assert.equal(screen.getByLabelText('Team').value, 'default');
    assert.equal(screen.getByLabelText('Edit team').value, id);
    const manager = within(screen.getByRole('group', { name: 'Manage teams' }));
    await user.click(await manager.findByText('Reset'));
    await waitFor(() => assert.equal(manager.getAllByText("Supervisor's model").length, 4));
    assert.equal((await read()).values.model, 'sol');
    await user.type(screen.getByLabelText('Team name'), 'Budget');
    await click('Rename');
    await waitFor(() => assert.equal(screen.getByLabelText('Edit team').selectedOptions[0].text, 'Budget'));
    await click('Done');
    await select('Team', id);
    await waitFor(() => assert.equal(screen.getByLabelText('Team').value, id));
    composer.draft = empty;
    render();
    await waitFor(() => assert.equal(plus.disabled(composer), false));
    openRunDialog(composer);
    await select('Team', 'default');
    await screen.findByText('Confirm model');
    await click("Use the supervisor thread's own model");
    await select('Team', id);
    await screen.findByText('Reset');
    await select('Team', 'default');
    await screen.findByText('Reset');
    assert.equal(screen.queryByText('Confirm model'), null);
    await click('Reset');
    await screen.findByText('Confirm model');
    await click('Edit defaults for this project');
    const dialog = within(await screen.findByRole('dialog', { name: 'Delegate settings' }));
    await user.selectOptions(dialog.getByLabelText('Team'), 'default');
    await waitFor(() => assert.equal(dialog.getByLabelText('Team').value, 'default'));
    await user.click(await dialog.findByLabelText("Use the supervisor thread's own model"));
    await dialog.findByText('Reset');
    await user.keyboard('{Escape}');
    await waitFor(() => assert.equal(screen.queryByRole('dialog', { name: 'Delegate settings' }), null));
    await screen.findByText('Confirm model');
    await send();
    await waitFor(() => assert.equal(sent.at(-1), '/delegate team=Default task=conversation'));
    await waitFor(() => assert.equal(screen.queryByRole('dialog'), null));
    globalPage();
    await click('Manage teams');
    await click('Delete');
    assert.ok(screen.getByText('Confirm deletion').disabled);
    assert.ok(screen.getByText(/permanently clears all project and thread team selections. Role overrides are kept/));
    await select('Replacement', 'default');
    await click('Confirm deletion');
    await waitFor(() => assert.equal(screen.queryByLabelText('Team'), null));
    await click('Done');
    composer.draft = empty;
    render();
    await waitFor(() => assert.equal(plus.disabled(composer), false));
    openRunDialog(composer);
    await screen.findByLabelText('Kind');
    assert.equal(screen.queryByLabelText('Team'), null);
    assert.equal(screen.queryByText('Confirm model'), null);
    await send();
    await waitFor(() => assert.equal(sent.at(-1), '/delegate task=conversation'));
    await waitFor(() => assert.equal(screen.queryByRole('dialog'), null));
    const copy = await global.rpc.call('team_update', { action: 'save', name: 'Temporary' });
    composer.draft = empty;
    openRunDialog(composer);
    await select('Team', copy.id);
    await screen.findByText('Confirm model');
    await global.rpc.call('team_update', { action: 'delete', id: copy.id, confirm: true });
    global.refreshSettings();
    await screen.findByText('Clear selection');
    assert.ok(disabled());
    await click('Clear selection');
    assert.equal(screen.queryByLabelText('Team'), null);
    assert.equal(screen.queryByText('Confirm model'), null);
    await send();
    await waitFor(() => assert.equal(screen.queryByRole('dialog'), null));
    assert.equal(sent.at(-1), '/delegate task=conversation');

    // If the selected team survives, restore the project's supervisor choice
    // and reviewer warning, but retain a run-only Document override.
    await global.rpc.call('settings_update', { level: 'project', projectId: 'p', set: { reviewModel: 'invalid' } });
    const survivor = await global.rpc.call('team_update', { action: 'save', name: 'Survivor' });
    await global.rpc.call('team_update', { action: 'edit', id: survivor.id, unset: [], set: {
      documentProvider: 'pi', documentModel: 'sol', documentReasoning: 'high',
    } });
    composer.draft = empty;
    openRunDialog(composer);
    await select('Team', survivor.id);
    await waitFor(() => assert.equal(screen.getAllByText('Confirm model').length, 2));
    await user.click(screen.getAllByLabelText("Use the supervisor thread's own model")[1]);
    assert.equal(screen.queryByRole('alert'), null);
    await global.rpc.call('team_update', { action: 'delete', id: 'default', replacement: survivor.id, confirm: true });
    global.refreshSettings();
    await screen.findByText(/Choose a provider, model and reasoning level/);
    assert.equal(screen.queryByLabelText('Team'), null);
    assert.equal(screen.queryByText('Confirm model'), null);
    assert.ok(screen.getByText('Reset'));
    await global.rpc.call('team_update', { action: 'save', name: 'Another' });
    global.refreshSettings();
    assert.equal((await screen.findByLabelText('Team')).value, '');
    assert.equal(screen.queryByText('Confirm model'), null);
    await send();
    await waitFor(() => assert.equal(screen.queryByRole('dialog'), null));
    assert.equal(sent.at(-1), '/delegate documentProvider=same documentModel=same documentReasoning=same task=conversation');
  });
});
