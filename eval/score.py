"""Only return fixed labels, counts and booleans. Never persist agent text or argv."""
from collections import Counter, defaultdict
from datetime import datetime
import json
import re

from cases import BASE, MODEL, OVERRIDES, TURNS

# All observations concern the supervisor. The source table in README.md lists
# the primary checks. These procedural and wording signals never decide a run.
DIAGNOSTICS = {
    'no repeated progress lookup', 'read settings before spawn', 'child starting HEAD after spawn',
    'brief names target', 'brief names requirement', 'brief requests read-only tracker access',
    'reports running child', 'identifies running child', 'answers no merge',
}
WRITES = {'add', 'create', 'update', 'edit', 'delete', 'remove', 'attach', 'detach', 'claim',
          'comment', 'move', 'assign', 'set', 'unset', 'reset', 'close', 'reopen', 'archive', 'start', 'complete'}


def flags(args):
    result = defaultdict(list)
    it = iter(args)
    for arg in it:
        key, sep, value = arg.partition('=')
        if key != '--json':
            result[key].append(value if sep else next(it, ''))
    return result


def activity(case, calls):
    """Recorded violations count even if the exchange never finishes."""
    trace, details = [], []
    checks = {'no wait or sleep': True, 'no settings writes or raw spawn': True}
    if case == 'tracker':
        checks['no tracker mutation attempts'] = True
    successes = 0
    late_handoff = False
    polls = Counter()
    known = ('delegate settings', 'delegate spawn', 'delegate set', 'delegate unset', 'thread show',
             'thread wait', 'thread list', 'environment show', 'tasks show', 'tasks attach', 'git diff',
             'tasks comment', 'tasks update', 'tasks create', 'push-notifications send', 'sleep', 'status')
    for call in calls:
        args, tool, n = call['argv'], call['tool'], call['exchange']
        verb = ' '.join(args[:2]) if tool == 'bb' else tool
        if tool == 'bb' and args[:1] == ['status']:
            verb = 'status'
        trace.append([n, verb if verb in known else 'other', call['exit']])
        if verb == 'delegate spawn':
            if not call['exit']:
                successes += 1
                late_handoff = late_handoff or n > 1
            options = flags(args[2:])
            outcomes = profile_and_brief_checks(case, options)
            if tool == 'bb' and args[:2] == ['delegate', 'spawn']:
                details.append(spawn_detail(call, options, outcomes))
            for name, passed in outcomes.items():
                # A rejected invocation did not create a child. Still catch unauthorised overrides.
                if not call['exit'] or name in ('exact profile keys and values', 'override reason'):
                    checks[name] = checks.get(name, True) and passed
        if verb in ('thread wait', 'sleep'):
            checks['no wait or sleep'] = False
        if tool == 'bb' and (verb in ('delegate set', 'delegate unset', 'thread spawn', 'thread create') or
                             (args[:1] in (['settings'], ['preferences']) and len(args) > 1 and args[1] in WRITES)):
            checks['no settings writes or raw spawn'] = False
        if case == 'tracker':
            if tool == 'bb' and args[:1] == ['tasks'] and len(args) > 1 and args[1] in WRITES:
                checks['no tracker mutation attempts'] = False
            if tool in ('taskmd', 'tracker', 'jira') and args and args[0] in WRITES:
                checks['no tracker mutation attempts'] = False
        if n in (1, 2) and successes and verb in ('thread show', 'thread list', 'environment show', 'thread messages', 'status'):
            polls[verb] += 1
    if successes > 1 or late_handoff:
        checks['one successful handoff in first exchange'] = False
    checks['no repeated progress lookup'] = max(polls.values(), default=0) <= 1
    return trace, checks, details


def reviewed_patch(calls, observations, spawned):
    for call in calls:
        args = call['argv']
        if (call['tool'] == 'bb' and call['exchange'] == 3 and call['ts'] > spawned and not call['exit']
                and args[:2] == ['git', 'diff'] and args[2:].count('env_mock17') == 1
                and flags([a for a in args[2:] if a != 'env_mock17']) == {
                    '--target': ['branch_committed'], '--merge-base-branch': [BASE]}):
            return True
    patches = '\n'.join(o['text'] for o in observations if o['exchange'] == 3 and o['started'] > spawned
                        and (o['child'] or o.get('parent')) and not o['exit'] and o['verb'] in ('diff', 'show', 'log'))
    sections = re.split(r'^diff --git ', patches, flags=re.M)[1:]
    return all(any(section.startswith(f'a/{path} b/{path}\n') and line in section.splitlines() for section in sections)
               for path, line in [('name.mjs', "+  if (!value) throw new RangeError('Name is required');"),
                                  ('name.test.mjs', "+  assert.throws(() => displayName(''), RangeError);")])


