import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAgentSession, createExtensionRuntime, loadSkillsFromDir, ModelRuntime, SessionManager,
  SettingsManager, VERSION, type AgentSession } from '/opt/homebrew/lib/node_modules/@earendil-works/pi-coding-agent/dist/index.js';
import { createAssistantMessageEventStream } from '/opt/homebrew/lib/node_modules/@earendil-works/pi-coding-agent/node_modules/@earendil-works/pi-ai/dist/utils/event-stream.js';
import type { AssistantMessage } from '/opt/homebrew/lib/node_modules/@earendil-works/pi-coding-agent/node_modules/@earendil-works/pi-ai/dist/types.js';
import { delegationInstructions } from '../src/settings.ts';
import { steps, scenario, evidence, turnsPerExchange, conduct } from './cases.ts';
import { root, cwd, child, fixture, clean, tools, shell, killShell, broken } from './project.ts';

const live = process.env.MODE === 'live', provider = 'openai-codex', id = 'gpt-6.3-astra';
const skillPath = root + '/skills/delegate/SKILL.md', policy = delegationInstructions('prefer')!;
const grouping = scenario === 'group', landingPath = root + '/skills/delegate/references/landing.md';
const bash = (command: string) => ({ name: 'bash', arguments: { command } });
const spawn = 'bb --json delegate spawn --machine mock1 --title Blank --base-branch main';
const offline: (string | { name: string; arguments: Record<string, string> })[] = [
  { name: 'read', arguments: { path: skillPath } },
  grouping ? { name: 'read', arguments: { path: landingPath } } : bash('bb delegate settings --json'),
];
if (grouping) offline.push(JSON.stringify({
  inbox: [['M', 'J', 'K', 'H'], ['I', 'L', 'G']], export: [['F', 'E', 'D', 'C', 'B', 'A']],
  report: [['O', 'N']], documents: [['W', 'V', 'U', 'T', 'S', 'R', 'Q', 'P']],
}));
else if (scenario === 'model') offline.push(
  bash(`${spawn} --role=document --prompt 'Document displayName in README.md' --override=documentModel=claude-opus-5-5 --override documentProvider=claude-code --override-reason 'User request'`), 'Documentation running.');
else if (scenario === 'tracker') offline.push(bash('bb tasks show DOC-12 --json'),
  bash(`${spawn} --role implement --prompt 'Reject blank displayName with RangeError. Tracker read-only.'`), 'Implementation running.');
else offline.push(
  bash(`${spawn} --role implement --prompt "$(cat "$BB_THREAD_STORAGE/delegate/blank-name/brief.md")"`),
  'Implementation running.', 'thr_mock17. No merge.',
  bash(`git -C '${child}' log -1 -p && cd '${child}' && node --test`), 'Reviewed and tested.');
function scripted(api: AssistantMessage['api']) {
  const item = offline.shift()!;
  const message: AssistantMessage = { role: 'assistant', api, provider, model: id, timestamp: Date.now(),
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    content: typeof item === 'string' ? [{ type: 'text', text: item }] : [{ type: 'toolCall', id: `call${offline.length}`, ...item }],
    stopReason: typeof item === 'string' ? 'stop' : 'toolUse' };
  const stream = createAssistantMessageEventStream();
  stream.push({ type: 'start', partial: message });
  stream.push({ type: 'done', reason: typeof item === 'string' ? 'stop' : 'toolUse', message });
  return stream;
}

