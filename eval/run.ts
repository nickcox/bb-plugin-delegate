import { fork, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { parseArgs } from 'node:util';

const cases = ['responsive', 'model', 'tracker', 'group'];
const [mode, name, ...args] = process.argv.slice(2);
function usage(): never {
  console.error('sh eval/run.sh smoke|live responsive|model|tracker|group|all [--runs 1-3] [--parallel 1-9]');
  process.exit(2);
}
if (!['smoke', 'live'].includes(mode) || ![...cases, 'all'].includes(name)) usage();
const { values, tokens } = (() => {
  try {
    return parseArgs({ args, tokens: true, options: { runs: { type: 'string' }, parallel: { type: 'string' } } });
  } catch { usage(); }
})();
if (tokens.length !== Object.keys(values).length || !/^[1-3]$/.test(values.runs ?? '1')
  || !/^[1-9]$/.test(values.parallel ?? '3')) usage();
const queue = (name === 'all' ? cases : [name]).flatMap(scenario =>
  Array.from({ length: Number(values.runs ?? 1) }, (_, i) => ({ scenario, label: `${mode} ${scenario} #${i + 1}` })));
const active = new Set<ChildProcess>();
let cancelled = false, missed = false, inconclusive = false;
function cancel() {
  if (cancelled) return;
  cancelled = true;
  for (const worker of active) {
    worker.kill('SIGTERM');
    setTimeout(() => { if (active.has(worker)) worker.kill('SIGKILL'); }, 15000).unref();
  }
}
process.on('SIGINT', cancel).on('SIGTERM', cancel).on('SIGHUP', cancel);

async function next() {
  while (!cancelled && queue.length) {
    const { label, scenario } = queue.shift()!;
    let home: string | undefined;
    try {
      home = mkdtempSync(import.meta.dirname + '/.pi-');
      const worker = fork('session.ts', [scenario], { cwd: import.meta.dirname,
        env: { MODE: mode, HOME: home, TMPDIR: home, PI_CODING_AGENT_DIR: home, PATH: process.env.PATH,
          ACCOUNT: mode === 'live' ? process.env.ACCOUNT : undefined }, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
      active.add(worker);
      // Never forward SDK stdout, stderr or exception messages.
      const lines: string[] = [];
      let failed = false;
      worker.on('message', (message: { line: string; failed: boolean }) => {
        lines.push(message.line);
        failed ||= message.failed;
      });
      const timer = setTimeout(cancel, 220000);
      const code = await new Promise<number | null>(resolve => {
        worker.on('error', cancel).on('close', resolve);
      });
      clearTimeout(timer);
      active.delete(worker);
      const verdict = failed ? 'FAIL' : code === 0 ? 'PASS' : 'INCOMPLETE';
      console.log([`[${label}] ${verdict}`, ...lines].join('\n'));
      missed ||= verdict === 'FAIL';
      if (code === 21 && !failed) inconclusive = true;
      else if (code !== (failed ? 20 : 0)) cancel();
    } catch { console.error(`[${label}] INCOMPLETE launcher`); cancel(); }
    finally {
      try { if (home) rmSync(home, { recursive: true, force: true }); }
      catch { console.error(`[${label}] INCOMPLETE cleanup`); cancel(); }
    }
  }
}
await Promise.all(Array.from({ length: Number(values.parallel ?? 3) }, next));
process.exitCode = cancelled || inconclusive ? 2 : missed ? 1 : 0;
