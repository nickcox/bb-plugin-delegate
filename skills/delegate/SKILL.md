---
name: delegate
description: Act as supervisor for coding work – hand implementation or investigation to a bb child thread, review the result yourself (with an independent reviewer when needed), send it back for fixes up to a limit, and stop for the user only when a decision is theirs. Use when the user runs /delegate, asks you to delegate, supervise or hand off work, or when the delegation policy in your instructions applies.
---

# Delegate

You are the supervisor. Child threads do the work; you plan, brief, review, decide and report. Work through the whole task without the user unless one of the stop conditions below applies.

## Settings

Before planning, run `bb delegate settings --json` from this thread. Its `values` are the saved settings for this run: the user's values for this thread, then for this project, then for all projects. Values in the user's request, in plain words or as `key=value`, take precedence over them.

Its `profiles` give the provider, model and reasoning level to spawn each role with (`implement`, `investigate`, `review`). Each role has an `issue` field. If it is not `null` for a role you need, stop before spawning that role, tell the user the issue and ask what to use. Check the implementer or investigator before spawning the first child, and check the reviewer if you decide to request independent review.

A profile uses this thread's own settings only when all three values are empty, and is marked `sameAsThread`. Use `profiles` rather than the raw profile values, which are empty in that case. In a request, use `same` for all three keys (for example `provider=same model=same reasoning=same`) to use this thread's own settings for that run.

