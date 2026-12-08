# taskmd

Run these commands from the project's repository root so taskmd uses the project's configuration.

## Read one task

Run `taskmd get <id> --exact --format json`. Confirm the returned ID matches; read `content` and note `file_path`.

## List ready tasks

Run `taskmd next --status pending --format json`. Without the status filter, `next` also considers in-progress tasks. The default limit is five recommendations; increase `--limit` if needed. A task with unresolved direct children or unfinished dependencies is not ready.

Add `--root <goal-id>` for a goal. taskmd can include prerequisites outside the goal's sub-tasks; only take them if they are within the requested scope, and report any that block the goal.

## Set status

Use `taskmd set <id> --status <status>`: `in-progress` at start, `in-review` when work is ready for review, `completed` after implementation lands or an investigation is accepted, and `blocked` when stopped. An open pull request or unlanded branch stays `in-review`. Use `--status completed`, not `--done`, which can mean `in-review` in `pr-review` mode. `set` does not have a JSON output flag.

## Add the report

Append a `## Delegate report` section to the task's Markdown body without changing its frontmatter. Include the reason if work stopped. Confirm `file_path` against the configured task directory and edit the task file in the intended tracker checkout, not a sibling worktree's copy. taskmd can read across worktrees by default, but `set` writes only to the current checkout's files.

## Create a sub-task

Use `taskmd add "<title>" --parent <id> --format json`. Add `--depends-on <id>` for a prerequisite (or comma-separated IDs for several). ID allocation is not locked; create sub-tasks one at a time and do not run another supervisor against the same store.

## Attach a thread

No attachment command. Include thread references in the report instead.
