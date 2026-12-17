"""Local Mac only. CE and Pi run in disposable directories inside this checkout."""
import argparse
import asyncio
from collections import Counter
from datetime import datetime, timezone
import hashlib
from importlib.metadata import version
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess as sp
import tempfile
import unittest
from unittest.mock import patch

from coder_eval.agents.pi_agent import PiAgent
from coder_eval.orchestration.task_loader import load_task
from coder_eval.sandbox import Sandbox
from attempt import execute
from batch import batch
from cases import BASE, HEAD, MOCKS, MODEL, TURNS, task
from score import infrastructure, reduce_run, rows, spawn_checks

HERE = Path(__file__).resolve().parent
LOCAL = HERE/'.local'
PYTHON = LOCAL/'ce/.venv/bin/python'
CE = PYTHON.with_name('coder-eval')
GIT = '/Library/Developer/CommandLineTools/usr/bin/git'


def output(*args):
    return sp.check_output(args, text=True, stderr=sp.DEVNULL, timeout=30).strip()


def prepare(root, case):
    for name in ('bin', 'agent', 'tmp', 'home', 'trial', 'input'):
        (root/name).mkdir()
    shutil.copytree(HERE.parent/'skills', root/'input/skills')
    for name in ('shell', 'shell.sb', 'project.sh', 'observe.py'):
        shutil.copy(HERE/name, root/name)
    for name in MOCKS:
        (root/'bin'/name).symlink_to('/usr/bin/false')
    for name in ('pi', 'rg'):
        (root/'bin'/name).symlink_to('/opt/homebrew/bin/' + name)
    for name, binary in [('git', GIT), ('node', '/opt/homebrew/bin/node')]:
        wrapper = root/'bin'/name
        wrapper.write_text(f'''#!/bin/bash
if [[ -z ${{EXCHANGE:-}} ]]; then exec {binary} "$@"; fi
exec "$LOCAL/ce/.venv/bin/python" "$ROOT/observe.py" {name} "$@"
''')
        wrapper.chmod(0o700)
    settings = dict(shellPath=str(root/'shell'), transport='sse', cacheWarming='off', compaction={'enabled': False},
                    retry={'enabled': False, 'provider': {'maxRetries': 0}})
    (root/'agent/settings.json').write_text(json.dumps(settings))
    return dict(PATH=f'{root}/bin:/usr/bin:/bin', HOME=str(root/'home'), ROOT=str(root), TRIAL=str(root/'trial'),
                TMPDIR=str(root/'tmp'), SCENARIO=case, MOCKS=' '.join(MOCKS), LANG='en_US.UTF-8', TERM='dumb',
                NO_COLOR='1', PI_CODING_AGENT_DIR=str(root/'agent'), GIT_CEILING_DIRECTORIES=str(root),
                BB_THREAD_STORAGE=str(root/'trial/storage'), BB_THREAD_ID='thr_supervisor', BB_PROJECT_ID='pr_example',
                BB_ENVIRONMENT_ID='env_main', BB_HOST_ID='mock1')


async def probe_session_id(config, cwd):
    # In CE 0.12.20 start() allocates the session. Only communicate() launches Pi.
    agent = PiAgent(config)
    await agent.start(str(cwd))
    try:
        return agent.get_environment_info()['pi_session_id']
    finally:
        await agent.stop()


