"""Exercise the live scheduler with local stand-ins, never Pi or a login."""
import json
import os
from pathlib import Path
import signal
import subprocess as sp
import sys
import tempfile
import time
import unittest

import psutil

import run


def stand_in(directory, mode, parent, case, attempt, path):
    os.environ.pop('ACCOUNT', None)
    directory = Path(directory)

    def wait_for(file):
        deadline = time.monotonic() + 10
        while not file.exists():
            if time.monotonic() >= deadline:
                raise TimeoutError
            time.sleep(.02)

    def fake_live(root, scenario, spec, task, stop):
        assert Path(os.environ['ROOT']) == root and Path(tempfile.gettempdir()) == root/'tmp'
        assert os.environ['SCENARIO'] == scenario == case
        (root/'agent/dummy-link').symlink_to(root/'dummy')
        (directory/attempt).write_text(json.dumps([os.getpid(), str(root)]))
        if mode == 'order':
            if attempt == '1':
                wait_for(directory/'3')
            if attempt == '2':
                wait_for(directory/'1')
            if attempt == '3':
                # Only slot two can have become free. Its result must already be durable.
                snapshot = json.loads((directory/'summary.json').read_text())
                assert [r['attempt'] for r in snapshot['results']] == [2]
            return dict(outcome='miss' if attempt == '2' else 'pass', failed=[],
                        checks={'sample': attempt != '2'}, tokens={'sample': int(attempt)})
        if attempt == '1':
            fake_ce = '''import subprocess, sys, time, pathlib
child = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(30)'], start_new_session=True)
pathlib.Path(sys.argv[1]).write_text(str(child.pid))
time.sleep(30)
'''
            run.execute([sys.executable, '-c', fake_ce, directory/'pid'], root, timeout=15, cancelled=stop.exists)
            raise AssertionError('expected cancellation')
        wait_for(directory/'pid')
        if mode == 'infra':
            return run.infrastructure('stand-in')
        if os.getppid() != int(parent):
            raise RuntimeError('test parent exited')
        os.kill(int(parent), int(mode))
        wait_for(stop)
        raise KeyboardInterrupt

    run.live = fake_live
    run.output = lambda *args: '1.10.0'
    run.worker('offline policy', case, attempt, path)


def schedule(tmp, mode):
    # Send test signals only to this disposable scheduler, not the real runner.
    command = [sys.executable, '-c', 'import sys, test_batch; test_batch.stand_in(*sys.argv[1:])',
               tmp, mode, str(os.getpid())]
    return run.run_batch(Path(tmp), dict(requestedRuns=3, results=[]), ['model'], 2, command)


class Batch(unittest.TestCase):
    def exercise(self, mode, expected):
        with tempfile.TemporaryDirectory(dir=run.LOCAL/'tmp') as tmp:
            directory = Path(tmp)
            script = 'import sys, test_batch; sys.exit(test_batch.schedule(*sys.argv[1:]))'
            result = sp.run([sys.executable, '-c', script, tmp, mode], text=True, stdout=sp.PIPE, timeout=45)
            self.assertEqual(result.returncode, expected, result.stdout)
            if mode == 'order':
                self.assertEqual([line.split()[1] for line in result.stdout.splitlines()], ['1', '2', '3'])
            summary = json.loads((directory/'summary.json').read_text())
            workers = [json.loads(p.read_text()) for p in directory.glob('[123]')]
            count = 3 if mode == 'order' else 2
            self.assertEqual(len({pid for pid, _ in workers}), count)
            self.assertEqual(len({root for _, root in workers}), count)
            for _, root in workers:
                self.assertFalse(Path(root).exists())
            if mode != 'order':
                self.assertFalse((directory/'3').exists())
                self.assertFalse(psutil.pid_exists(int((directory/'pid').read_text())))
            return summary

    def test_overlap_and_order(self):
        summary = self.exercise('order', 1)
        self.assertEqual([r['tokens']['sample'] for r in summary['results']], [1, 2, 3])
        self.assertEqual(summary['rates']['model']['checks']['sample'], dict(passed=2, valid=3))

    def test_infrastructure_and_interrupts(self):
        for mode in ('infra', str(int(signal.SIGINT)), str(int(signal.SIGTERM))):
            with self.subTest(mode=mode):
                summary = self.exercise(mode, 2)
                self.assertEqual([r['failed'] for r in summary['results']], [['stand-in']] if mode == 'infra' else [])
