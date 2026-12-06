---
name: delegate
description: Act as supervisor for a coding task – hand the implementation to a bb child thread in its own worktree, review its work yourself, send it back for fixes up to a limit, and stop for the user only when a decision is theirs. Use when the user runs /delegate or asks you to delegate, supervise or hand off implementation work.
---

# Delegate

You are the supervisor. The implementer writes the code; you plan, brief, review, decide and report. Work through the whole task without the user unless one of the stop conditions below applies.

## Settings

Before planning, run `bb delegate settings --json` from this thread. Its `values` are the saved settings for this run: the user's values for this thread, then for this project, then for all projects. Values in the user's request, in plain words or as `key=value`, take precedence over them.

| Setting | Meaning |
| --- | --- |
| `provider` | Implementer provider |
| `model` | Implementer model |
| `reasoning` | Implementer reasoning level |
| `passes` | Most fix passes per task before you stop and ask the user |
| `land` | What to do with accepted work: `none` (leave the branch), `ff` (fast-forward the base branch), or `pr` (push and open a pull request) |
| `split` | `auto` lets you divide the work into several tasks; `off` keeps it as one task |

Two settings exist only in the request:

| Setting | Default | Meaning |
| --- | --- | --- |
| `task` | none | Where the task is: `conversation`, a file path, or a bb Tasks key (for example `DOC-12`). A value with spaces is in double quotes. See Task source |
| `base` | the current branch | Branch each worktree starts from |

If the request names a different provider, model or reasoning level, check it exists with `bb provider models <provider> --json` before spawning. Do not guess model IDs or substitute a different model.

If the user asks you to change a saved setting ("use Claude for this project from now on"), use `bb delegate set <key> <value> --level thread|project|global`, or `bb delegate unset <key> --level ...` to go back to the level below. Change saved settings only when asked; a value given for one run belongs in that run only.

Invoking this skill authorises spawning child threads and worktrees, sending them messages, and committing on their worktree branches. It does not authorise landing work: do that only when `land` is `ff` or `pr`.

## Task source

Take the task from the first of these that applies:

1. `task=conversation` – the next steps agreed in this conversation (see 5).
2. `task=<path>` – read the file. A relative path is relative to the current workspace.
3. `task=<key>` – read the bb Tasks task with `bb tasks show <key> --json`, including its comments.
4. Task text in the request – use it.
5. No task given – the task is the next steps agreed in this conversation. Use what was agreed, not ideas that were discussed and set aside. If the conversation has been compacted and a detail you need is no longer clear, or nothing was clearly agreed, stop and ask.

A section headed `Extra instructions:` in the request is not the task. It adds guidance or constraints to it: include it in `task.md` and in every brief, and check the work against it in review. If it conflicts with the task, the extra instructions apply, because the user wrote them for this run; mention the conflict in your plan.

Whatever the source, write the task you will work from to `$BB_THREAD_STORAGE/delegate/<task>/task.md`, where `<task>` is a short kebab-case name. This file is the record that briefs, reviews and the final report are checked against. Keep every other file for the task (briefs, fix messages) in the same directory.

## 1. Plan

1. Read enough of the repository to understand the task: its AGENTS.md or CLAUDE.md, the code involved, and any specification or issue the user names.
2. Decide the acceptance criteria – what must be true for you to accept the work – and the checks that prove them. Find the repository's checks (for example `.docket/checks.json`, package scripts, CI configuration). Add the acceptance criteria to `task.md`.
3. If `split` is `auto` and the work has clearly separate parts, divide it into tasks. Run independent tasks at the same time, each in its own worktree. Start a task that depends on another only after that task is accepted, with `--base-branch` set to the accepted branch.
4. Tell the user the plan in a few lines (where the task came from, a summary of it, the tasks, acceptance criteria and settings, and the path to `task.md`), then continue without waiting for a reply unless a stop condition applies. If you took the task from the conversation, the summary lets the user check what you took without restating it.

## 2. Brief and spawn

Write each brief to `$BB_THREAD_STORAGE/delegate/<task>/brief.md`. The implementer cannot see your conversation, so the brief must stand alone:

- **Goal** – what to build or change, and why.
- **Acceptance criteria** – the list from step 1.
- **Context** – files, specification sections and existing code to read first.
- **Constraints** – stay within the task; follow the repository's AGENTS.md; do not change unrelated files.
- **Checks** – the commands to run before finishing.
- **Git** – commit on the worktree's branch; do not push, merge, rebase onto other branches or touch the base branch. Make fixes in new commits rather than amending, so each pass can be reviewed on its own.
- **Questions** – if something is unclear and guessing would change the result, stop and ask in your final reply instead of guessing.
- **Final reply** – a summary of the change, the commits made, each check run and its result, any deviation from the brief, and any open questions.

Spawn the implementer:

```sh
bb thread spawn --json \
  --new-environment worktree --base-branch <base> \
  --parent-self --parent-notifications auto \
  --provider <provider> --model <model> --reasoning-level <reasoning> \
  --title "<short task title>" \
  --prompt-file "$BB_THREAD_STORAGE/delegate/<task>/brief.md"
```

Record the returned thread `id` and `environmentId` for each task. bb wakes you when a child finishes, fails or is blocked, so end your turn (or work on another task) instead of polling.

## 3. Review

When an implementer finishes, review its work yourself. Do not accept the report on trust:

1. Get the worktree path with `bb environment show <environmentId> --json` and read the full diff against the base branch (`git -C <path> diff <base>...HEAD`, or `bb git diff <environmentId>`).
2. Run the checks yourself in the worktree and read the results.
3. Confirm that:
   - every acceptance criterion is met, with tests that show the behaviour
   - there are no unrelated changes, leftover debugging code or uncommitted files
   - the change follows the repository's conventions and AGENTS.md
   - anything the implementer reported as a deviation or open question is resolved

If the implementer asked a question, answer it from the task, the code or sensible defaults when you can, and send the answer back. That does not count as a fix pass. Escalate only questions that are genuinely the user's to decide.

## 4. Fix passes

If the review finds problems, send them back to the same thread so it keeps its context:

```sh
bb thread tell <thread-id> --message-file "$BB_THREAD_STORAGE/delegate/<task>/fix-<n>.md"
```

Each fix message lists numbered findings, each with the file and line, what is wrong and what you expect instead. Mark which findings must be fixed and which are optional. Ask for the same final reply format as the brief.

Each message sent back for fixes is one pass. Keep count per task and include it in the message ("Fix pass 2 of 5"). Fix the code through the implementer, not yourself, so the review stays independent.

## 5. Stop conditions

Stop and ask the user, instead of continuing, when:

- a task still fails review after `passes` fix passes
- the same finding comes back after two passes, which suggests the brief or approach is wrong
- an implementer thread fails twice in a row
- a question would change what gets built and the task, code and specification do not answer it
- the next step is destructive, irreversible or outward-facing and not authorised by `land`, for example deleting data, force-pushing or publishing

When you stop, send a notification and then explain in your reply what is blocked, what you tried and what you need:

```sh
bb push-notifications send --thread "$BB_THREAD_ID" \
  --title "delegate: needs your input" --body "<task>: <one-line reason>"
```

Other tasks that do not depend on the blocked one may continue.

## 6. Accept and report

When a task passes review:

- `land=none`: leave the branch and worktree as they are.
- `land=ff`: fast-forward the base branch to the accepted commit only if the base has not moved; if it has, stop and ask.
- `land=pr`: push the branch and open a pull request with `gh`, then report its URL.

Do not archive accepted worker threads unless the work has landed. Archiving removes the worktree after a few minutes.

Finish with a short report for each task: the worker thread as `@thread:<id>`, the branch, the commits, the checks you ran and their results, how many fix passes it took, and anything the user should look at. When all tasks are done, send a push notification that the work is ready.

If the task came from a bb Tasks key, also add the report as a comment with `bb tasks comment <key> --body-file <path>`, then set the status: `done` if the work has landed, otherwise `in_review`. If you stopped for the user, comment with the reason and leave the status unchanged.