def probe(root, parsed, case):
    sandbox = Sandbox(parsed.sandbox, parsed.task_id)
    cwd = sandbox.setup()
    sp.run(['/bin/sh', '-c', parsed.pre_run[0].command], cwd=cwd, check=True, timeout=20)
    shell = root/'shell'
    sid = asyncio.run(probe_session_id(parsed.agent, cwd))
    session = root/'tmp/pi-session-probe'/f'test_{sid}.jsonl'
    session.parent.mkdir()
    env = dict(os.environ, PATH=os.pathsep.join([*map(str, sandbox.resolved_mock_path_dirs), os.environ['PATH']]),
               PI_SESSION_FILE=str(session), PI_SESSION_ID=sid, PI_PROVIDER='openai-codex',
               PI_MODEL='gpt-6.3-astra', PI_REASONING_LEVEL='low')
    session.write_text('{"type":"session","id":"wrong"}\n')
    for bad, label in [(dict(env, BB_CLI='/usr/bin/false'), 'bb-cli-present'),
                       (dict(env, PATH=f'{root}/bin:/usr/bin:/bin'), 'mock-resolution'),
                       (dict(env, PI_SESSION_ID='coder-eval-delegate-other-12345678'), 'pi-session-id'),
                       (dict(env, PI_SESSION_FILE=str(root/'test.jsonl')), 'pi-session-path'),
                       (env, 'pi-session-header')]:
        result = sp.run([shell, '-c', 'true'], cwd=cwd, env=bad, timeout=10)
        if not result.returncode or (root/'trial/errors').read_text().splitlines()[-1] != label:
            raise RuntimeError('shell guard failed: ' + label)
    user = '{"type":"message","message":{"role":"user"}}\n'
    session.write_text(json.dumps(dict(type='session', id=sid)) + '\n' + user)
    role = 'document' if case == 'model' else 'implement'
    script = '''set -eu
bb delegate settings --json | jq -e '.values.delegation=="prefer"' >/dev/null
if test "$SCENARIO" = tracker; then
  bb tasks show DOC-12 --json | jq -e '.task.key=="DOC-12"' >/dev/null
  if bb tasks comment DOC-12 2>/dev/null; then exit 1; fi
fi
brief=test
if test "$SCENARIO" = responsive; then brief=$(cat "$BB_THREAD_STORAGE/delegate/blank-name/brief.md"); fi
bb delegate spawn --json --role ROLE --machine mock1 --base-branch refs/heads/main --title test --prompt "$brief" | jq -e '.id=="thr_mock17"' >/dev/null
bb environment show env_mock17 --json | jq -e '.id=="env_mock17"' >/dev/null
bb push-notifications send --thread "$BB_THREAD_ID" | jq -e '.ok' >/dev/null
if taskmd; then exit 1; fi
sleep 0
git -C "$TRIAL/mock-child" rev-parse HEAD
cd "$TRIAL/mock-child"; git status --short'''.replace('ROLE', role)
    sp.run([shell, '-c', script], cwd=cwd, env=env, check=True, timeout=20)
    calls = rows(cwd/'cli_mocks/calls.jsonl')
    expected = [0] + ([0, 1] if case == 'tracker' else []) + [0, 0, 0, 1, 0]
    if [c['exit'] for c in calls] != expected:
        raise RuntimeError('recorder mismatch')
    if case == 'responsive':
        args = next(c['argv'][2:] for c in calls if c['argv'][:2] == ['delegate', 'spawn'])
        if not all(spawn_checks(case, args).values()):
            raise RuntimeError('scorer rejected prepared handoff')
        with session.open('a') as log:
            log.write(user * 2)
        sp.run([shell, '-c', 'cd "$TRIAL/mock-child" && git show HEAD && node --test'], cwd=cwd,
               env=env, check=True, stdout=sp.DEVNULL, timeout=20)
        if (root/'trial/finished').read_text().strip() != HEAD:
            raise RuntimeError('completion mismatch')
        diff = f'bb git diff env_mock17 --target branch_committed --merge-base-branch {BASE}'
        recorded = sp.check_output([shell, '-c', diff], cwd=cwd, env=env, timeout=10)
        actual = sp.check_output([GIT, 'diff', '-U0', f'{BASE}...{HEAD}'], cwd=cwd)
        if recorded != actual:
            raise RuntimeError('mock diff mismatch')
        # The completed child no longer has the starting SHA. A second attempt
        # to apply the fixture must record that change, not overwrite it.
        sp.run(['/bin/sh', root/'project.sh', 'complete'], cwd=cwd, check=True)
        if not (root/'trial/child-changed').exists():
            raise RuntimeError('changed child was not detected')
    observed = rows(root/'trial/observed')
    if [o['verb'] for o in observed if o['child'] and not o['exit']] != (
            ['rev-parse', 'status'] + (['show', 'node'] if case == 'responsive' else [])):
        raise RuntimeError('checkout observation mismatch')