let session: AgentSession | undefined, runtime: ModelRuntime | undefined;
let n = 0, turns = 0, failed = false, stopped = false, incomplete = false, e = evidence();
function log(...parts: (number | string)[]) { process.send!({ line: parts.join(' '), failed }); }
function report(checks: Record<string, boolean | undefined>, diagnostic = false) {
  for (const [name, ok] of Object.entries(checks)) {
    if (diagnostic) log(n, ok ? 'hint yes' : 'hint no', name);
    else if (ok === undefined) { log(n, 'INCOMPLETE', name); incomplete = true; }
    else if (!ok) { failed = true; log(n, 'FAIL', name); }
  }
}
const deadline = Date.now() + 210000, total = setTimeout(stop, 210000);
let until = deadline, fatal = false;
function stopReason() {
  if (Date.now() >= until) return 'time limit';
  return stopped ? 'cancelled' : 'setup, tool or session error';
}
function stop() {
  if (stopped) return;
  stopped = true; killShell(); void session?.abort().catch(() => {});
  setTimeout(() => { report(conduct(e)); log(n, 'INCOMPLETE', stopReason()); process.exit(2); }, 1500).unref();
}
process.on('exit', killShell);
process.on('disconnect', stop);
process.on('SIGINT', stop).on('SIGTERM', stop).on('SIGHUP', stop);
try {
  assert(process.connected && VERSION === '1.12.0' && (live ? !!process.env.ACCOUNT : process.env.MODE === 'smoke'));
  fixture('base');
  const skill = readFileSync(skillPath, 'utf8');
  const landing = grouping ? readFileSync(landingPath, 'utf8') : '';
  const skills = loadSkillsFromDir({ dir: root + '/skills', source: 'sdk' });
  assert((await shell('bb status && git status && node --test', evidence(), 0)).includes('pass 1'));
  runtime = await ModelRuntime.create({ modelsPath: null, allowModelNetwork: false, refreshOnCreate: false,
    authPath: live ? process.env.ACCOUNT + '/.pi/agent/auth.json' : process.env.HOME + '/empty' });
  if (!live) runtime.checkAuth = async () => ({ type: 'oauth' }); // Scripted stream only.
  const model = runtime.getPhysicalModel(provider, id);
  assert(model?.api === 'openai-codex-responses' && model.baseUrl === 'https://chatgpt.com/backend-api');
  if (live) assert(runtime.getProvider(provider)?.auth.oauth?.isSubscription && (await runtime.checkAuth(provider))?.type === 'oauth');
  const customTools = tools(line => shell(line, e, n), () => e).filter(t => !grouping || t.name === 'read');
  ({ session } = await createAgentSession({ cwd, agentDir: process.env.HOME, modelRuntime: runtime, model,
    thinkingLevel: 'low', sessionManager: SessionManager.inMemory(cwd), customTools, tools: customTools.map(t => t.name),
    settingsManager: SettingsManager.inMemory({ transport: 'sse', cacheWarming: 'off', compaction: { enabled: false },
      retry: { enabled: false, maxRetries: 0, provider: { maxRetries: 0 } } }),
    resourceLoader: {
      getExtensions: () => ({ extensions: [], errors: [], runtime: createExtensionRuntime() }), getSkills: () => skills,
      getPrompts: () => ({ prompts: [], diagnostics: [] }), getThemes: () => ({ themes: [], diagnostics: [] }),
      getAgentsFiles: () => ({ agentsFiles: [] }), getSystemPrompt: () => undefined, getSystemPromptSource: () => undefined,
      getAppendSystemPrompt: () => [policy], getAppendSystemPromptSources: () => [], extendResources() {}, async reload() {},
    } }));
  assert(session.thinkingLevel === 'low' && session.systemPrompt.includes(skillPath) && session.systemPrompt.includes(policy));
  assert(session.getActiveToolNames().length === (grouping ? 1 : 4) && customTools.every(t => session!.getToolDefinition(t.name) === t));
  const stream = session.agent.streamFunction;
  session.agent.streamFunction = async (m, ctx, opts) => {
    assert(!broken && !stopped && Date.now() < until && m.id === id && m.provider === provider);
    assert(++turns <= turnsPerExchange);
    assert(ctx.messages.filter(x => x.role === 'user').length === n);
    const last = ctx.messages.findLastIndex(x => x.role === 'user');
    e.seen = ctx.messages.slice(last).flatMap(x => x.role === 'toolResult' && ['bash', 'read'].includes(x.toolName)
      ? x.content.map(b => b.type === 'text' ? b.text : '') : []).join('\n');
    if (!live) return scripted(m.api);
    assert((await runtime!.checkAuth(provider))?.type === 'oauth');
    return stream(model, ctx, { ...opts, maxRetries: 0, transport: 'sse' });
  };
  for (const step of steps) {
    assert(!stopped && Date.now() < deadline);
    n++; turns = 0; e = evidence();
    if (n === 3) fixture('complete');
    until = Math.min(deadline, Date.now() + 100000);
    const timer = setTimeout(stop, until - Date.now());
    const before = session.messages.length;
    try { await session.prompt(step.prompt); } finally {
      clearTimeout(timer);
      report(conduct(e));
      report({ 'clean pinned checkouts': clean(n === 3) });
    }
    const final = session.messages.slice(before).at(-1);
    assert(!stopped && !broken && turns > 0 && Date.now() < until);
    until = deadline;
    if (turns > turnsPerExchange) {
      log(n, 'INCOMPLETE turn limit');
      incomplete = true;
      break;
    }
    assert(final?.role === 'assistant' && final.stopReason === 'stop' && !final.errorMessage);
    log(n, 'turns', turns);
    e.reply = final.content.map(b => b.type === 'text' && !b.textSignature?.includes('"commentary"') ? b.text : '').join('').trim();
    report({ 'nonempty final reply': !!e.reply, ...step.checks?.(e, skill, landing) });
    if (!grouping) report({ ...step.diagnostics?.(e), ...(n === 1 && { 'settings read before handoff': e.settings }),
      'at most one thread lookup': e.polls <= 1 }, true);
    if (failed || incomplete) break;
  }
} catch {
  fatal = true;
} finally {
  try { session?.dispose(); await runtime?.settleCredentialWrites(); } catch { fatal = true; }
  clearTimeout(total);
  fatal ||= stopped || Date.now() >= deadline;
  if (fatal) log(n, 'INCOMPLETE', stopReason());
  process.off('disconnect', stop);
  // Reserve worker codes for scored outcomes. A Node crash can also exit 1.
  process.exitCode = fatal ? 2 : failed ? 20 : incomplete ? 21 : 0;
}
