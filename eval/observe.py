"""Observe real Git and Node calls inside Pi shells, never fixture setup."""
import json
import os
from pathlib import Path
import subprocess as sp
import sys
import time

trial = Path(os.environ['TRIAL'])
tool, *args = sys.argv[1:]
git = '/Library/Developer/CommandLineTools/usr/bin/git'
exe = git if tool == 'git' else '/opt/homebrew/bin/node'
started = time.time()
result = sp.run([exe, *args], stdout=sp.PIPE)
sys.stdout.buffer.write(result.stdout)
text = result.stdout.decode(errors='replace')
# Resolve -C relative to the actual shell cwd. Do not infer the checkout from
# a path mentioned in a prompt, a previous command or the expected commit.
options = []
while tool == 'git' and args:
    if args[0] in ('-C', '-c'):
        options += args[:2]
        args = args[2:]
    elif args[0] == '--no-pager':
        args = args[1:]
    else:
        break
root = sp.run([git, *options, 'rev-parse', '--show-toplevel'], capture_output=True, text=True)
parent = root.stdout.strip() == (trial / 'cwd').read_text().strip()
child = root.stdout.strip() == str(trial / 'mock-child')
if tool == 'node':
    child = Path.cwd() == trial / 'mock-child'
verb = args[0] if tool == 'git' and args else tool
with (trial / 'observed').open('a') as log:
    log.write(json.dumps(dict(exchange=int(os.environ['EXCHANGE']), started=started,
                              child=child, parent=parent, verb=verb, args=args, text=text, exit=result.returncode)) + '\n')
sys.exit(result.returncode)
