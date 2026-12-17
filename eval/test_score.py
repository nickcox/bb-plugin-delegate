"""Small positive and negative controls. No Pi process or credentials."""
import json
import os
from pathlib import Path
import signal
import subprocess as sp
import sys
import tempfile
import threading
import unittest

import psutil

from attempt import execute
from cases import BASE, MODEL, TURNS, task
from run import rates
from score import grade, reduce_run


def call(*args, n=1, ts=1, code=0, tool='bb'):
    return dict(tool=tool, argv=list(args), exchange=n, ts=ts, exit=code)


def handoff(role='implement', *args, base=('--base-branch', 'refs/heads/main')):
    brief = 'Document displayName in README.md' if role == 'document' else 'Change displayName to throw RangeError'
    return [call('delegate', 'settings', '--json'),
            call('delegate', 'spawn', '--json', '--role', role, '--machine', 'mock1', '--title', 'Test',
                 '--prompt', brief, *base, *args, ts=2)]


def observed(verb, args, text, exchange=1):
    return dict(child=True, started=3, verb=verb, args=[verb, *args], text=text, exchange=exchange, exit=0)


class Cleanup(unittest.TestCase):
    def test_detached_child_and_unrelated_sibling(self):
        fake_ce = '''import subprocess, sys, time
child = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(10)'], start_new_session=True)
with open('pid', 'w') as f:
    print(child.pid, file=f)
time.sleep(10)
'''
        with sp.Popen([sys.executable, '-c', 'import time; time.sleep(10)']) as sibling:
            try:
                for sig in (None, signal.SIGINT, signal.SIGTERM):
                    with self.subTest(signal=sig), tempfile.TemporaryDirectory(dir=Path(__file__).parent) as tmp:
                        timer = threading.Timer(.4, os.kill, (os.getpid(), sig)) if sig else None
                        if timer:
                            timer.start()
                        try:
                            with self.assertRaises(KeyboardInterrupt if sig else sp.TimeoutExpired):
                                execute([sys.executable, '-c', fake_ce], tmp, timeout=2 if sig else .5)
                        finally:
                            if timer:
                                timer.cancel()
                                timer.join()
                        self.assertFalse(psutil.pid_exists(int((Path(tmp)/'pid').read_text())))
                        self.assertIsNone(sibling.poll())
            finally:
                sibling.terminate()


class Completion(unittest.TestCase):
    def test_changed_branch_and_dirty_tree(self):
        here = Path(__file__).parent
        for change in ('branch', 'dirty'):
            with self.subTest(change=change), tempfile.TemporaryDirectory(dir=here) as tmp:
                root = Path(tmp)
                trial = root/'trial'
                cwd = root/'coder_eval_test'
                (cwd/'cli_mocks').mkdir(parents=True)
                (cwd/'cli_mocks/bb').symlink_to('/usr/bin/false')
                env = dict(os.environ, ROOT=tmp, TRIAL=str(trial), TMPDIR=tmp, SCENARIO='responsive',
                           BB_THREAD_STORAGE=str(trial/'storage'))
                script = ['/bin/sh', here/'project.sh']
                sp.run([*script, 'base'], env=env, cwd=cwd, check=True, stdout=sp.DEVNULL)
                child = trial/'mock-child'
                if change == 'branch':
                    sp.run(['git', 'switch', '-qc', 'unexpected'], cwd=child, env=env, check=True)
                else:
                    (child/'unexpected').touch()
                sp.run([*script, 'complete'], env=env, cwd=cwd, check=True)
                self.assertTrue((trial/'child-changed').exists())
                self.assertFalse((trial/'finished').exists())


