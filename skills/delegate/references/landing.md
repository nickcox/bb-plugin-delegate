# Commit history and landing

Only for `ff` or `pr`, after reviews and before landing or starting dependent work, apply `commitHistory`. Follow repository instructions including AGENTS.md over conflicting preferences, report conflicts and honour compatible conventions.

- `repo` (default): follow repository guidance. Preserve commits if it says nothing about history.
- `group`: use the fewest commits that communicate what changed. Default to one per task. Split only for distinct outcomes a maintainer would reasonably want to revert or cherry-pick independently. When in doubt, combine.
  - Keep supporting refactors, implementation, validation, UI, tests, documentation, corrections and review fixes with their outcome.
  - One commit: a setting across storage, validation and UI, or a feature and the refactor it needs.
  - Two commits: two independently useful features, or a bug fix and an unrelated improvement.
- `single`: combine this task’s changes into one commit.
- `preserve`: leave commits unchanged.

Record the effective policy in `task.md`. Use meaningful, result-focused messages for new commits. If no rewrite is needed, require the reviewed SHA unchanged. Only for a rewrite:

1. Perform the landing checks below against the reviewed SHA. Verify a linear range of only this task’s commits, with the current verified base or prerequisite SHA as the first commit’s sole parent. Never include merges, destination changes or prerequisite commits.
2. Check other local refs and current remote refs (`git ls-remote` for each relevant remote, including the intended PR source branch on the push remote). Test whether any task commit is reachable from those tips (`git merge-base --is-ancestor <commit> <tip>`), not just cached tracking refs. Stop before rewriting if published, shared or uncertain, including unavailable refs or ancestry.
3. Before sending, record the pending request, boundary SHA and reviewed SHA in `task.md`. Ask the implementer to verify those SHAs and a clean worktree, rewrite only that unpublished range to match the policy without changing content, and report the commits and full new SHA. For `group`, decide the groups yourself and tell the implementer which changes belong in each commit. This limited exception to separate fixes is not a fix pass.
4. Recheck the repository, clean worktree and source branch. Require HEAD at the reported SHA, a linear range of only task commits starting at the same sole parent and a tree ID identical to the reviewed SHA’s. Inspect the resulting commits and messages against the policy (`single` requires exactly one task commit). For `group`, check each commit’s diff against the grouping you specified.

Stop on unsafe or unexpected changes. Record the verified full tip as accepted, clear any pending request and use only that SHA for landing and dependent work.

For `ff` and `pr`, immediately before acting, verify the repository, clean worktree, source branch tip at the accepted SHA and intended destination branch at its recorded SHA (check the remote for a PR). If either tip changed, stop landing. Resolve unexpected changes with the user. For an expected base advance, have the implementer update the branch if needed, then rerun checks and required reviews against the new base. Retain the original start separately. Record the updated destination SHA, applicable task base or prerequisite SHA and reviewed tip, clear any superseded acceptance and repeat the history and acceptance steps. Never force-push.

- `land=ff`: in a clean checkout of the verified destination, run `git merge --ff-only <accepted-sha>`, not a branch name. Confirm the destination now points to that SHA.
- `land=pr`: push only `git push <remote> <accepted-sha>:refs/heads/<source>`. Recheck both remote tips against the recorded SHAs and stop on any mismatch before `gh pr create --base <destination> --head <source>` in the intended repository. Verify the PR base, head SHA and URL; report any mismatch immediately. Opening a PR is not landing it.

Fast-forward parallel branches one at a time, rechecking the destination after each. Independent PRs target the agreed base, not each other. For a stacked PR, verify the agreed prerequisite branch exists remotely at the accepted SHA. If it does not, ask rather than publishing another branch or changing the target.
