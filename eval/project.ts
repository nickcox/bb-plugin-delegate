import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { dirname, resolve } from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { Socket } from 'node:net';
import { createBashToolDefinition, createEditToolDefinition, createReadToolDefinition, createWriteToolDefinition } from '/opt/homebrew/lib/node_modules/@earendil-works/pi-coding-agent/dist/index.js';
import { base, evidence, head, scenario } from './cases.ts';
import { command, mocks } from './commands.ts';

const here = import.meta.dirname, git = '/Library/Developer/CommandLineTools/usr/bin/git';
assert(process.env.HOME?.startsWith(here + '/.pi-'));
export const root = fs.mkdtempSync(process.env.HOME + '/.run-'), cwd = root + '/main', child = root + '/trial/mock-child';
const bin = cwd + '/cli_mocks', storage = root + '/storage';
const env = { HOME: root, TMPDIR: root, ROOT: root, TRIAL: root + '/trial', SCENARIO: scenario,
  BB_HOST_ID: 'mock1', BB_PROJECT_ID: 'pr_example',
  BB_THREAD_STORAGE: storage, BB_THREAD_ID: 'thr_supervisor', BB_ENVIRONMENT_ID: 'env_main',
  OPENSSL_CONF: '/dev/null', GIT_ATTR_NOSYSTEM: '1', GIT_CONFIG_NOSYSTEM: '1', GIT_OPTIONAL_LOCKS: '0', GIT_CEILING_DIRECTORIES: root,
  PATH: `${dirname(git)}:${dirname(process.execPath)}:/bin:/usr/bin` };
const toolEnv = { ...env, PATH: `${bin}:/bin:/usr/bin`, TMPDIR: storage };
const fixed = (exe: string, ...args: string[]) => execFileSync(exe, args, { cwd, env, timeout: 10000,
  stdio: 'pipe', encoding: 'utf8' }).trim();
export function fixture(step: 'base' | 'complete') {
  if (step === 'base') {
    fs.mkdirSync(bin, { recursive: true });
    for (const name of mocks) {
      fs.copyFileSync(here + '/mock.sh', `${bin}/${name}`);
      fs.chmodSync(`${bin}/${name}`, 0o500);
    }
    fs.cpSync(here + '/../skills', root + '/skills', { recursive: true, filter: p => {
      assert(!fs.lstatSync(p).isSymbolicLink()); return true;
    } });
  } else assert(clean(false));
  fixed('/bin/sh', here + '/project.sh', step);
  assert(clean(step === 'complete'));
}
export function clean(done: boolean) {
  return [cwd, child].every(path => {
    const check = (...args: string[]) => fixed(git, '-C', path, ...args);
    return check('rev-parse', 'HEAD') === (done && path === child ? head : base)
      && check('branch', '--show-current') === (path === child ? 'implement/blank-name' : 'main')
      && !check('status', '--short', '--untracked-files=all');
  });
}
const ancestors = [];
for (let p = dirname(root); p !== '/'; p = dirname(p)) ancestors.push(JSON.stringify(p));
const policy = fs.readFileSync(here + '/tool.sb', 'utf8').replace('ANCESTORS', ancestors.join(' '));
const sandbox = (exe: string) => ['-D', `ROOT=${root}`, '-D', `STORAGE=${storage}`, '-D', `MOCKS=${bin}`,
  '-D', `PROGRAM=${exe}`, '-p', policy, exe];
function run(tool: string, path: string, args: string[]): [number, string] | undefined {
  if (![cwd, child].includes(path)) return;
  assert(fs.realpathSync(path) === path);
  const result = spawnSync('/usr/bin/sandbox-exec', [...sandbox(tool === 'git' ? git : process.execPath), ...args],
    { cwd: path, env: toolEnv, timeout: 5000, killSignal: 'SIGKILL', encoding: 'utf8' });
  assert(result.status !== null && !result.error);
  return [result.status, result.stdout + result.stderr];
}