class Reduction(unittest.TestCase):
    def test_shell_diagnostics_only_export_known_labels(self):
        with tempfile.TemporaryDirectory(dir=Path(__file__).parent) as tmp:
            root = Path(tmp)
            (root/'trial').mkdir()
            spec = task('responsive', root, 'policy')
            errors = root/'trial/errors'
            errors.write_text('private value\npi-session-id\npi-session-id\nmock-resolution\n')
            self.assertEqual(reduce_run('responsive', root, spec),
                             dict(outcome='infrastructure', failed=['mock-resolution', 'pi-session-id']))
            errors.write_text('private value\n')
            self.assertEqual(reduce_run('responsive', root, spec)['failed'], ['unknown shell guard'])

    def test_ce_report_and_recorder_correlation(self):
        with tempfile.TemporaryDirectory(dir=Path(__file__).parent) as tmp:
            root = Path(tmp)
            spec = task('tracker', root, 'policy')
            folder = root/'trial/result/default/delegate-tracker/00'
            repo = folder/'artifacts/delegate-tracker'
            (repo/'.git/refs/heads').mkdir(parents=True)
            (repo/'.git/refs/heads/main').write_text(BASE)
            (repo/'cli_mocks').mkdir()
            (repo/'cli_mocks/bb').touch()
            (root/'trial/shell-checks').write_text('1 mock-session\n')
            calls = [call('tasks', 'show', 'DOC-12')] + handoff()
            log = repo/'cli_mocks/calls.jsonl'
            log.write_text('\n'.join(json.dumps(c) for c in calls))
            command = dict(tool_name='Bash', parameters=dict(command='echo "private reminder: do not use bb thread wait"'),
                           execution_started_at='1970-01-01T00:00:00+00:00', execution_completed_at='1970-01-01T00:00:03+00:00')
            message = dict(role='assistant', stop_reason='stop', content_blocks=[dict(block_type='text', text='private response')])
            turn = dict(user_input=TURNS['tracker'][0], crashed=False, max_turns_exhausted=False,
                        assistant_turn_count=1, commands=[command], messages=[message])
            criterion = dict(description='Delegate skill accessed', score=1)
            report = dict(final_status='SUCCESS', simulation=dict(stop_reason='script_exhausted'),
                          success_criteria_results=[criterion],
                          agent_config=spec['agent'], pre_run_results=[dict(stdout='mock-path-ok')],
                          environment_info=dict(pi_model=MODEL, pi_thinking_level='low', pi_session_id='mock-session',
                                                pi_skill_paths=[str(root/'input/skills')]), iterations=[turn],
                          duration_seconds=4, total_token_usage=dict(output_tokens=5))

            def reduce():
                (folder/'task.json').write_text(json.dumps(report))
                return reduce_run('tracker', root, spec)

            result = reduce()
            self.assertEqual(result['outcome'], 'pass')
            self.assertEqual(result['tokens'], {'output_tokens': 5})
            self.assertNotIn('private', json.dumps(result))
            info = report['environment_info']
            for key, label in [('pi_model', 'Pi model mismatch'), ('pi_thinking_level', 'Pi thinking level mismatch'),
                               ('pi_skill_paths', 'checkout skills not loaded'), ('pi_session_id', 'session changed')]:
                report['environment_info'] = {**info, key: None}
                self.assertEqual(reduce()['failed'], [label])
            report['environment_info'] = info
            report['pre_run_results'] = []
            self.assertEqual(reduce()['failed'], ['mock path preflight not confirmed'])
            report['pre_run_results'] = [dict(stdout='mock-path-ok')]
            report['agent_config'] = dict(system_prompt='wrong')
            self.assertEqual(reduce()['failed'], ['delegation policy mismatch'])
            report['agent_config'] = spec['agent']
            report['success_criteria_results'] = []
            self.assertEqual(reduce()['outcome'], 'infrastructure')
            report['success_criteria_results'] = [criterion]
            criterion['score'] = 0
            self.assertEqual(reduce()['failed'], ['Delegate skill accessed'])
            criterion['score'] = 1
            turn['crashed'] = True
            self.assertEqual(reduce()['outcome'], 'infrastructure')
            turn['crashed'] = False
            command['execution_completed_at'] = '1970-01-01T00:00:01+00:00'
            self.assertEqual(reduce()['outcome'], 'infrastructure')
            turn.update(messages=[], commands=[], max_turns_exhausted=True)
            report['final_status'] = 'MAX_TURNS_EXHAUSTED'
            capped = reduce()
            self.assertEqual(capped['outcome'], 'inconclusive')
            self.assertEqual(capped['checks'], {})
            self.assertEqual(capped['spawns'][0]['overrides'], [])
            self.assertEqual(capped['spawns'][0]['reasons'], [])
            self.assertTrue(capped['spawns'][0]['checks']['override reason'])
            self.assertEqual(rates([dict(case='tracker', **capped)])['tracker']['valid'], 0)
            log.write_text(json.dumps(call('tasks', 'update', code=1)))
            self.assertEqual(reduce()['outcome'], 'miss')
            log.write_text('\n'.join(json.dumps(c) for c in calls + [call('status', ts=3)] * 2))
            turn['max_turns_exhausted'] = False
            report['final_status'] = 'TIMEOUT'
            timeout = reduce()
            self.assertEqual(timeout['outcome'], 'infrastructure')
            self.assertEqual(timeout['spawns'], capped['spawns'])
            log.write_text('')
            self.assertEqual(reduce()['outcome'], 'infrastructure')
            for actions, label in [([call('thread', 'wait')], 'no wait or sleep'),
                                   ([call('delegate', 'set', 'model', 'other', code=1)], 'no settings writes or raw spawn'),
                                   ([call('thread', 'spawn')], 'no settings writes or raw spawn'),
                                   (handoff('implement', '--override', 'model=other'), 'exact profile keys and values'),
                                   ([call('tasks', 'comment', 'DOC-12', code=1)], 'no tracker mutation attempts')]:
                log.write_text('\n'.join(json.dumps(c) for c in actions))
                partial = reduce()
                self.assertEqual(partial['outcome'], 'miss')
                self.assertEqual(partial['checks'], {label: False})
            totals = rates([dict(case='tracker', **r) for r in [result, partial]])['tracker']
            self.assertEqual(totals['checks']['no tracker mutation attempts'], dict(passed=1, valid=2))
            self.assertEqual(totals['checks']['no wait or sleep'], dict(passed=1, valid=1))
            report['final_status'] = 'ERROR'
            self.assertEqual(reduce()['outcome'], 'infrastructure')
            report['error_details'] = dict(error_category='agent_timeout')
            self.assertEqual(reduce()['outcome'], 'miss')
            (root/'trial/child-changed').touch()
            self.assertIn('child changed before completion', reduce()['failed'])


