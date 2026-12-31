# Commit history and landing

## Destination changes

Pause review or landing. Throughout this procedure, stop and ask the user with a recommendation on any failed check, unsafe step, conflict or uncertainty. Never bypass checks or force-push.

Fetch missing remote commits without moving local branches and verify the destination SHA. Require an expected advance: the recorded SHA is an ancestor of the new tip and the agreed plan explains every intervening commit (e.g. a parallel task you verified landed at its accepted SHA). Missing branches, rewritten history and unexplained advances fail this check.

If the task contains the expected tip, skip to re-verification. Otherwise you may authorise a rebase without asking only if:

- Neither user nor repository forbids it or requires approval.
- The verified task base matches the previous destination branch and SHA. Never assume permission to switch to any other base, move stacked prerequisites or retarget PRs.
- You verify the repository, clean task worktree, branch and reported HEAD, the existing range passes [rewrite checks](#rewrite-checks) and the destination contains no task commits.

Record the pending request and SHAs (old base, task tip, new destination) in `task.md`. Instruct the same implementer to recheck those SHAs and cleanliness, replay only task commits onto that destination SHA, keep fixes separate, rerun checks and report commits and full HEAD. Tell the implementer not to resolve conflicts, but to abort the rebase if safe and report any conflict immediately. Then ask the user. This is neither a fix pass nor a `commitHistory` change.

For re-verification, check both tips, branch, cleanliness and task-only ancestry. After rebasing, account for every patch with `git range-diff` between old and new ranges.

Once verified, retain the original start in `task.md`, update destination, actual base or prerequisite and task tip separately, and clear the pending request and stale acceptance. Even with unchanged HEAD, restart Review (step 3): rerun checks and required reviews against the updated destination, record the reviewed SHA and repeat Accept and report (step 7).

## History policy

Apply `commitHistory` only for `ff` or `pr`, after reviews and before landing or starting dependent work. Repository instructions including AGENTS.md take precedence. Report conflicts and honour compatible conventions.

- `repo` (default): follow repository guidance. Preserve commits if it says nothing about history.
- `group`: use the fewest commits that communicate what changed. Default to one per task. Split only for distinct outcomes a maintainer would reasonably want to revert or cherry-pick independently. When in doubt, combine.
  - Keep supporting refactors, implementation, validation, UI, tests, documentation, corrections and review fixes with their outcome.
  - One commit: a setting across storage, validation and UI, or a feature and the refactor it needs.
  - Two commits: two independently useful features, or a bug fix and an unrelated improvement.
- `single`: combine this task’s changes into one commit.
- `preserve`: leave commits unchanged.

Record the effective policy in `task.md`. Use meaningful, result-focused commit messages. Require the reviewed SHA unchanged unless rewriting:

1. Run landing checks against the reviewed SHA and apply [rewrite checks](#rewrite-checks).
2. Record the pending request, boundary SHA and reviewed SHA in `task.md` before instructing the implementer. Require them to verify both SHAs and cleanliness, rewrite only that unpublished range to match the policy without changing content, and report commits and full new SHA. For `group`, specify each commit’s contents yourself. This exception to separate fixes isn’t a fix pass.
3. Recheck repository, clean worktree and source branch. Require HEAD at the reported SHA, linear task-only history from the same sole parent and the reviewed commit’s exact tree ID. Check commits and messages against policy: exactly one task commit for `single`, each diff as specified for `group`.

Stop on unsafe or unexpected changes. Record the verified full tip as accepted, clear pending requests and use only that SHA for landing and dependent work.

## Rewrite checks

1. Require a linear range of task commits only. The first commit’s sole parent must be the verified current base or prerequisite SHA. Reject ranges containing merges, destination changes or prerequisite commits.
2. Check other local refs and live refs on each relevant remote (`git ls-remote`), including the intended PR source branch on the push remote. Never rely on cached tracking refs. Test whether any task commit is reachable from those tips (`git merge-base --is-ancestor <commit> <tip>`). Stop before rewriting if published, shared or uncertain, including unavailable refs or ancestry.

## Landing

Immediately before `ff` or `pr`, verify repository, clean worktree, source branch at the accepted SHA and intended destination at its recorded SHA (remote for PRs). Stop landing if either changes. Ask the user about source changes. For destination changes, follow [destination changes](#destination-changes). Never force-push.

- `land=ff`: in a clean checkout of the verified destination, run `git merge --ff-only <accepted-sha>`, never a branch name. Confirm the destination matches that SHA.
- `land=pr`: push only `git push <remote> <accepted-sha>:refs/heads/<source>`. Recheck both remote tips against the recorded SHAs and stop on any mismatch before `gh pr create --base <destination> --head <source>` in the intended repository. Verify PR base, head SHA and URL; report mismatches immediately. An open PR isn’t landed.

Fast-forward parallel branches one at a time, rechecking the destination after each. Independent PRs target the agreed base, not each other. For stacked PRs, verify the agreed remote prerequisite branch at the accepted SHA. Otherwise ask rather than publishing another branch or changing targets.