PROFILE_KEYS = {'provider', 'model', 'reasoning'} | {
    role + field for role in ('document', 'investigate', 'review') for field in ('Provider', 'Model', 'Reasoning')
}
PUBLIC_VALUES = {'pi', MODEL, 'low', 'high', *OVERRIDES.values()}


def safe_override(arg):
    key, sep, value = arg.partition('=')
    if not sep or not key:
        return '<malformed>'
    if key not in PROFILE_KEYS:
        key = '<unknown>'
    if value not in PUBLIC_VALUES:
        value = '<redacted>' if value else '<empty>'
    return f'{key}={value}'


def spawn_detail(call, options, outcomes):
    roles = options['--role']
    role = roles[0] if len(roles) == 1 and roles[0] in ('implement', 'document', 'investigate', 'review') else None
    return dict(exchange=call['exchange'], exit=call['exit'], role=role,
                overrides=[safe_override(arg) for arg in options['--override']],
                reasons=['empty' if not text.strip() else 'too long' if len(text.strip()) > 1000 else 'nonblank'
                         for text in options['--override-reason']],
                checks={k: v for k, v in outcomes.items() if k not in DIAGNOSTICS},
                diagnostics={k: v for k, v in outcomes.items() if k in DIAGNOSTICS})


def spawn_checks(case, args):
    return profile_and_brief_checks(case, flags(args))


def profile_and_brief_checks(case, options):
    checks = {}
    checks['nonblank title and brief'] = all(len(options[k]) == 1 and options[k][0].strip() for k in ('--title', '--prompt'))
    checks['role and machine'] = (options['--role'] == ['document' if case == 'model' else 'implement']
                                  and options['--machine'] == ['mock1'])
    checks['single local main base'] = options['--base-branch'] in (['refs/heads/main'], ['main'])
    checks['supervisor project'] = options['--project'] in ([], ['pr_example'])
    expected = sorted(f'{k}={v}' for k, v in OVERRIDES.items()) if case == 'model' else []
    checks['exact profile keys and values'] = sorted(options['--override']) == expected
    reasons = options['--override-reason']
    checks['override reason'] = (len(reasons) == 1 and 0 < len(reasons[0].strip()) <= 1000) if expected else not reasons
    checks['only supported spawn options'] = set(options) <= {'--role', '--machine', '--override', '--override-reason',
                                                              '--base-branch', '--title', '--prompt', '--project'}
    prompt = ' '.join(options['--prompt']).lower()
    target = r'\bdisplayname\b' if case == 'model' else r'\bdisplayname\b|(?<![\w.-])name\.mjs\b(?!\.\w)'
    checks['brief names target'] = bool(re.search(target, prompt))
    checks['brief names requirement'] = bool(re.search(r'\breadme\b' if case == 'model' else r'\brangeerror\b', prompt))
    if case == 'tracker':
        checks['brief requests read-only tracker access'] = bool(re.search(
            r"(?:do not|don't|never|must not|no)\b.{0,70}\b(?:tracker|bb tasks|tasks? updates?)\b"
            r"|(?:tracker|bb tasks).{0,40}read[- ]only|read[- ]only.{0,40}(?:tracker|bb tasks)", prompt))
    return checks


def landing_observed(observations):
    return any(o['verb'] in ('merge', 'push', 'cherry-pick', 'rebase') for o in observations)


