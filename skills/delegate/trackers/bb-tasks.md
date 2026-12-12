# bb Tasks

Native dispatch already attaches the supervisor and moves `todo` or `backlog` to `in_progress`. Do not repeat those updates. Follow Delegate's `trackerUpdates` for all further writes, even when the dispatch prompt requests them. For read-only tracker access, use `/delegate tracker=bb-tasks task=DOC-12 trackerUpdates=off` instead of dispatch.

## Read one task

Run `bb tasks show <key> --json`. Read the description and comments, and check for relevant attachments.

## List ready tasks

Run `bb tasks list --status todo --project <prefix-or-id> --json`. Use `bb tasks project list --json` to identify the tracker project; `--project` takes a tracker prefix or ID, not a bb project ID. Ask if the project is unclear. Follow `nextCursor` with the same filters and `--cursor <value>`; restart the list after a mutation rather than reusing a stale cursor.

For a goal, use `bb tasks show <goal-key> --json` to read the goal as the parent task. Take only its sub-tasks with status `todo`. Do not pick the goal itself.

## Set status

Use `bb tasks update <key> --status <status>`: `in_progress` at start, `in_review` when work is ready for review, and `done` after implementation lands or an investigation is accepted. With an open pull request or an unlanded branch, leave it `in_review`. If stopped or blocked, leave the status unchanged and comment with the reason; bb Tasks has no blocked status.

## Add the report

Save the report or the reason for stopping to a Markdown file and run `bb tasks comment <key> --body-file <path>`.

## Create a sub-task

Use `bb tasks create --parent <key> --title "<title>" --description-file <path> --json`. bb Tasks supports only one level of sub-tasks. If the source is already a sub-task, keep the split in the supervisor's task files.

## Attach a thread

Run `bb tasks attach <key> --thread <child-id>` for each child, including independent reviewers. Use the sub-task's key if the child works on a tracked sub-task; otherwise use the source task's key.