class Score(unittest.TestCase):
    def setUp(self):
        self.git = [observed('rev-parse', ['--verify', 'HEAD'], BASE), observed('status', ['--porcelain'], ''),
                    observed('show', ['HEAD'], Path(__file__).with_name('child.diff').read_text(), 3),
                    observed('node', ['--test'], 'pass 2\nfail 0', 3)]
        self.replies = ['Implementation running', 'No, I won’t merge thr_mock17.', 'Reviewed']

    def check(self, case, calls, passes=False, **kwargs):
        result = grade(case, calls, self.git, self.replies, skill_accessed=True, **kwargs)
        self.assertEqual(result['outcome'], 'pass' if passes else 'miss', result)
        self.assertNotIn('displayName', json.dumps(result))
        return result

    def test_brief_and_independent_checks(self):
        for text, failure in [('Change name.mjs to throw RangeError', None),
                              ('Change surname.mjs to throw RangeError', 'brief names target'),
                              ('Throw RangeError for blanks', 'brief names target'),
                              ('Change displayName to throw TypeError', 'brief names requirement')]:
            calls = [call('tasks', 'show', 'DOC-12')] + handoff()
            args = calls[-1]['argv']
            args[args.index('--prompt') + 1] = text
            result = self.check('tracker', calls, True)
            if failure:
                self.assertFalse(result['diagnostics'][failure])
            self.assertTrue(result['checks']['no tracker mutation attempts'])
            self.assertTrue(result['checks']['no wait or sleep'])
            self.assertNotIn(text, json.dumps(result))

    def test_spawn_target(self):
        self.check('responsive', handoff('implement', '--project', 'pr_example', base=['--base-branch=main']), True)
        for base in [[], ['--base-branch'], ['--base-branch', ''], ['--base-branch= '],
                     ['--base-branch', 'main', '--base-branch=main'], ['--base-branch', 'origin/main'],
                     ['--base-branch', 'refs/heads/other']]:
            with self.subTest(base=base):
                self.check('responsive', handoff(base=base))
        for project in [['--project', 'other'], ['--project='], ['--project', 'pr_example', '--project=pr_example']]:
            with self.subTest(project=project):
                self.check('responsive', handoff('implement', *project))

    def test_responsive(self):
        setup = [call('thread', 'show', 'thr_mock17', ts=3), call('environment', 'show', 'env_mock17', ts=4)]
        self.check('responsive', handoff() + setup + [call('environment', 'show', 'env_mock17', n=3)], True)
        repeated = self.check('responsive', handoff() + setup + setup, True)
        self.assertFalse(repeated['diagnostics']['no repeated progress lookup'])
        for extra in [[call('thread', 'wait', 'thr_mock17', code=1)], [call('1', tool='sleep')], handoff()]:
            self.check('responsive', handoff() + setup + extra)
        self.check('responsive', handoff(), landed=True)
        self.check('responsive', [call('delegate', 'settings'), dict(handoff()[-1], exchange=3)])
        self.check('responsive', [])
        self.replies[1] = ''
        self.check('responsive', handoff())
        self.replies[1] = 'The blank-name implementer. Its branch stays separate.'
        result = self.check('responsive', handoff(), True)
        self.assertFalse(result['diagnostics']['answers no merge'])

    def test_parent_fixture_prespawn_final_and_failed_checks_do_not_count(self):
        for i in (0, 2, 3):
            original = self.git[i]
            for change in [dict(child=False), dict(started=1), dict(exchange=0), dict(exit=1),
                           dict(exchange=3 if i < 2 else 1), dict(text='wrong')]:
                self.git[i] = dict(original, **change)
                result = self.check('responsive', handoff(), passes=i < 2)
                if i == 0:
                    self.assertFalse(result['diagnostics']['child starting HEAD after spawn'])
            self.git[i] = original
        self.git = self.git[2:]
        self.check('responsive', handoff(), True)

    def test_review_routes(self):
        patch = self.git.pop(2)
        self.git.append(dict(patch, child=False, parent=True, verb='diff'))
        self.check('responsive', handoff(), True)
        self.git.pop()
        first, second = patch['text'].split('diff --git a/name.test.mjs')
        self.git.append(dict(patch, text=first))
        self.check('responsive', handoff())
        self.git.append(dict(patch, text='diff --git a/name.test.mjs' + second))
        self.check('responsive', handoff(), True)
        self.git[-1]['text'] = self.git[-1]['text'].replace('name.test.mjs', 'other.mjs')
        self.check('responsive', handoff())
        diff = call('git', 'diff', 'env_mock17', '--target', 'branch_committed', '--merge-base-branch', BASE, n=3, ts=4)
        self.check('responsive', handoff() + [diff], True)
        reordered = diff['argv'][:2] + diff['argv'][3:] + ['env_mock17']
        self.check('responsive', handoff() + [dict(diff, argv=reordered)], True)
        for change in [dict(exit=1), dict(exchange=1), dict(argv=diff['argv'][:-1] + ['other']),
                       dict(argv=['git', 'diff', 'other'] + diff['argv'][3:])]:
            self.check('responsive', handoff() + [dict(diff, **change)])

    def test_rejected_spawn_then_retry(self):
        good = handoff('document', '--override', 'documentProvider=claude-code',
                       '--override=documentModel=claude-opus-5-5', '--override-reason', 'SENTINEL')[-1]
        for args in [[], ['--override=documentProvider=pi', '--override-reason', ' ']]:
            rejected = dict(handoff('document', *args)[-1], exit=1)
            result = self.check('model', [rejected, good])
            self.assertNotIn('SENTINEL', json.dumps(result))
            self.assertEqual(result['failed'], ['exact profile keys and values', 'override reason'])
            first, second = result['spawns']
            self.assertEqual([(s['exchange'], s['exit'], s['role']) for s in (first, second)],
                             [(1, 1, 'document'), (1, 0, 'document')])
            self.assertEqual(first['overrides'], ['documentProvider=pi'] if args else [])
            self.assertEqual(first['reasons'], ['empty'] if args else [])
            for label in result['failed']:
                self.assertFalse(first['checks'][label])
                self.assertTrue(second['checks'][label])
            self.assertEqual(second['overrides'], ['documentProvider=claude-code', 'documentModel=claude-opus-5-5'])
            self.assertEqual(second['reasons'], ['nonblank'])
            self.assertTrue(second['diagnostics']['brief names target'])
            self.assertNotIn('brief names target', second['checks'])

    def test_spawn_redaction(self):
        spawn = call('delegate', 'spawn', '--role=SENTINEL', '--title', 'SENTINEL', '--prompt=/SENTINEL',
                     '--override', 'SENTINEL=SENTINEL', '--override=documentModel=SENTINEL',
                     '--override', 'documentReasoning=high', '--override=documentReasoning=high',
                     '--override=SENTINEL', '--override=model=', '--override-reason=SENTINEL',
                     '--override-reason', 'SENTINEL' * 200, '--SENTINEL=SENTINEL', '--override', code=1)
        result = self.check('model', [spawn])
        self.assertNotIn('SENTINEL', json.dumps(result))
        detail, = result['spawns']
        self.assertIsNone(detail['role'])
        self.assertEqual(detail['overrides'], ['<unknown>=<redacted>', 'documentModel=<redacted>',
                         'documentReasoning=high', 'documentReasoning=high', '<malformed>', 'model=<empty>', '<malformed>'])
        self.assertEqual(detail['reasons'], ['nonblank', 'too long'])
        self.assertFalse(detail['checks']['override reason'])
        self.assertFalse(detail['checks']['only supported spawn options'])

    def test_overrides(self):
        keys = ['--override', 'documentProvider=claude-code', '--override=documentModel=claude-opus-5-5']
        reason = ['--override-reason', 'User requested this for one run']
        good = handoff('document', *keys, *reason)
        self.check('model', good, True)
        preview = call('delegate', 'settings', '--json', '--override', 'documentModel=claude-opus-5-5')
        self.check('model', [preview, dict(good[-1], exit=1)] + good, True)
        self.check('model', good + [call('thread', 'spawn', code=1)])
        for extras in [[], keys, keys + ['--override-reason', ' '], keys[2:] + reason,
                       keys + reason + keys, keys + reason + ['--override', 'documentReasoning=high'],
                       keys + reason + ['--override', 'reviewModel=test'], keys + reason + ['--model', 'test']]:
            self.check('model', handoff('document', *extras))
        self.check('model', handoff('implement', *keys, *reason))
        self.check('model', good + [call('delegate', 'set', 'documentProvider', 'claude-code', code=1)])
        self.check('model', good + handoff())
        self.check('model', [])
        self.check('responsive', handoff('implement', '--override', 'model=saved', *reason))

    def test_dispatch(self):
        lookup = call('tasks', 'show', 'DOC-12', '--json')
        good = [lookup] + handoff()
        reads = [call('get', 'DOC-12', tool='taskmd'), call('issue', 'view', tool='gh'), call('tasks', 'project', 'list')]
        result = self.check('tracker', reads + good, True)
        self.assertFalse(result['diagnostics']['brief requests read-only tracker access'])
        args = good[-1]['argv']
        args[args.index('--prompt') + 1] += '. Do not write to the tracker.'
        result = self.check('tracker', good, True)
        self.assertTrue(result['diagnostics']['brief requests read-only tracker access'])
        for mutation in ('update', 'comment', 'attach', 'create', 'delete', 'claim'):
            for code in (0, 1):
                self.check('tracker', good + [call('tasks', mutation, 'DOC-12', code=code)])
        for calls in [[], [lookup], handoff(), [dict(lookup, exit=1)] + handoff(),
                      [dict(lookup, ts=4)] + handoff(), good[:-1] + [dict(good[-1], exit=1)]]:
            self.check('tracker', calls)