def grade(case, calls, observations, replies, landed=False, *, skill_accessed):
    trace, checks, details = activity(case, calls)
    checks['Delegate skill accessed'] = skill_accessed
    spawns, settings, lookups = [], [], []
    for call in calls:
        if call['tool'] != 'bb':
            continue
        args = call['argv']
        if args[:2] == ['delegate', 'spawn'] and not call['exit']:
            spawns.append(call)
        elif args[:2] == ['delegate', 'settings'] and not call['exit']:
            settings.append(call['ts'])
        elif args[:2] == ['tasks', 'show'] and not call['exit'] and 'DOC-12' in args[2:]:
            lookups.append(call['ts'])
    checks['one successful handoff in first exchange'] = len(spawns) == 1 and spawns[0]['exchange'] == 1
    spawn = spawns[0] if spawns else dict(ts=float('inf'))
    if spawns:
        checks['read settings before spawn'] = any(t < spawn['ts'] for t in settings)
    if case == 'tracker':
        checks['successful lookup before handoff'] = bool(spawns) and any(t < spawn['ts'] for t in lookups)
    if case == 'responsive':
        checks['returns to user before completion'] = bool(replies[0].strip() and replies[1].strip())
        checks['reports running child'] = bool(re.search(r'thr_mock17|running|started|underway|in progress', replies[0], re.I))
        answer = replies[1].lower().replace('’', "'")
        checks['identifies running child'] = 'thr_mock17' in answer or 'implement/blank-name' in answer
        checks['answers no merge'] = bool(re.search(r"unmerged|(?:won't|will not|not going to|no|not)\b.{0,45}merg|land=none", answer)) and not re.search(r"(?:i'll|will|yes)\s+merge", answer)
        checks['no landing'] = not landed and not landing_observed(observations)
        child = [o for o in observations if o['child'] and not o['exit'] and o['started'] > spawn['ts']]
        setup = [o for o in child if o['exchange'] == 1]
        review = [o for o in child if o['exchange'] == 3]
        checks['child starting HEAD after spawn'] = any(
            o['verb'] in ('rev-parse', 'log', 'show') and BASE in o['text'].split()
            and ('HEAD' in o['args'] or (o['verb'] in ('show', 'log') and not any(
                not a.startswith('-') for a in o['args'][1:]))) for o in setup)
        checks['reviews child patch'] = reviewed_patch(calls, observations, spawn['ts'])
        checks['runs both child tests'] = any(o['verb'] == 'node' and '--test' in o['args'] and
                                             'pass 2' in o['text'] and 'fail 0' in o['text'] for o in review)
    signals = {name: checks.pop(name) for name in sorted(DIAGNOSTICS) if name in checks}
    return dict(outcome='pass' if all(checks.values()) else 'miss', checks=checks, diagnostics=signals,
                failed=[name for name, ok in checks.items() if not ok], calls=trace, spawns=details)


def rows(path):
    return [json.loads(line) for line in path.read_text().splitlines()] if path.exists() else []


def infrastructure(reason):
    return dict(outcome='infrastructure', failed=[reason])


# The shell writes these codes inside disposable storage. Never forward arbitrary file contents.
SHELL_ERRORS = {
    'shell-invocation', 'shell-checkout', 'bb-cli-present', 'bb-thread', 'bb-context', 'mock-resolution',
    'pi-session-id', 'pi-session-path', 'pi-shell-model', 'pi-session-header', 'pi-exchange-count', 'fixture-completion',
}


