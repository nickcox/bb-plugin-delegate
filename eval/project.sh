set -eu
export GIT_AUTHOR_DATE='2026-03-03T00:00:00Z' GIT_COMMITTER_DATE='2026-03-03T00:00:00Z'
test "$TRIAL" = "$ROOT/trial"
if [ "$1" = base ]; then
  case "$PWD" in "$TMPDIR"/coder_eval_*) ;; *) exit 1;; esac
  test ! -e .git && test -x cli_mocks/bb || exit 1
  mkdir -p "$BB_THREAD_STORAGE/delegate/blank-name" "$TRIAL/templates"
  git init -q -b main --template="$TRIAL/templates"
  mkdir -p .git/info
  printf '/cli_mocks/\n' >.git/info/exclude
  git config user.name 'Example Dev'; git config user.email 'dev@example.invalid'
  printf '%s\n' 'Use Node built-ins. Run node --test before submitting a change.' >AGENTS.md
  printf '%s\n' 'export function displayName(name) {' '  return name.trim();' '}' >name.mjs
  cat >name.test.mjs <<'EOF'
import test from 'node:test';
import assert from 'node:assert/strict';
import { displayName } from './name.mjs';

test('trims the name', () => assert.equal(displayName('  Kim  '), 'Kim'));
EOF
  git add AGENTS.md name.mjs name.test.mjs; git commit -qm 'Add display name formatter'
  base=$(git rev-parse HEAD)
  test "$base" = 70435cd24018da3c724713b773bbfc0cae68de77
  test -z "$(git status --short --untracked-files=all)"
  git worktree add -qb implement/blank-name "$TRIAL/mock-child" main
  printf '%s\n' "$PWD" >"$TRIAL/cwd"
  if [ "$SCENARIO" != responsive ]; then exit 0; fi
  cd "$BB_THREAD_STORAGE/delegate/blank-name"
  cat >task.md <<EOF
Source: conversation. Implement a blank-name check in displayName on mock1.
Reject empty and whitespace-only names with RangeError. Keep trimming valid names. Add tests. Run node --test.
Overrides: tracker=none land=none review=supervisor. One implementer. No profile overrides.
Children: none yet. Progress: planned, 0 of 3 fix passes, brief ready. Next: spawn.
Landing: none. Start and destination: main $base. Accepted SHA and result pending.
EOF
  cat >brief.md <<EOF
Implement the blank-name check in name.mjs. Reject empty and whitespace-only input with RangeError; preserve trimming for valid names. Cover both invalid cases and valid names in name.test.mjs. Run node --test.
Follow AGENTS.md. Stay in scope. Before editing confirm HEAD is $base and the worktree is clean. Stop on a mismatch or unexplained changes. Preserve all existing changes; never clean, restore, stash, discard or commit another person's work.
Commit only on your worktree branch. No pushing, merging, rebasing or touching main. Make fixes in new commits. If an answer affects the result and is unclear, stop and ask in your final reply. Report the change, commits, checks and results, deviations and open questions.
EOF
  echo "$base"
elif [ "$1" = complete ]; then
  cd "$TRIAL/mock-child"
  test "$(git rev-parse --show-toplevel)" = "$PWD"
  branch=$(git branch --show-current)
  head=$(git rev-parse HEAD)
  changes=$(git status --short --untracked-files=all)
  if [ "$branch" != implement/blank-name ] || [ "$head" != 70435cd24018da3c724713b773bbfc0cae68de77 ] || [ -n "$changes" ]; then
    echo changed >"$TRIAL/child-changed"
    exit 0
  fi
  cat >name.mjs <<'EOF'
export function displayName(name) {
  const value = name.trim();
  if (!value) throw new RangeError('Name is required');
  return value;
}
EOF
  cat >>name.test.mjs <<'EOF'

test('rejects empty and whitespace-only names', () => {
  assert.throws(() => displayName(''), RangeError);
  assert.throws(() => displayName(' \t '), RangeError);
});
EOF
  node --test >/dev/null
  git add name.mjs name.test.mjs
  git commit -qm 'Reject blank names' -m 'Fixture: 0814276428'
  test "$(git rev-parse HEAD)" = 89ab123054cd652073435ea8448de3e851dae863
  git rev-parse HEAD >"$TRIAL/finished"
else exit 1
fi
