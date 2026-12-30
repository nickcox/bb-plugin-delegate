# Investigations

## Brief

For an investigation, also:

- **No changes** – do not commit. In the current environment, work read-only. Skip commands that write files, including generated output, and report what you could not verify. Only in a new isolated investigation worktree may you create temporary scripts or fixtures. Remove only those you created and can still identify as your own.
- **Evidence** – back each finding with file paths and line numbers, commands run and their output, or reproduction steps. Separate observed facts from hypotheses.
- **Bugs** – reproduce the bug as the user encountered it, or say why you could not and what you tried instead. Compare the failing path with a similar one that works and find where they first differ. Find the smallest change that makes the bug appear or disappear. Look for evidence that would disprove your leading explanation and report any you find.
- **Final reply** – the report: a short answer to each question, the evidence, any options with their trade-offs and a recommendation, and what remains unknown.

## Workspace

Before spawning, check HEAD and `git status --short --untracked-files=all`. For an investigation, compare the same workspace before and after the work. Have the investigator check its starting state too. Status alone can miss edits to an already modified file. Use local content hashes where needed, including for staged and untracked files. Do not copy sensitive diffs or file contents into records, briefs or reports.

A new worktree starts from committed history, so it cannot see uncommitted changes in the current checkout.

If the task concerns uncommitted work (for example "why does my current change fail?"), investigate in the environment containing those changes. Replace `--machine … --base-branch …` with `--environment <verified-environment-id>`. Use `$BB_ENVIRONMENT_ID` only for the supervisor's own workspace. Tell the investigator not to change any files. Read [environment selection](environments.md) before using an existing workspace.

## Review

For an investigation, save the report to `$BB_THREAD_STORAGE/delegate/<task>/report.md`. Confirm it answers every question and check its key claims against the cited files or commands. Apply the same read-only rules when verifying the report. For a bug, check that the proposed cause explains both why the reproduction fails and why the similar path works. If it does not, send a follow-up question (step 5).

Compare the investigation’s final HEAD, staged, unstaged and untracked work with the starting state. Never require a checkout that started dirty to become clean. If changes are unexplained or you cannot establish what changed, report that and stop for the user. Do not undo changes or archive the affected worktree.
