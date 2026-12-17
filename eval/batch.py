"""Run one isolated process per attempt. Only the parent publishes summaries."""
import json
from pathlib import Path
import signal
import subprocess as sp
import tempfile
import time

from score import infrastructure


def batch(jobs, limit, command, scratch, publish):
    # Do not raise between starting a worker and recording its handle. Workers
    # have their own sessions and check the stop file during launch and CE.
    interrupted = False

    def interrupt(*_):
        nonlocal interrupted
        interrupted = True

    active = {}
    queued = iter(jobs)
    previous = {s: signal.signal(s, interrupt) for s in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP)}
    try:
        with tempfile.TemporaryDirectory(dir=scratch) as tmp:
            stop = Path(tmp)/'stop'
            try:
                while True:
                    if interrupted:
                        stop.touch()
                    for job, (proc, path) in list(active.items()):
                        if proc.poll() is None:
                            continue
                        del active[job]
                        if proc.returncode == 130 and stop.exists():
                            continue  # Cancelled, not a scored attempt.
                        try:
                            result = json.loads(path.read_text()) if not proc.returncode else infrastructure('worker exit')
                        except (OSError, ValueError):
                            result = infrastructure('missing worker result')
                        if result['outcome'] == 'infrastructure':
                            stop.touch()
                        publish(job, result)
                    while not interrupted and not stop.exists() and len(active) < limit:
                        job = next(queued, None)
                        if job is None:
                            break
                        case, attempt = job
                        path = Path(tmp)/f'{case}-{attempt}.json'
                        try:
                            proc = sp.Popen([*command, case, str(attempt), path], start_new_session=True)
                        except OSError:
                            stop.touch()
                            publish(job, infrastructure('worker launch'))
                            break
                        active[job] = proc, path
                    if not active:
                        return interrupted or stop.exists()
                    time.sleep(.05)
            finally:
                stop.touch()
                for proc, _ in active.values():
                    proc.wait()
    finally:
        for sig, handler in previous.items():
            signal.signal(sig, handler)