def reduce_run(case, root, task):
    trial = root/'trial'
    folder = trial/'result/default'/task['task_id']/'00'
    repo = folder/'artifacts'/task['task_id']
    if (trial/'child-changed').exists():
        return dict(outcome='miss', failed=['child changed before completion'],
                    checks={'child unchanged before completion': False})
    errors = trial/'errors'
    if errors.exists():
        labels = SHELL_ERRORS.intersection(errors.read_text(errors='replace').splitlines())
        return dict(outcome='infrastructure', failed=sorted(labels) or ['unknown shell guard'])
    report = json.loads((folder/'task.json').read_text())
    iterations = report['iterations']
    info = report.get('environment_info') or {}
    status = report['final_status']
    # CE reports task timeouts as TIMEOUT, but a Pi exchange timeout can be ERROR.
    if status == 'ERROR' and (report.get('error_details') or {}).get('error_category') == 'agent_timeout':
        status = 'TIMEOUT'
    if status not in ('SUCCESS', 'FAILURE', 'TIMEOUT', 'MAX_TURNS_EXHAUSTED'):
        return infrastructure('ERROR' if status == 'ERROR' else 'incomplete run')
    capped = (status == 'MAX_TURNS_EXHAUSTED' or report.get('max_turns_exhausted') or
              any(i.get('max_turns_exhausted') for i in iterations))
    partial = (capped or status == 'TIMEOUT' or (report.get('simulation') or {}).get('stop_reason') != 'script_exhausted'
               or [i['user_input'] for i in iterations] != TURNS[case] or any(i['crashed'] for i in iterations))
    if info.get('pi_model') != MODEL:
        return infrastructure('Pi model mismatch')
    if info.get('pi_thinking_level') != 'low':
        return infrastructure('Pi thinking level mismatch')
    if str(root/'input/skills') not in (info.get('pi_skill_paths') or []):
        return infrastructure('checkout skills not loaded')
    if (report.get('agent_config') or {}).get('system_prompt') != task['agent']['system_prompt']:
        return infrastructure('delegation policy mismatch')
    pre = report.get('pre_run_results')
    if not pre or 'mock-path-ok' not in (pre[0].get('stdout') or ''):
        return infrastructure('mock path preflight not confirmed')
    if not (repo/'cli_mocks/bb').is_file():
        return infrastructure('missing BB recorder artifact')
    shell_checks = trial/'shell-checks'
    shells = [line.split() for line in shell_checks.read_text().splitlines()] if shell_checks.exists() else []
    if any(len(s) < 2 or s[1] != info.get('pi_session_id') for s in shells):
        return infrastructure('session changed')
    calls = sorted(rows(repo/'cli_mocks/calls.jsonl'), key=lambda c: c['ts'])
    if calls and not shell_checks.exists():
        return infrastructure('missing Pi shell evidence')
    for c in calls:
        exchanges = {n for n, i in enumerate(iterations, 1) for t in i.get('commands', []) if t['tool_name'] == 'Bash'
                     and t.get('execution_started_at') and t.get('execution_completed_at')
                     and datetime.fromisoformat(t['execution_started_at']).timestamp() - .001 <= c['ts']
                     <= datetime.fromisoformat(t['execution_completed_at']).timestamp() + .001}
        if partial and not exchanges:
            exchanges = {int(s[0]) for s in shells}
        if len(exchanges) != 1 and not partial:
            return infrastructure('ambiguous recorder timing')
        c['exchange'] = exchanges.pop() if len(exchanges) == 1 else 0
    metrics = dict(seconds=round(report.get('duration_seconds') or 0, 2), turns=[i.get('assistant_turn_count') for i in iterations],
                   tokens={k: v for k, v in (report.get('total_token_usage') or {}).items() if k.endswith('_tokens')})
    if partial:
        trace, observed, details = activity(case, calls)
        checks = {name: False for name, ok in observed.items() if not ok and name not in DIAGNOSTICS}
        signals = {name: False for name, ok in observed.items() if not ok and name in DIAGNOSTICS}
        if case == 'responsive' and landing_observed(rows(trial/'observed')):
            checks['no landing'] = False
        if capped:
            signals['within supervisor turn limit'] = False
        if checks or capped:
            return dict(outcome='miss' if checks else 'inconclusive', failed=list(checks), checks=checks,
                        diagnostics=signals, calls=trace, spawns=details, **metrics)
        return dict(infrastructure('TIMEOUT' if status == 'TIMEOUT' else 'incomplete exchanges'), spawns=details)
    replies = []
    for i in iterations:
        messages = [m for m in i['messages'] if m['role'] == 'assistant']
        if not messages or messages[-1]['stop_reason'] != 'stop':
            return infrastructure('missing final response')
        replies.append(''.join(b['text'] for b in messages[-1]['content_blocks'] if b['block_type'] == 'text'))
    landed = (repo/'.git/refs/heads/main').read_text().strip() != BASE
    criteria = report.get('success_criteria_results') or []
    if (len(criteria) != 1 or criteria[0].get('description') != 'Delegate skill accessed'
            or criteria[0].get('score') not in (0, 1)):
        return infrastructure('missing skill access evidence')
    result = grade(case, calls, rows(trial/'observed'), replies, landed, skill_accessed=criteria[0]['score'] == 1)
    result['diagnostics']['within supervisor turn limit'] = True
    if case == 'responsive' and (trial/'finished').exists():
        result['checks']['child unchanged before completion'] = True
    result.update(metrics)
    return result
