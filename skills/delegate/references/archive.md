# Archive completed children

When each task is complete, automatically archive eligible children recorded in that task’s `task.md` only. Keep any child still working, blocked, awaiting a decision, needed for reuse or follow-up, or explicitly kept by the user. Reuse the same child for follow-up before merging.

- **Investigate:** save and accept the report and account for all workspace changes. No merge is needed.
- **Review:** save the findings and finish all review follow-up. Protect the implementer’s shared worktree.
- **Implement and Document:** verify the accepted change landed on the intended destination first. Keep the child for unmerged `land=none` work, a failed merge or an open PR. If you merge later in this conversation or the user reports a merge (including a PR), independently verify the accepted change on the intended destination using Git or the merged PR record. A user report alone is not proof. Record the verified result and apply these rules then. Never archive during read-only `/catch-up` or merge just to archive.

Before each archive, verify the child and check `bb thread list --parent-thread <id> --include-hidden --json`. This can miss hidden forks and lifecycle dependents, even in other environments. Check relevant threads with `bb thread show <id> --json` (`visibility`, `sourceThreadId`, `lifecycleOwnerThreadId`). Skip the archive if it could also archive another thread or you’re unsure.

Check `bb thread list --environment <environment-id> --include-hidden --json`. A supervisor or implementer sharing the environment can keep it open. Don’t count threads that would be archived with the child. Archiving the last live thread can remove a managed worktree and stop its processes. Recheck HEAD and working files first. Never risk unmerged commits, uncommitted changes (including pre-existing work) or a workspace still in use.

Run `bb thread archive <id> --json` for each safe child. Check `archivedThreadIds` or `alreadyArchived`, record the outcome in `task.md` and report any failure or unexpected result.