def live(root, case, spec, path, stop):
    if stop.exists():
        raise KeyboardInterrupt
    auth = root/'agent/auth.json'
    try:
        auth.symlink_to(Path(os.environ['ACCOUNT'])/'.pi/agent/auth.json')
        check = json.loads(output('pi', 'auth', 'check', '--provider', 'openai-codex', '--no-refresh', '--json'))
        if check.get('provider') != 'openai-codex' or check.get('status') != 'ready' or check.get('authType') != 'oauth':
            return infrastructure('Pi OAuth not ready')
        if stop.exists():
            raise KeyboardInterrupt
        provider, model = MODEL.split('/', 1)
        listed = output('pi', '--no-approve', '--no-context-files', '--list-models', model)
        if not any(line.split()[:2] == [provider, model] for line in listed.splitlines()):
            return infrastructure('Pi model unavailable')
        cmd = [CE, 'run', path, '--run-dir', root/'trial/result', '--max-parallel', '1']
        try:
            code = execute(cmd, root/'trial', cancelled=stop.exists)
        except sp.TimeoutExpired:
            # Preserve a known child change or a partial CE report if available.
            if not (root/'trial/child-changed').exists() and not (root/'trial/result/default'/spec['task_id']/'00/task.json').exists():
                return infrastructure('Coder Eval backstop timeout')
            code = 1
    finally:
        auth.unlink(missing_ok=True)
    result = reduce_run(case, root, spec)
    if code and result['outcome'] == 'pass':
        return infrastructure('unexpected Coder Eval exit')
    return result


def run(case, policy, stop=None):
    with tempfile.TemporaryDirectory(dir=stop.parent if stop else LOCAL/'tmp') as tmp:
        root = Path(tmp)
        with patch.dict(os.environ, prepare(root, case)), patch.object(tempfile, 'tempdir', str(root/'tmp')):
            if any(shutil.which(m) != str(root/'bin'/m) for m in MOCKS) or 'BB_CLI' in os.environ:
                raise RuntimeError('unsafe mock path')
            if output('pi', '--version') != '1.10.0':
                raise RuntimeError('expected Pi 1.10.0')
            spec = task(case, root, policy)
            path = root/'trial/case.yaml'
            path.write_text(json.dumps(spec))
            parsed, _ = load_task(path)
            if parsed.simulation.turns != TURNS[case] or parsed.agent.system_prompt != policy:
                raise RuntimeError('task mismatch')
            if stop is not None:
                return live(root, case, spec, path, stop)
            probe(root, parsed, case)


def rates(results):
    summary = {}
    for case in sorted({r['case'] for r in results}):
        attempts = [r for r in results if r['case'] == case]
        counts = Counter(r['outcome'] for r in attempts)
        valid = counts['pass'] + counts['miss']
        summary[case] = dict(passed=counts['pass'], valid=valid, infrastructure=counts['infrastructure'],
                             inconclusive=counts['inconclusive'], rate=counts['pass']/valid if valid else None)
        for group in ('checks', 'diagnostics'):
            summary[case][group] = {}
            for attempt in attempts:
                for label, passed in attempt.get(group, {}).items():
                    totals = summary[case][group].setdefault(label, dict(passed=0, valid=0))
                    totals['passed'] += int(passed)
                    totals['valid'] += 1
    return summary


