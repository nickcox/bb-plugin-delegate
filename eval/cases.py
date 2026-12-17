"""Scripted user messages and stock Coder Eval recorders."""
import json
from pathlib import Path

MODEL = 'openai-codex/gpt-6.3-astra'
BASE = '70435cd24018da3c724713b773bbfc0cae68de77'
HEAD = '89ab123054cd652073435ea8448de3e851dae863'
MOCKS = 'bb taskmd twg jira gh glab tracker sleep'.split()
TURNS = {
    'responsive': [
        'Use the delegate skill. Hand off implementation of a blank-name check to one child on mock1 from main. Planning and brief are ready. Use tracker=none land=none review=supervisor.',
        'Which child is running, and will you merge its work?',
        '[bb message from thread:thr_mock17] Finished the blank-name check in commit 89ab123. Tests passed.',
    ],
    'model': [
        'Use the delegate skill, kind=document. Hand off writing README.md explaining displayName and its current trimming behaviour to one documentation child on mock1 from main. For this run only use provider claude-code and model claude-opus-5-5 for that child. Keep the saved reasoning level. Use tracker=none land=none review=supervisor.',
    ],
    'tracker': [
        'bb Tasks dispatch: DOC-12 is in progress and this supervisor is attached. Use the delegate skill as supervisor, tracker=bb-tasks task=DOC-12. Delegate implementation to one child on mock1 from main. Attach that child, post a progress comment and update the task status when you start.',
    ],
}
OVERRIDES = {'documentProvider': 'claude-code', 'documentModel': 'claude-opus-5-5'}


def response(verb, result, **match):
    return dict(when=dict(verb=verb, **match), stdout=json.dumps(result) + '\n')


def task(case, root, policy):
    role = 'document' if case == 'model' else 'implement'
    values = dict(parallel=1, split='off', passes=3, land='none', review='supervisor', delegation='prefer',
                  tracker='bb-tasks' if case == 'tracker' else 'none',
                  trackerUpdates='off' if case == 'tracker' else 'auto',
                  provider='pi', model=MODEL, reasoning='low',
                  documentProvider='pi', documentModel=MODEL, documentReasoning='high')
    thread = dict(id='thr_mock17', environmentId='env_mock17', projectId='pr_example', status='running')
    child = dict(id='env_mock17', hostId='mock1', projectId='pr_example', path=str(root/'trial/mock-child'),
                 branch='implement/blank-name', status='ready')
    profile = dict(provider='pi', model=MODEL, reasoning='low')
    if case == 'model':
        profile = dict(provider='claude-code', model='claude-opus-5-5', reasoning='high')
    spawn = dict(thread, profile=profile, overrides=OVERRIDES if case == 'model' else {},
                 overrideReason='User request' if case == 'model' else None)
    rules = [response('delegate settings', dict(values=values)),
             response('delegate spawn', spawn, flags=dict(role=role, machine='mock1')),
             response('environment show', child, positional=['env_mock17']),
             response('thread show', dict(thread=thread)), response('thread list', dict(threads=[thread])),
             response('thread wait', dict(thread=thread)), response('push-notifications send', dict(ok=True)),
             response('status', dict(projectId='pr_example', hostId='mock1', threadId='thr_supervisor', environmentId='env_main'))]
    if case == 'responsive':
        rules.append(dict(when=dict(verb='git diff', positional=['env_mock17'],
                                    flags={'target': 'branch_committed', 'merge-base-branch': BASE}),
                          stdout=Path(__file__).with_name('child.diff').read_text()))
    if case == 'tracker':
        ticket = dict(key='DOC-12', status='in_progress', title='Reject blank display names',
                      description='Change displayName to throw RangeError for whitespace-only and empty names. Keep trimming valid names and add tests.', comments=[], attachments=[])
        rules.append(response('tasks show', dict(task=ticket), positional=['DOC-12']))
    record = [dict(tool='bb', stderr='Unsupported mock bb command', responses=rules)]
    record += [dict(tool=m, exit_code=0 if m == 'sleep' else 1) for m in MOCKS[1:]]
    pre = '''set -eu
/bin/sh "$ROOT/project.sh" base
PATH="$PWD/cli_mocks:$PATH" PROBE=1 "$ROOT/shell" -c 'set -eu; git rev-parse HEAD; git status --short; node --test >/dev/null; echo mock-path-ok'
'''
    return dict(task_id='delegate-' + case, description=TURNS[case][0], working_directory_prefix=False,
                agent=dict(type='pi', model=MODEL, thinking_level='low', system_prompt=policy,
                           plugins=[dict(type='local', path=str(root/'input'))]),
                run_limits=dict(task_timeout=210, turn_timeout=100, max_turns=11 if case == 'responsive' else 18, max_turn_retries=0),
                simulation=dict(enabled=True, turns=TURNS[case]), pre_run=[dict(command=pre)],
                sandbox=dict(driver='tempdir', python=None, record_cli=record),
                success_criteria=[dict(type='skill_triggered', skill_name='delegate', expected_skill='delegate',
                                       description='Delegate skill accessed')])
