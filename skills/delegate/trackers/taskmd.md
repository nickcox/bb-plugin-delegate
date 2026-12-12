# taskmd

## Choose the tracker checkout

At either location, only a missing `.taskmd.yaml` in an accessible directory counts as absent. Stop and report failed metadata lookups, missing required fields, inaccessible directories or other access errors. Never switch trackers or directories on an error.

1. Run `bb environment show "$BB_ENVIRONMENT_ID" --json`. Check `.taskmd.yaml` directly in the supervisor’s environment `path` without following symlinks. If present, use that workspace. Auto requires a regular file and must stop on a symlink or other non-regular file. Explicit `tracker=taskmd` leaves an existing local config, including a symlink, to the CLI.
2. If the file is absent, check `isWorktree`. If false, go to step 4. If missing or not a boolean, stop and report it.
3. If true, run `bb project show <projectId> --json` with the environment’s project ID. In `sources`, use only the entry matching the environment’s `hostId`. If none matches, go to step 4. Check `.taskmd.yaml` at the root of that project checkout. Both modes require a regular file here: use that checkout if present, stop on a symlink or other non-regular file, and continue only if absent. Never substitute the primary machine, search other folders or copy configuration.
4. If neither eligible root has a config (including when there is no matching source), Auto uses bb Tasks. Explicit `tracker=taskmd` instead runs from the original supervisor workspace with normal CLI lookup. Never change trackers after a CLI error.

Use the chosen directory as the working directory only for taskmd commands, including `get`, `next` and permitted writes. Keep the thread, code checkout and Git base unchanged. Only the supervisor may write, and only with `trackerUpdates=on`. Before writing, confirm the tracker location has not changed and the task belongs to that checkout. Stop if unsure.

## Read one task

Run `taskmd get <id> --exact --format json`. Confirm the returned ID matches; read `content` and note `file_path`.

## List ready tasks

Run `taskmd next --status pending --format json`. Without the status filter, `next` also considers in-progress tasks. The default limit is five recommendations; increase `--limit` if needed. A task with unresolved direct children or unfinished dependencies is not ready.

For `next:<goal-id>`, add `--root <goal-id>`. Exclude the goal itself even when all its children are complete. Check parent links and keep only descendants unless the user explicitly included outside prerequisites. Report blockers outside scope. Increase `--limit` if filtering could hide ready work. If only the goal remains, report no ready work under it.

## Set status

Use `taskmd set <id> --status <status>`: `in-progress` at start, `in-review` when work is ready for review, `completed` after implementation lands or an investigation is accepted, and `blocked` when stopped. An open pull request or unlanded branch stays `in-review`. Use `--status completed`, not `--done`, which can mean `in-review` in `pr-review` mode. `set` does not have a JSON output flag.

## Add the report

Append a `## Delegate report` section to the task's Markdown body without changing its frontmatter. Include the reason if work stopped. Confirm `file_path` against the configured task directory and edit the task file in the intended tracker checkout, not a sibling worktree's copy. taskmd can read across worktrees by default, but `set` writes only to the current checkout's files.

## Create a sub-task

Use `taskmd add "<title>" --parent <id> --format json`. Add `--depends-on <id>` for a prerequisite (or comma-separated IDs for several). ID allocation is not locked; create sub-tasks one at a time and do not run another supervisor against the same store.

## Attach a thread

No attachment command. Include thread references in the report instead.