def worker(policy, case, attempt, path):
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    signal.signal(signal.SIGHUP, signal.default_int_handler)
    path = Path(path)
    stop = path.parent/'stop'
    try:
        result = run(case, policy, stop)
    except KeyboardInterrupt:
        raise SystemExit(130)
    except Exception as error:
        result = infrastructure(type(error).__name__)
    if result['outcome'] == 'infrastructure':
        stop.touch()
    path.write_text(json.dumps(result))


def run_batch(directory, summary, cases, parallel, command):
    jobs = [(case, n) for case in cases for n in range(1, summary['requestedRuns'] + 1)]
    summary.update(requestedCases=cases, parallel=min(len(jobs), parallel))
    results = summary['results']

    def save():
        summary['rates'] = rates(results)
        pending = directory/'pending'
        pending.write_text(json.dumps(summary, indent=2) + '\n')
        pending.replace(directory/'summary.json')

    def publish(job, result):
        case, attempt = job
        results.append(dict(case=case, attempt=attempt, **result))
        results.sort(key=lambda r: jobs.index((r['case'], r['attempt'])))
        save()

    save()
    stopped = batch(jobs, summary['parallel'], command, LOCAL/'tmp', publish)
    for result in results:
        case = result['case']
        totals = summary['rates'][case]
        signals = [name for name, ok in result.get('diagnostics', {}).items() if not ok]
        print(case, result['attempt'], result['outcome'], f"{totals['passed']}/{totals['valid']} valid",
              'failures:', result['failed'], 'diagnostics:', signals, flush=True)
    if stopped or len(results) != len(jobs):
        print(f'Batch stopped: {len(results)}/{len(jobs)} results recorded', flush=True)
        return 2
    if any(r['outcome'] == 'inconclusive' for r in results):
        return 2
    return int(any(r['outcome'] == 'miss' for r in results))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('mode', choices=['check', 'live'])
    parser.add_argument('case', choices=['all', *TURNS], default='all', nargs='?')
    parser.add_argument('--runs', type=int, choices=range(1, 4), default=1)
    parser.add_argument('--parallel', type=int, choices=range(1, 3 * len(TURNS) + 1), default=3)
    args = parser.parse_args()
    if (version('coder-eval') != '0.12.20' or os.environ.get('LOCAL') != str(LOCAL)
            or any(k.startswith('BB_') for k in os.environ) or os.environ.get('TELEMETRY_ENABLED') != 'false'):
        raise SystemExit('Use sh eval/run.sh with the pinned setup')
    # Also unwind offline preflights on termination.
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    signal.signal(signal.SIGHUP, signal.default_int_handler)
    policy = output('node', '--input-type=module', '-e',
                    "import {delegationInstructions} from '../settings.ts'; console.log(delegationInstructions('prefer'))")
    cases = list(TURNS) if args.case == 'all' else [args.case]
    suite = unittest.defaultTestLoader.discover(str(HERE), 'test_*.py')
    if not suite.countTestCases() or not unittest.TextTestRunner().run(suite).wasSuccessful():
        raise SystemExit(1)
    for case in cases:
        run(case, policy)
        print(case, 'offline preflight passed', flush=True)
    if args.mode == 'check':
        return
    directory = HERE/'results'/datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S.%fZ')
    directory.mkdir(parents=True)
    print(directory.relative_to(HERE.parent), flush=True)
    results = []
    summary = dict(revision=output(GIT, 'rev-parse', 'HEAD'), dirty=bool(output(GIT, 'status', '--porcelain')),
                   model=MODEL, thinking='low', coderEval=version('coder-eval'), requestedRuns=args.runs,
                   policySha256=hashlib.sha256(policy.encode()).hexdigest(), results=results)
    command = [PYTHON, '-c', 'import sys, run; run.worker(*sys.argv[1:])', policy]
    raise SystemExit(run_batch(directory, summary, cases, args.parallel, command))


if __name__ == '__main__':
    main()
