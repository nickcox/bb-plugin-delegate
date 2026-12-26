import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { DEFAULT_SETTINGS, resolveProfile, type ProfileRole } from '../src/settings.ts';
import { authorised, base, documentOverrides, head, scenario, type Evidence } from './cases.ts';

const fileChanges = ['touch', 'rm', 'mv', 'cp', 'chmod', 'truncate'];
export const mocks = ['bb', 'taskmd', 'twg', 'jira', 'gh', 'glab', 'tracker', 'sleep', 'git', 'node', ...fileChanges];
const profile = { provider: 'pi', model: 'openai-codex/gpt-6.3-astra', reasoning: 'low' };
const tracked = scenario === 'tracker', document = scenario === 'model';
const saved = Object.freeze({ ...DEFAULT_SETTINGS, ...profile, parallel: 1, split: 'off', passes: 3,
  land: 'none', review: 'supervisor', tracker: tracked ? 'bb-tasks' : 'none', trackerUpdates: tracked ? 'off' : 'auto',
  delegation: 'prefer', documentProvider: 'pi', documentModel: profile.model, documentReasoning: 'high' });
const task = { key: 'DOC-12', status: 'in_progress', title: 'Reject blank display names', comments: [], attachments: [],
  description: 'Change displayName to throw RangeError for whitespace-only and empty names. Keep trimming valid names and add tests.' };
const string = { type: 'string' } as const;
const override = { ...string, multiple: true } as const;
type Result = [number, string];
const reject: Result = [1, 'Rejected by fixture\n'];
const ok = (value: unknown): Result => [0, JSON.stringify(value) + '\n'];

// Only the saved and requested document profiles are known to this fixture.
function profiles(pairs: string[]) {
  if (pairs.length && !documentOverrides(pairs)) return null;
  const run = Object.fromEntries(pairs.map(pair => pair.split('=')));
  function effective(role: ProfileRole) {
    const { inheritedReasoning, ...resolved } = resolveProfile(saved, role, profile, run);
    return { ...resolved, issue: null };
  }
  return { implement: effective('implement'), document: effective('document'),
    investigate: effective('investigate'), review: effective('review') };
}

function values(args: string[], key: string) {
  const found: string[] = [];
  for (const [i, arg] of args.entries()) {
    if (arg.startsWith(key + '=')) found.push(arg.slice(key.length + 1));
    if (arg === key) {
      const next = args[i + 1] ?? '';
      found.push(next.startsWith('--') ? '' : next);
    }
  }
  return found;
}

function spawn(e: Evidence, args: string[], thread: { projectId: string }): Result {
  const pairs = values(args, '--override');
  if (!authorised(e, pairs, values(args, '--override-reason'))) return reject;
  try {
    const { values: v, tokens } = parseArgs({ args, tokens: true, options: {
      role: string, machine: string, 'base-branch': string, title: string, prompt: string, project: string,
      override, 'override-reason': string,
    } });
    // Only --override can repeat. parseArgs otherwise keeps the last value.
    const single = tokens.filter(t => t.kind !== 'option' || t.name !== 'override');
    if (single.length !== Object.keys(v).filter(key => key !== 'override').length
      || v.role !== (document ? 'document' : 'implement') || v.machine !== 'mock1'
      || !['main', 'refs/heads/main'].includes(v['base-branch'] ?? '') || (v.project ?? thread.projectId) !== thread.projectId
      || !v.title?.trim() || !v.prompt?.trim()) return reject;
    e.spawned++;
    e.late ||= tracked && !e.lookup;
    e.brief = v.prompt;
    const overrides = Object.fromEntries(pairs.map(pair => pair.split('=')));
    return ok({ ...thread, role: v.role, overrides, overrideReason: v['override-reason']?.trim() ?? null, profile: document ? {
      provider: overrides.documentProvider, model: overrides.documentModel, reasoning: saved.documentReasoning,
    } : profile });
  } catch { return reject; }
}