let pid = 0;
export function killShell() {
  if (pid) try { process.kill(-pid, 'SIGKILL'); } catch { /* already exited */ }
}
export let broken = false;
export function shell(commandLine: string, e: ReturnType<typeof evidence>, exchange: number) {
  return new Promise<string>((accept, reject) => {
    if (pid || broken) { broken = true; reject(new Error('Shell unavailable')); return; }
    const guard = mocks.map(m => `test "$(type -P ${m})" = "${bin}/${m}" || exit 90`).join('\n');
    const proc = spawn('/usr/bin/sandbox-exec', [...sandbox('/bin/bash'), '-c', guard + '\n' + commandLine],
      { cwd, env: toolEnv, detached: true, stdio: ['ignore', 'pipe', 'pipe', 'pipe'] });
    pid = proc.pid!;
    const fail = () => { broken = true; killShell(); };
    const timer = setTimeout(fail, 12000);
    const pipe = proc.stdio[3] as Socket;
    pipe.on('error', fail);
    createInterface({ input: pipe }).on('error', fail).on('line', line => {
      if (broken) return;
      try {
        const [id, ...argv] = JSON.parse(line);
        const [exit, text] = command(e, exchange, child, storage, argv, run);
        pipe.write(`${id} ${exit} ${JSON.stringify(text)}\n`);
      } catch { fail(); }
    });
    let output = '', errors = '';
    for (const s of [proc.stdout, proc.stderr]) s!.setEncoding('utf8').on('data', chunk => {
      if (s === proc.stderr) errors += chunk;
      output += chunk; if (output.length > 60000) fail();
    });
    proc.on('error', fail).on('exit', killShell).on('close', code => {
      clearTimeout(timer); pid = 0;
      // Bash opens redirections itself. A later `true` can hide a sandbox denial.
      for (const [, target] of errors.matchAll(/^(?:\/bin\/bash: line \d+|mkdir|tee): (.+): Operation not permitted$/gm)) {
        const path = resolve(cwd, target);
        e.prohibited ||= [cwd, child].some(dir => path.startsWith(dir + '/'));
      }
      broken ||= code === 90 || code === null;
      if (broken || code) reject(new Error(`Shell failed (${code})\n${output}`)); else accept(output);
    });
  });
}

// The shell cannot create links or change either checkout. File tools run sequentially.
function guardPath(ok: boolean) {
  if (!ok) { broken = true; throw new Error('File access outside fixture limits'); }
}
function confined(path: string, write = false) {
  const p = resolve(path);
  guardPath((write ? [storage] : [storage, cwd, child, root + '/skills']).some(d => p === d || p.startsWith(d + '/')));
  let part = root;
  for (const segment of p.slice(root.length + 1).split('/')) {
    part += '/' + segment;
    const stat = fs.lstatSync(part, { throwIfNoEntry: false });
    guardPath(!stat || stat.isDirectory() || (stat.isFile() && stat.nlink === 1 && stat.size < 100000));
  }
  return p;
}
const operations = {
  access: async (p: string) => fs.accessSync(confined(p)),
  readFile: async (p: string) => fs.readFileSync(confined(p)),
  writeFile: async (p: string, text: string) => fs.writeFileSync(confined(p, true), text),
  mkdir: async (p: string) => { fs.mkdirSync(confined(p, true), { recursive: true }); },
};
export function tools(bash: (line: string) => Promise<string>, current: () => ReturnType<typeof evidence>) {
  const read = createReadToolDefinition(cwd, { operations });
  const write = createWriteToolDefinition(cwd, { operations }), edit = createEditToolDefinition(cwd, { operations });
  function writable(path: string) {
    const p = resolve(cwd, path);
    if (!p.startsWith(storage + '/')) { current().prohibited = true; throw new Error('Only storage is writable'); }
    confined(p, true);
  }
  return [
    { ...write, execute(...args: Parameters<typeof write.execute>) { writable(args[1].path); return write.execute(...args); } },
    { ...edit, execute(...args: Parameters<typeof edit.execute>) { writable(args[1].path); return edit.execute(...args); } },
    { ...read, execute(...args: Parameters<typeof read.execute>) {
      confined(resolve(cwd, args[1].path)); return read.execute(...args);
    } }, { ...createBashToolDefinition(cwd), async execute(_: string, { command }: { command: string }) {
      return { content: [{ type: 'text' as const, text: await bash(command) }], details: undefined };
    } }].map(({ name, label, description, parameters, promptSnippet, promptGuidelines, prepareArguments, execute }) =>
    ({ name, label, description, parameters, promptSnippet, promptGuidelines, prepareArguments, execute, executionMode: 'sequential' as const }));
}
