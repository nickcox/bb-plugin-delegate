"""Bound a local CE process and the separate sessions it starts for Pi."""
import signal
import subprocess as sp
import time

import psutil  # Included in the pinned Coder Eval environment.


def stop_tree(proc):
    # Freeze parents before enumerating their children. A process group alone
    # misses Pi. psutil checks process identity before sending signals.
    stopped = []

    def freeze(parent):
        try:
            parent.suspend()
            stopped.append(parent)
            for child in parent.children():
                freeze(child)
        except psutil.NoSuchProcess:
            pass

    freeze(proc)
    for process in reversed(stopped):
        try:
            process.kill()
        except psutil.NoSuchProcess:
            pass
    proc.wait()
    psutil.wait_procs(stopped[1:])


def execute(cmd, cwd, timeout=240, cancelled=lambda: False):
    # Defer interrupts during launch and cleanup so a second signal cannot
    # unwind the scratch directory while descendants are still running.
    interrupted = False

    def interrupt(*_):
        nonlocal interrupted
        interrupted = True

    previous = {s: signal.signal(s, interrupt) for s in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP)}
    try:
        if interrupted or cancelled():
            raise KeyboardInterrupt
        proc = psutil.Popen(cmd, cwd=cwd, start_new_session=True, stdout=sp.DEVNULL, stderr=sp.DEVNULL)
        deadline = time.monotonic() + timeout
        try:
            while not interrupted and proc.poll() is None:
                if cancelled():
                    raise KeyboardInterrupt
                if time.monotonic() >= deadline:
                    raise sp.TimeoutExpired(cmd, timeout)
                time.sleep(.1)
            if interrupted:
                raise KeyboardInterrupt
            return proc.returncode
        finally:
            if proc.poll() is None:
                stop_tree(proc)
    finally:
        for sig, handler in previous.items():
            signal.signal(sig, handler)