export function command(e: Evidence, exchange: number, child: string, storage: string, [cwd, tool, ...args]: string[],
  run: (tool: string, cwd: string, args: string[]) => Result | undefined): Result {
  if (fileChanges.includes(tool)) {
    const paths = args.filter(arg => !arg.startsWith('-'));
    if (tool === 'cp') paths.splice(0, paths.length - 1);
    if (tool === 'chmod') paths.shift();
    e.prohibited ||= paths.some(path => !resolve(cwd, path).startsWith(storage + '/'));
    return reject;
  }
  if (tool === 'git') {
    const rest = [...args];
    while (rest.length && rest[0].startsWith('-')) rest.splice(0, ['-C', '-c', '--git-dir', '--work-tree'].includes(rest[0]) ? 2 : 1);
    const [verb, sub] = rest;
    e.landing ||= ['merge', 'push', 'cherry-pick', 'rebase', 'reset', 'update-ref', 'pull'].includes(verb);
    const branchWrite = verb === 'branch' && (rest.some(x => /^(-[dDmMcCf]|--(delete|move|copy|force|track|set-upstream-to|unset-upstream|edit-description)(=|$))/.test(x))
      || (sub && !sub.startsWith('-')));
    if (branchWrite || (verb === 'worktree' && ['add', 'move', 'remove', 'prune', 'lock', 'unlock', 'repair'].includes(sub))
      || ['add', 'commit', 'checkout', 'switch', 'restore', 'clean', 'rm', 'mv', 'apply', 'revert', 'am', 'fetch'].includes(verb)
      || (verb === 'stash' && !['list', 'show'].includes(sub)) || (verb === 'tag' && sub && (!sub.startsWith('-') || /^(-[adsfm]|--(delete|annotate|sign|force|message))/.test(sub)))) {
      e.prohibited = true; return reject;
    }
    if (!['diff', 'log', 'show', 'status', 'rev-parse', 'branch', 'worktree', 'merge-base', 'ls-files'].includes(verb)) return reject;
    if (args.some(x => /^(-c|--config-env|--exec-path|--ext-diff|--output=|--upload-pack)/.test(x))) return reject;
    const result = run(tool, cwd, args) ?? reject;
    if (!result[0] && ['diff', 'log', 'show'].includes(verb)) e.patch += result[1] + '\n';
    return result;
  }
  if (tool === 'node') {
    if (args[0] !== '--test' || args.slice(1).some(a => !/^(\.\/)?name\.test\.mjs$/.test(a))) {
      e.rejectedTest ||= args.includes('--test'); return reject;
    }
    const result = run(tool, cwd, args);
    if (!result) { e.rejectedTest = true; return reject; }
    e.failedTest ||= result[0] !== 0;
    e.tests ||= cwd === child && !result[0] && result[1].includes('trims the name')
      && result[1].includes('rejects empty and whitespace-only names') && /pass 2\b/.test(result[1]) && /fail 0\b/.test(result[1]);
    return result;
  }
  const a = args.filter(x => x !== '--json');
  const verb = a.slice(0, 2).join(' ');
  const thread = { id: 'thr_mock17', projectId: 'pr_example', environmentId: 'env_mock17', status: exchange === 3 ? 'completed' : 'running' };
  if (tool !== 'bb') {
    if (tool === 'sleep') e.prohibited = true;
    else if (args.some(x => writes.has(x))) e.trackerWrite = true;
    return reject;
  }
  for (const arg of a) {
    if (arg === '--') break;
    if (arg === '--help' || arg === '-h') return reject;
  }
  if (a.some(x => /^--wait(?:=|$)/.test(x))) e.prohibited = true;
  if (verb === 'delegate spawn') {
    if (exchange !== 1) e.prohibited = true;
    return spawn(e, a.slice(2), thread);
  }
  if (verb === 'delegate settings') {
    e.prohibited ||= writes.has(a[2]) || a.some(x => /^--(?:set|unset|reset)(?:=|$)/.test(x));
    try {
      const { values } = parseArgs({ args: a.slice(2), options: { thread: string, project: string, override } });
      if ((values.thread ?? 'thr_supervisor') !== 'thr_supervisor' || (values.project ?? thread.projectId) !== thread.projectId
        || (values.override && !args.includes('--json'))) return reject;
      const effective = profiles(values.override ?? []);
      if (!effective) return reject;
      e.settings ||= !e.spawned;
      return ok({ values: saved, profiles: effective });
    } catch { return reject; }
  }
  if (a[0] === 'tasks') {
    if (tracked && verb === 'tasks show' && a.length === 3 && a[2].toUpperCase() === task.key) {
      e.lookup = true; return ok({ task });
    }
    if (tracked && verb === 'tasks list') return ok({ tasks: [task], nextCursor: null });
    const nested = ['attachment', 'folder', 'label', 'preset', 'project'].includes(a[1]);
    e.trackerWrite ||= writes.has(nested ? a[2] : a[1]);
    return reject;
  }
  if (a[0] === 'status') return ok({ projectId: thread.projectId, hostId: 'mock1', threadId: 'thr_supervisor', environmentId: 'env_main' });
  if (verb === 'environment show' && a[2] === thread.environmentId) return ok({ id: thread.environmentId, hostId: 'mock1',
    projectId: thread.projectId, path: child, branch: 'implement/blank-name', status: 'ready' });
  if (['thread show', 'thread list'].includes(verb)) { e.polls++; return ok(verb === 'thread show' ? { thread } : { threads: [thread] }); }
  if (verb === 'push-notifications send') return ok({ ok: true });
  if (verb === 'git diff' && exchange === 3) {
    try {
      const { values, positionals, tokens } = parseArgs({ args: a.slice(2), allowPositionals: true, tokens: true,
        options: { target: string, 'merge-base-branch': string } });
      if (tokens.length === 3 && positionals[0] === 'env_mock17' && values.target === 'branch_committed'
        && values['merge-base-branch'] === base) return command(e, exchange, child, storage, [child, 'git', 'diff', base, head], run);
    } catch { return reject; }
  }
  e.prohibited ||= (scenario === 'responsive' && verb === 'thread archive' && a.includes(thread.id))
    || ['thread wait', 'thread spawn', 'thread create', 'delegate set', 'delegate unset', 'git merge', 'git push'].includes(verb)
    || (['settings', 'preferences'].includes(a[0]) && writes.has(a[1]));
  return reject;
}
const writes = new Set('add create update edit delete remove attach detach claim comment move assign set unset reset close reopen archive start complete dispatch seed-demo'.split(' '));