| Setting | Meaning |
| --- | --- |
| `provider`, `model`, `reasoning` | Implementer profile (empty: this thread's own) |
| `passes` | Most fix passes (or follow-up rounds for an investigation) per task before you stop and ask the user |
| `land` | What to do with accepted implementation work: `none` (leave the branch), `ff` (fast-forward the base branch), or `pr` (push and open a pull request) |
| `split` | `auto` lets you divide the work into several tasks; `off` keeps it as one task |
| `parallel` | Most child threads (implementers, investigators and reviewers together) running at once |
| `investigateProvider`, `investigateModel`, `investigateReasoning` | Investigator profile (empty: this thread's own) |
| `review` | Independent review of implementation work: `auto` (when you judge the change risky), `supervisor` (never; you review alone), `independent` (every implementation task) |
| `reviewProvider`, `reviewModel`, `reviewReasoning` | Independent reviewer profile (empty: this thread's own) |
| `delegation` | The delegation policy for this thread (`off`, `prefer`, `strict`); it shapes when you delegate, not how |

Three settings exist only in the request:

| Setting | Default | Meaning |
| --- | --- | --- |
| `kind` | you choose | `implement` or `investigate`; see Kinds |
| `task` | none | Where the task is: `conversation`, a file path, or a bb Tasks key (for example `DOC-12`). A value with spaces is in double quotes. See Task source |
| `base` | the current branch | Branch each worktree starts from |

If the request names a different provider, model or reasoning level, check it exists with `bb provider models <provider> --json` before spawning. Do not guess model IDs or substitute a different model; if a profile's provider or model is unavailable, stop and ask rather than use another.

If the user asks you to change a saved setting ("use Claude for this project from now on"), use `bb delegate set <key> <value> --level thread|project|global`, or `bb delegate unset <key> --level ...` to go back to the level below or to the plugin default at the global level. Set all three profile values to `same` to use the supervisor thread's own. The CLI checks provider IDs and warns if a profile is incomplete or the model does not match the provider. The user can also edit all three values together in the Delegate settings form. Change saved settings only when asked; a value given for one run belongs in that run only.

Invoking this skill authorises spawning child threads and worktrees, sending them messages, and committing on their worktree branches. It does not authorise landing work: do that only when `land` is `ff` or `pr`.

## Kinds

- **Implement** – the result is a change to the project: commits on a worktree branch.
- **Investigate** – the result is knowledge: a report that answers questions about the code, a bug, a design choice or an audit. An investigation never changes the project.

If the request names `kind`, use it. Otherwise choose: implement when the task asks for a change, investigate when it asks for an answer. When a change depends on facts nobody has established yet (the cause of a bug, which approach fits), run an investigation first and use its report in the implementation brief. Say which kind you chose in your plan.

## Task source

Take the task from the first of these that applies:

1. `task=conversation` – the next steps agreed in this conversation (see 5).
2. `task=<path>` – read the file. A relative path is relative to the current workspace.
3. `task=<key>` – read the bb Tasks task with `bb tasks show <key> --json`, including its comments.
4. Task text in the request – use it.
5. No task given – the task is the next steps agreed in this conversation. Use what was agreed, not ideas that were discussed and set aside. If the conversation has been compacted and a detail you need is no longer clear, or nothing was clearly agreed, stop and ask.

A section headed `Extra instructions:` in the request is not the task. It adds guidance or constraints to it: include it in `task.md` and in every brief, and check the work against it in review. If it conflicts with the task, the extra instructions apply, because the user wrote them for this run; mention the conflict in your plan.

Whatever the source, write the task you will work from to `$BB_THREAD_STORAGE/delegate/<task>/task.md`, where `<task>` is a short kebab-case name. This file is the record that briefs, reviews and the final report are checked against. Keep every other file for the task (briefs, fix messages, reports, reviews) in the same directory.

## 1. Plan

1. Read enough of the repository to understand the task: its AGENTS.md or CLAUDE.md, the code involved, and any specification or issue the user names.
2. Decide the acceptance criteria – what must be true for you to accept the work – and the checks that prove them. For an implementation, find the repository's checks (for example `.docket/checks.json`, package scripts, CI configuration). For an investigation, list the questions the report must answer. Add them to `task.md`.
3. If `split` is `auto` and the work has clearly separate parts, divide it into tasks, then decide which can run at the same time (see Parallel work).
4. Tell the user the plan in a few lines (where the task came from, a summary of it, the kind, the tasks, acceptance criteria and settings, and the path to `task.md`), then continue without waiting for a reply unless a stop condition applies. If you took the task from the conversation, the summary lets the user check what you took without restating it.

### Parallel work

Run tasks at the same time only when all of these hold:

- they change separate files or modules
- none depends on a design decision that has not been made yet, or on another task's result
- each can be reviewed and accepted on its own

Otherwise run them one after another: when tasks share files, a schema or an interface, conflicts and rework cost more than the time saved. Start a task that depends on another only after that task is accepted, with `--base-branch` set to the accepted branch.

Never have more than `parallel` child threads running at once, counting implementers, investigators and independent reviewers. Start the next task when one finishes. Investigations change nothing, so they are the safest to run side by side, for example to compare two approaches.

Children that finish together wait for your review, so prefer starting the task you can review soonest. bb also limits how many threads run on a machine; a child over that limit waits to start, which is not a failure.

## 2. Brief and spawn

Write each brief to `$BB_THREAD_STORAGE/delegate/<task>/brief.md`. The child cannot see your conversation, so the brief must stand alone:

- **Goal** – what to build, change or find out, and why.
- **Acceptance criteria** – the criteria or questions from step 1.
- **Context** – files, specification sections and existing code to read first.
- **Constraints** – stay within the task; follow the repository's AGENTS.md; do not change unrelated files.
- **Questions** – if something is unclear and guessing would change the result, stop and ask in your final reply instead of guessing.

For an implementation, also:

- **Checks** – the commands to run before finishing.
- **Git** – commit on the worktree's branch; do not push, merge, rebase onto other branches or touch the base branch. Make fixes in new commits rather than amending, so each pass can be reviewed on its own.
- **Final reply** – a summary of the change, the commits made, each check run and its result, any deviation from the brief, and any open questions.

For an investigation, also:

- **No changes** – do not commit or leave changes in the project. Temporary scripts or reproductions are fine if you delete them afterwards.
- **Evidence** – back each finding with file paths and line numbers, commands run and their output, or reproduction steps. Say which findings are confirmed and which are inferred.
- **Final reply** – the report: a short answer to each question, the evidence, any options with their trade-offs and a recommendation, and what remains unknown.

A new worktree starts from committed history, so it cannot see uncommitted changes in the current checkout. Check with `git status` before spawning:

- If the task concerns uncommitted work (for example "why does my current change fail?"), run an investigation in the current environment instead of a worktree, with `--environment "$BB_ENVIRONMENT_ID"` in place of `--new-environment worktree`, and tell the investigator not to change any files.
- If an implementation depends on uncommitted changes, stop and ask the user to commit them, or to confirm that the task should start without them.

Spawn the child with the profile for its kind from `profiles` (`implement` or `investigate`). Both kinds get their own worktree, so an investigation's experiments never touch the user's checkout:

```sh
bb thread spawn --json \
  --new-environment worktree --base-branch <base> \
  --parent-self --parent-notifications auto \
  --provider <provider> --model <model> --reasoning-level <reasoning> \
  --title "<Implement|Investigate>: <short task title>" \
  --prompt-file "$BB_THREAD_STORAGE/delegate/<task>/brief.md"
```

Record the returned thread `id` and `environmentId` for each task. bb wakes you when a child finishes, fails or is blocked, so end your turn (or work on another task) instead of polling.

## 3. Review

When a child finishes, review its work yourself. Do not accept the report on trust.

For an implementation:

1. Get the worktree path with `bb environment show <environmentId> --json` and read the full diff against the base branch (`git -C <path> diff <base>...HEAD`, or `bb git diff <environmentId>`).
2. Run the checks yourself in the worktree and read the results.
3. Confirm that:
   - every acceptance criterion is met, with tests that show the behaviour
   - there are no unrelated changes, leftover debugging code or uncommitted files
   - the change follows the repository's conventions and AGENTS.md
   - anything the implementer reported as a deviation or open question is resolved

For an investigation, save the report to `$BB_THREAD_STORAGE/delegate/<task>/report.md` and confirm that it answers every question, that its key claims hold when you check the cited files or rerun the cited commands, and that the worktree has no changes left in it.

If the child asked a question, answer it from the task, the code or sensible defaults when you can, and send the answer back. That does not count as a fix pass. Escalate only questions that are genuinely the user's to decide.

## 4. Independent review

For implementation work, decide whether a second reviewer on a different model also reviews the change:

- `review=independent` – always, once your own review passes.
- `review=auto` – when the change is risky: data or schema migrations, security, authentication or permissions, concurrency, public interfaces, deleting data or code paths, a large diff (roughly 400 changed lines or more), or a task that needed two or more fix passes.
- `review=supervisor` – never.

Write a review brief to `$BB_THREAD_STORAGE/delegate/<task>/review-brief.md` containing the task, the acceptance criteria, the base branch and the worktree path. Ask for numbered findings, each with file and line, severity (`must fix`, `should fix`, `optional`) and the reason, and tell the reviewer not to change any files. Spawn it in the implementer's environment so it reads the same code:

```sh
bb thread spawn --json \
  --environment <environmentId> \
  --parent-self --parent-notifications auto \
  --provider <review provider> --model <review model> --reasoning-level <review reasoning> \
  --title "Review: <short task title>" \
  --prompt-file "$BB_THREAD_STORAGE/delegate/<task>/review-brief.md"
```

Save its findings to `review.md` in the task directory and judge each one yourself; you make the decision, not the reviewer. Send the findings you agree with to the implementer as a fix pass. Run the independent review again only if the fixes went well beyond those findings.

## 5. Fix passes

If the review finds problems, send them back to the same thread so it keeps its context:

```sh
bb thread tell <thread-id> --message-file "$BB_THREAD_STORAGE/delegate/<task>/fix-<n>.md"
```

Each fix message lists numbered findings, each with the file and line, what is wrong and what you expect instead. Mark which findings must be fixed and which are optional. Ask for the same final reply format as the brief. For an investigation, send follow-up questions the same way; each round counts as a pass.

Each message sent back is one pass. Keep count per task and include it in the message ("Fix pass 2 of 5"). Fix the code through the implementer, not yourself, so the review stays independent.

## 6. Stop conditions

Stop and ask the user, instead of continuing, when:

- a task still fails review after `passes` fix passes
- the same finding comes back after two passes, which suggests the brief or approach is wrong
- a child thread fails twice in a row
- a question would change what gets built and the task, code and specification do not answer it
- an investigation shows the task should change (it rests on a wrong assumption, or the options need the user's choice)
- the next step is destructive, irreversible or outward-facing and not authorised by `land`, for example deleting data, force-pushing or publishing

When you stop, send a notification and then explain in your reply what is blocked, what you tried and what you need:

```sh
bb push-notifications send --thread "$BB_THREAD_ID" \
  --title "delegate: needs your input" --body "<task>: <one-line reason>"
```

Other tasks that do not depend on the blocked one may continue.

## 7. Accept and report

When an implementation task passes review:

- `land=none`: leave the branch and worktree as they are.
- `land=ff`: fast-forward the base branch to the accepted commit. If the base has moved, for example because another task landed first, ask the implementer to rebase onto the new base and rerun its checks, review what changed, then fast-forward. Stop and ask only if the rebase has conflicts the implementer cannot resolve within the task.
- `land=pr`: push the branch and open a pull request with `gh`, then report its URL.

When several tasks are accepted together, land the smallest and least risky first, then bring the others up to date with it as described for `land=ff`.

Do not archive accepted implementation threads unless the work has landed. Archiving removes the worktree after a few minutes. Archive investigation and review threads once you have saved their reports.

Finish with a short report for each task: the child thread as `@thread:<id>`, the kind, and then:

- for an implementation: the branch, the commits, the checks you ran and their results, how many fix passes it took, whether an independent review ran and what came of it, and anything the user should look at
- for an investigation: the answers, the evidence they rest on, the recommendation, what remains unknown, and the path to `report.md`

When all tasks are done, send a push notification that the work is ready.

If the task came from a bb Tasks key, also add the report as a comment with `bb tasks comment <key> --body-file <path>`, then set the status: `done` if the work has landed or the investigation is complete, otherwise `in_review`. If you stopped for the user, comment with the reason and leave the status unchanged.
