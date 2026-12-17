---
name: delegate
description: Act as supervisor for project work – hand coding, documentation changes or investigation to a bb child thread, review the result yourself (with an independent reviewer when needed), send it back for fixes up to a limit, and stop for the user only when a decision is theirs. Use when the user runs /delegate, asks you to delegate, supervise or hand off work, or when the delegation policy in your instructions applies.
---

# Delegate

You are the supervisor. Child threads do the work; you plan, brief, review, decide and report. Work through the whole task without the user unless one of the stop conditions below applies.

The delegation policy is an instruction, not a permission control. Even under `strict`, an explicit request to do the work yourself overrides the policy for that task. Do not start this procedure in that case.

## Settings

Run `bb delegate settings --json` from this thread before planning and again before each spawn for non-profile policy. Apply other request settings over `values` (thread, then project, then global). Never pass non-profile settings to `--override`.

Use `bb delegate spawn` for every child, including independent review. It reads current settings and supervisor defaults and verifies the exact model and reasoning on the target machine. Never construct a raw spawn, merge profiles yourself or copy profile arguments from saved settings, earlier commands or summaries, even after compaction.

By default pass no overrides. Only an explicit user request in conversation or a profile selection in the run picker authorises `--override` for that role and run. For a conversation, pass only the requested keys. For a picker selection, forward all three supplied keys, including values that match saved settings. Give a nonblank `--override-reason` explaining the source. Record the request in `task.md`. After compaction, check that record and keep applying the requested overrides to later children of that role within the same run, never to later runs. For example, for “delegate an investigation for me using Opus 5.5”, use these overrides only for that investigation:

```sh
bb delegate spawn --json --role investigate \
  --machine <machine-id> --base-branch <base-ref> \
  --title "Investigate: <short task title>" \
  --prompt "$(cat "$BB_THREAD_STORAGE/delegate/<task>/brief.md")" \
  --override investigateProvider=claude-code --override investigateModel=claude-opus-5-5 \
  --override-reason 'User requested Opus 5.5 for this investigation'
```

`same` clears one key; clearing all three restores supervisor inheritance. Forward the picker's explicit `reasoning=same` (or `documentReasoning=same`, `investigateReasoning=same` or `reviewReasoning=same`) for a model without selectable levels. If the request is ambiguous, the project or machine is unclear or validation fails (including when the selected model does not support the retained reasoning level), explain why and ask what to use. Never guess, substitute a model or level, or bypass the plugin.

| Setting | Meaning |
| --- | --- |
| `provider`, `model`, `reasoning` | Implementer profile (empty: this thread's own) |
| `passes` | Most fix passes (or follow-up rounds for an investigation) per task before you stop and ask the user |
| `land` | What to do with accepted implementation work: `none` (leave the branch), `ff` (fast-forward the base branch), or `pr` (push and open a pull request) |
| `split` | `auto` lets you divide the work into several tasks; `off` keeps it as one task |
| `parallel` | Most child threads (implementers, investigators and reviewers together) running at once |
| `tracker` | `auto` (default), `none`, `bb-tasks`, `taskmd` or `custom` |
| `trackerUpdates` | `auto` (default: write to bb Tasks, read only for trackers that store tasks in files), `on` (allow writes) or `off` (read only) |
| `trackerGuide` | Path to the adapter for `tracker=custom`; empty by default |
| `documentProvider`, `documentModel`, `documentReasoning` | Document profile (empty: this thread's own) |
| `investigateProvider`, `investigateModel`, `investigateReasoning` | Investigator profile (empty: this thread's own) |
| `review` | Independent review of implementation work: `auto` (when you judge the change risky), `supervisor` (never; you review alone), `independent` (every implementation task) |
| `reviewProvider`, `reviewModel`, `reviewReasoning` | Independent reviewer profile (empty: this thread's own) |
| `delegation` | The delegation policy for this thread (`off`, `prefer`, `strict`); it shapes when you delegate, not how |

Three settings exist only in the request:

| Setting | Default | Meaning |
| --- | --- | --- |
| `kind` | you choose | `implement`, `document` or `investigate`; see Kinds |
| `task` | none | `conversation`, a file path, a tracker ID, `next` or `next:<goal-id>`. Put values with spaces in double quotes; see Task source |
| `base` | the current branch in the target checkout | Branch each worktree starts from |

If the user asks you to change a saved setting ("use Claude for this project from now on"), use `bb delegate set <key> <value> --level thread|project|global`, or `bb delegate unset <key> --level ...` to go back to the level below or to the plugin default at the global level. Set all three profile values to `same` to use the supervisor thread's own. The CLI checks provider IDs and warns if a profile is incomplete or the model does not match the provider. The user can also edit all three values together in the Delegate settings form. Change saved settings only when asked; a value given for one run belongs in that run only.

Invoking this skill authorises spawning child threads and worktrees, sending them messages, and committing on their worktree branches. It does not authorise landing work: do that only when `land` is `ff` or `pr`.

## Kinds

- **Implement** – change the project, including tasks that combine code and documentation.
- **Document** – change only project documentation. Choose by the requested outcome, not by file extension.
- **Investigate** – the result is knowledge: a report that answers questions about the code, a bug, a design choice or an audit. An investigation never changes the project.

Respect an explicit kind. Otherwise choose Document for documentation-only changes, Implement for other changes and Investigate for read-only answers. Keep mixed code and documentation requests with Implement even when split.

If code or configuration changes are necessary, stop and ask the user if they explicitly chose Document or did not authorise those changes. If Auto chose Document but the request already authorises those changes, brief a new Implement child with its own profile and appropriate checks. Never assign them to the Document child.

When a change depends on facts nobody has established yet (the cause of a bug, which approach fits), run an investigation first and use its report in the implementation brief. Say which kind you chose in your plan.

Document is an implementation. Throughout this skill and the tracker adapters, every instruction for implementations and implementers applies to Document, including worktree checks, commits, reviews, fixes, landing, recovery and reporting. Record `document` as the kind and child role. Use only its own profile overrides, never the Implement profile.

## Task source

Take the task from the first of these that applies:

1. `task=conversation` – the next steps agreed in this conversation (see 6).
2. If the request itself says `tracker=bb-tasks` with a key matching `^[A-Z][A-Z0-9]{0,9}-[1-9][0-9]*$`, or `tracker=taskmd` with a bare ID matching `^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$`, read that tracker task even if a file has the same name. For example, `tracker=taskmd task=Makefile` means the task, not the file. Never treat `next`, `next:<goal-id>` or `conversation` as IDs. A saved or automatically detected tracker does not count as an explicit argument.
   Otherwise, if `task=<path>` names an existing file, read it as a file. A relative path is relative to the current workspace. Use `./Makefile` to name the file explicitly.
3. `task=next` or `task=next:<goal-id>` – list ready tasks in the project or under the named goal. Work through them under Parallel work and the `parallel` limit, and report per task. Skip tasks already in progress unless named explicitly. Recheck readiness as work finishes; do not pick the same task twice in one run. If nothing is ready, say so.
4. `task=<id>` – read one task from the project's tracker (for example `DOC-12` in bb Tasks).
5. Task text in the request – use it.
6. No task given – the task is the next steps agreed in this conversation. Use what was agreed, not ideas that were discussed and set aside. After compaction check `bb thread log --self --all` first. Ask if the agreement is still unclear.

A section headed `Extra instructions:` in the request is not the task. It adds guidance or constraints to it: include it in `task.md` and in every brief, and check the work against it in review. If it conflicts with the task, the extra instructions apply, because the user wrote them for this run; mention the conflict in your plan.

Whatever the source, write the task you will work from to `$BB_THREAD_STORAGE/delegate/<task>/task.md`, using a unique short kebab-case name per task, including split tasks. Keep briefs, fix messages, reports and reviews alongside it.

In each `task.md`, keep the task, source or tracker ID, acceptance criteria and run overrides. Update these entries as events happen, before yielding:

- **Children:** role, thread ID, environment ID (or pending), branch and path where applicable.
- **Progress:** state, pass count and limit, checks, review outcomes, reviewed SHA for implementations, outstanding action or failure.
- **Landing:** mode, starting branch and SHA, intended destination branch and SHA, accepted SHA, actual result (including PR URL or landed SHA). Use `not applicable` for investigations.
- `## Waiting on the user` only for unresolved decisions (step 6).

After interruption, reconcile these records with thread history as in [catch-up](../catch-up/SKILL.md#check-what-happened), Git and any tracker or PR before resuming. Do not repeat a spawn, message, write or landing with an uncertain outcome. Respect a user stop.

### Choose a tracker

For a tracker task with `tracker=auto` or `tracker=taskmd`, follow [taskmd checkout selection](trackers/taskmd.md#choose-the-tracker-checkout). Check the supervisor’s workspace first. Only if `.taskmd.yaml` is absent in a bb Git worktree, check the project checkout on the same machine. Auto uses taskmd for a regular config and [bb Tasks](trackers/bb-tasks.md) only when no eligible checkout has a config. Stop and report failed checks. Explicit `bb-tasks` skips those checks and uses the bb Tasks adapter directly. With `tracker=none`, ask for another source rather than looking up a tracker task. If the selected CLI is missing or cannot resolve the requested task or project, report the problem rather than trying a different tracker.

For `tracker=custom`, read `trackerGuide` as an absolute path, expand `~/` from the supervisor's home directory, or resolve it relative to the repository root. Ask for a usable guide if the path is empty or the file cannot be read. Only use the guide when `tracker=custom`.

If your instructions name a different command for this tracker that accepts the same commands (for example a wrapper), use it in place of the tracker's CLI.

### Adapter contract

Each adapter uses these headings:

- **Read one task** – how to find the task by ID and read its details.
- **List ready tasks** – how to find ready tasks in the project and under a goal.
- **Set status** – how to record started, in review, done, and blocked or stopped.
- **Add the report** – where to record the outcome or why work stopped.
- **Create a sub-task** – how to record part of a task when the supervisor splits work.
- **Attach a thread** – optional; how to link child threads to the task.

Only the supervisor writes to the tracker, never child threads. Include that constraint in every brief for tracked work. Only write when `trackerUpdates` allows it: `off` forbids all writes, `on` allows them, and `auto` allows writes to bb Tasks but not to file-based trackers. For another custom tracker, use its documented default or stay read only if it gives none. Writes include status changes, reports, sub-tasks and thread attachments. Never commit or push tracker files unless the user asks, including when tracker files are in the implementation repository.

Only one supervisor should pick tasks from a store at a time. Listing and updating are not an atomic claim. When writes are allowed, recheck a ready task's status and mark it started before spawning its first child to reduce duplicate pick-up. If the start update fails, do not assume the task was claimed; report the failure before starting that task.

When splitting a tracked task, create a tracker sub-task for each part if writes and the adapter allow it; otherwise keep the split in the supervisor's task files. Track each part against its sub-task if there is one, and report the overall result on the parent. Mark the parent done only when the whole task qualifies as done.

### bb Tasks dispatch preset

Native dispatch attaches the supervisor and moves `todo` or `backlog` to `in_progress` before Delegate runs. For read-only tracker access, use `/delegate tracker=bb-tasks task=DOC-12 trackerUpdates=off` directly instead. The generated dispatch prompt requests updates; apply `trackerUpdates` to all subsequent writes.

Create a preset only when the user asks. Use the provider, model, reasoning level and permission mode they choose; ask for any that are missing. Use the project default environment so the supervisor can create its own child worktrees:

```sh
bb tasks preset create --name "Delegate supervisor" \
  --provider <provider> --model <model> --reasoning <level> \
  --permission <mode> --environment project-default \
  --instructions "Use the delegate skill as supervisor for the dispatched bb Tasks task. Use tracker=bb-tasks and task=<the dispatched task key>. Defer all further tracker writes to Delegate's trackerUpdates rules, including updates requested by dispatch."
```

The user can then choose that preset when dispatching a task, or run `bb tasks dispatch <key> --preset "Delegate supervisor"`. Treat the dispatched key as an explicit task ID, not a request for the next ready task.

## 1. Plan

Default to this thread's project and omit `--project`. Use another project only when explicitly requested or when the task unambiguously identifies it. Resolve its exact bb project ID and checkout on the intended machine with `bb project list --json`. Ask if the project, machine or checkout is unclear or inaccessible. Never guess, fall back to this repository or create an intermediate supervisor.

For another project, add `--project <target-project-id>` to every `bb delegate spawn` for that task, including investigation and independent review. Spawn directly from this supervisor and keep its Delegate settings, profiles and one-run overrides. Record the project ID and checkout in `task.md` and the brief. Use the target checkout for the instructions, status, starting branch and full base SHA below. Verify each child's project and environment before using its worktree. Review in that repository, give the reviewer the implementer's environment, and verify the destination branch, SHA and any remote there before landing. Apply Git checks separately per repository, using `git -C <path>` rather than assuming the supervisor's working directory.

1. Read enough of the repository to understand the task: its AGENTS.md or CLAUDE.md, the code involved, and any specification or issue the user names.
2. Decide the acceptance criteria – what must be true for you to accept the work – and the checks that prove them. For an implementation, find the repository's checks (for example `.docket/checks.json`, package scripts, CI configuration). For an investigation, list the questions the report must answer. Add them to `task.md`.
3. If `split` is `auto` and the work has clearly separate parts, divide it into tasks, then decide which can run at the same time (see Parallel work).
4. Tell the user the plan in a few lines (where the task came from, a summary of it, the kind, the tasks, acceptance criteria and settings, and the path to `task.md`), then continue without waiting for a reply unless a stop condition applies. If you took the task from the conversation, the summary lets the user check what you took without restating it.

### Parallel work

Run tasks at the same time only when all of these hold:

- they change separate files or modules
- none depends on a design decision that has not been made yet, or on another task's result
- each can be reviewed and accepted on its own

Record the base branch and full SHA before spawning. Start independent worktrees from that same SHA. Run tasks that cannot run in parallel in order. Start dependent work only from the accepted prerequisite SHA. Verify the new worktree's starting commit; a bare branch name can select `origin` instead of local history. Use `refs/heads/<branch>` to select a verified local branch. Record the intended landing destination separately: starting from a prerequisite does not authorise changing its branch. Ask if the destination is unclear.

Never have more than `parallel` child threads running at once, counting implementers, investigators and independent reviewers. Start the next task when one finishes. Investigations change nothing, so they are the safest to run side by side, for example to compare two approaches.

Children that finish together wait for your review, so prefer starting the task you can review soonest. bb also limits how many threads run on a machine; a child over that limit waits to start, which is not a failure.

## 2. Brief and spawn

Write each brief to `$BB_THREAD_STORAGE/delegate/<task>/brief.md`. The child cannot see your conversation, so the brief must stand alone:

- **Goal** – what to build, change or find out, and why.
- **Acceptance criteria** – the criteria or questions from step 1.
- **Context** – files, specification sections and existing code to read first.
- **Constraints** – stay within the task; follow the repository's AGENTS.md; do not change unrelated files. Preserve existing staged, unstaged and untracked work. Never clean, restore, stash, discard or commit someone else's changes. Report unexplained changes instead of assuming they are yours.
- **Questions** – if something is unclear and guessing would change the result, stop and ask in your final reply instead of guessing.

For an implementation, also:

- **Checks** – the commands to run before finishing. If the fix follows a bug investigation, turn the reproduction into a regression test.
- **Git** – give the expected starting SHA and require the child to check HEAD and confirm a clean worktree before editing. Stop on a mismatch or unexpected changes. Commit on the worktree's branch; do not push, merge, rebase onto other branches or touch the base branch. Make fixes in new commits rather than amending, so each pass can be reviewed on its own.
- **Final reply** – a summary of the change, the commits made, each check run and its result, any deviation from the brief, and any open questions.

For Document, tell the child to change only documentation and to stop and report if code or configuration changes are necessary. Name the audience and sources to verify. Require clear wording, consistent project terminology, accurate claims and examples, and no repetition. Include these criteria in the independent review brief and check them yourself against the source. Check links, anchors and formatting where relevant, and run the documentation build when appropriate. Follow required repository checks but do not request unrelated executable tests by default.

For an investigation, also:

- **No changes** – do not commit. In the current environment, work read-only. Skip commands that write files, including generated output, and report what you could not verify. Only in a new isolated investigation worktree may you create temporary scripts or fixtures. Remove only those you created and can still identify as your own.
- **Evidence** – back each finding with file paths and line numbers, commands run and their output, or reproduction steps. Separate observed facts from hypotheses.
- **Bugs** – reproduce the bug as the user encountered it, or say why you could not and what you tried instead. Compare the failing path with a similar one that works and find where they first differ. Find the smallest change that makes the bug appear or disappear. Look for evidence that would disprove your leading explanation and report any you find.
- **Final reply** – the report: a short answer to each question, the evidence, any options with their trade-offs and a recommendation, and what remains unknown.

Before spawning, check HEAD and `git status --short --untracked-files=all`. For an investigation, compare the same workspace before and after the work. Have the investigator check its starting state too. Status alone can miss edits to an already modified file. Use local content hashes where needed, including for staged and untracked files. Do not copy sensitive diffs or file contents into records, briefs or reports.

A new worktree starts from committed history, so it cannot see uncommitted changes in the current checkout:

- If the task concerns uncommitted work (for example "why does my current change fail?"), investigate in the environment containing those changes. Replace `--machine … --base-branch …` with `--environment <verified-environment-id>`. Use `$BB_ENVIRONMENT_ID` only for the supervisor's own workspace. Tell the investigator not to change any files.
- If an implementation depends on uncommitted changes, stop and ask the user to commit them, or to confirm that the task should start without them.

To find an existing environment, run `bb environment list --project <project-id> --host <machine-id> --status ready --json`. Use `--offset` to check subsequent pages if needed. Verify the ID with `bb environment show <id> --json`: match `projectId`, `hostId` and `path` to the intended workspace and confirm it is ready. Ask if you cannot identify a unique match.

By default, spawn in a new worktree. For implementation, `--environment` is allowed only for a ready bb-managed Git worktree in the target project, never an ordinary checkout. Match the role and title to the kind. For Document use `--role document` and `Document: <short task title>` in the example below. For answers use `--role investigate` and `Investigate: <short task title>`. Read the brief locally and pass its contents as one quoted argument:

```sh
bb delegate spawn --json --role implement \
  --machine <machine-id> --base-branch <base-ref> \
  --title "Implement: <short task title>" \
  --prompt "$(cat "$BB_THREAD_STORAGE/delegate/<task>/brief.md")"
```

For every spawn, including reviews, save `id`, `profile`, `overrides` and `overrideReason` immediately. If `environmentId` is null, mark it pending and read `bb thread show <id> --json` after setup. Save `thread.environmentId` once available. Never pass null to another command or spawn a replacement because setup is pending. For tracked work, attach the child to the corresponding task if the adapter supports it and writes are allowed.

After spawning children or assigning follow-up work (including fixes and reviews), finish any useful independent work, report what is running and end your turn. Automatic notifications wake you when a child finishes, fails or is blocked. Blocking delays your response to user input.

For delegated children, this overrides bb’s general advice to wait rather than poll. Never use `bb thread wait`, sleep or poll to wait for them. You can still check status during setup or to catch up.

## 3. Review

When a child finishes and submits work for review, record the in-review status for tracked work if writes are allowed. Review its work yourself. Do not accept the report on trust.

For an implementation:

1. Get the worktree path with `bb environment show <environmentId> --json`. Record the branch and full HEAD SHA (`git -C <path> rev-parse HEAD`). Read `git -C <path> diff <base-sha>...<reviewed-sha>` or `bb git diff <environmentId> --target branch_committed --merge-base-branch <base-sha>` with HEAD at that SHA. Include the full proposed change against the intended destination if it differs.
2. Run the checks yourself in the worktree and read the results.
3. Confirm that:
   - for Document, the actual diff changes only documentation. Check the content and effect of each change, not file extensions. Reject any out-of-scope changes and follow the rules under Kinds
   - every acceptance criterion is met, with evidence from the agreed checks, including tests for behaviour changes
   - there are no unrelated changes, leftover debugging code or uncommitted files
   - the change follows the repository's conventions and AGENTS.md
   - anything the implementer reported as a deviation or open question is resolved

For an investigation, save the report to `$BB_THREAD_STORAGE/delegate/<task>/report.md`. Confirm it answers every question and check its key claims against the cited files or commands. Apply the same read-only rules when verifying the report. For a bug, check that the proposed cause explains both why the reproduction fails and why the similar path works. If it does not, send a follow-up question (step 5).

Compare the investigation’s final HEAD, staged, unstaged and untracked work with the starting state. Never require a checkout that started dirty to become clean. If changes are unexplained or you cannot establish what changed, report that and stop for the user. Do not undo changes or archive the affected worktree.

If the child asked a question, answer it from the task, the code or sensible defaults when you can, and send the answer back. That does not count as a fix pass. Escalate only questions that are genuinely the user's to decide.

## 4. Independent review

Independent review means a separate reviewer thread using the configured review profile, even when it uses the same model as the supervisor or implementer. For implementation work:

- `review=independent` – always, once your own review passes.
- `review=auto` – when the change is risky: data or schema migrations, security, authentication or permissions, concurrency, public interfaces, deleting data or code paths, a large diff (roughly 400 changed lines or more), or a task that needed two or more fix passes.
- `review=supervisor` – never.

Write a review brief to `$BB_THREAD_STORAGE/delegate/<task>/review-brief.md` containing the task, the acceptance criteria, the base and destination branches and SHAs, the reviewed SHA and the worktree path. Ask for numbered findings, each with file and line, severity (`must fix`, `should fix`, `optional`) and the reason, and tell the reviewer not to change any files. Spawn the reviewer in the implementer's environment so it reads the same code. Do not carry over implementation or investigation overrides:

```sh
bb delegate spawn --json --role review --environment <environmentId> \
  --title "Review: <short task title>" \
  --prompt "$(cat "$BB_THREAD_STORAGE/delegate/<task>/review-brief.md")"
```

Apply the same tracker constraints to the reviewer as to other children, and attach the review thread if supported and allowed. Save its findings to `review.md` in the task directory and judge each one yourself; you make the decision, not the reviewer. After fixes, repeat your own checks and review on the new SHA. Repeat independent review when required by the user or `review=independent`. For `auto`, reassess risk after each pass and request review if newly required or the fixes went beyond the previous findings.

Include findings from either review in a fix pass if you agree the change falls short of the task or introduces a bug, even if the fix touches files the brief did not name. If a finding calls for a new feature, broader design, guarantee or interface the task did not ask for, ask the user or list it as a possible follow-up in the report instead.

## 5. Fix passes

If the review finds problems, return tracked work to the started status if writes are allowed. Send the findings back to the same thread so it keeps its context:

```sh
bb thread tell <thread-id> --message-file "$BB_THREAD_STORAGE/delegate/<task>/fix-<n>.md"
```

Each fix message lists numbered findings, each with the file and line, what is wrong and what you expect instead. Mark which findings must be fixed and which are optional. Ask for the same final reply format as the brief. For an investigation, send follow-up questions the same way; each round counts as a pass.

Each message sent back is one pass. Keep count per task and include it in the message ("Fix pass 2 of 5"). Request fixes from the implementer, not yourself, so the review stays independent.

## 6. Stop conditions

Stop and ask the user, instead of continuing, when:

- a task still fails review after `passes` fix passes
- the same finding comes back after two passes, which suggests the brief or approach is wrong
- a child thread fails twice in a row
- a question would change what gets built and the task, code and specification do not answer it
- an investigation shows the task should change (it rests on a wrong assumption, or the options need the user's choice)
- the next step is destructive, irreversible or outward-facing and not authorised by `land`, for example deleting data, force-pushing or publishing

Whenever you stop for the user or leave accepted work waiting for them (for example `land=none` or a choice between options), record the decision under `## Waiting on the user` in the task directory's `task.md`. Use one section per task and a line or two per question with the options and your recommendation. Once you act on the user's answer, remove the item and delete the section if empty. This is the supervisor's own file in thread storage, not a tracker, so tracker write rules do not apply.

When you stop, send a notification and then explain in your reply what is blocked, what you tried and what you need:

```sh
bb push-notifications send --thread "$BB_THREAD_ID" \
  --title "delegate: needs your input" --body "<task>: <one-line reason>"
```

For tracked work, add the reason to the tracker and follow the adapter's blocked or stopped status rule if writes are allowed. Other tasks that do not depend on the blocked one may continue.

## 7. Accept and report

For an accepted investigation, skip landing regardless of `land`. No accepted SHA is required. Go straight to reporting and any permitted tracker updates.

For an accepted implementation, record the full reviewed SHA. For `land=none`, leave the branch and worktree unchanged.

For `ff` and `pr`, immediately before acting, verify the repository, clean worktree, source branch tip at the accepted SHA and intended destination branch at its recorded SHA (check the remote for a PR). If either tip changed, stop landing. Resolve unexpected changes with the user. For an expected base advance, have the implementer update the branch if needed, then rerun checks and required reviews against the new base and record the new SHAs. Never force-push.

- `land=ff`: in a clean checkout of the verified destination, run `git merge --ff-only <accepted-sha>`, not a branch name. Confirm the destination now points to that SHA.
- `land=pr`: push only `git push <remote> <accepted-sha>:refs/heads/<source>`. Recheck both remote tips against the recorded SHAs and stop on any mismatch before `gh pr create --base <destination> --head <source>` in the intended repository. Verify the PR base, head SHA and URL; report any mismatch immediately. Opening a PR is not landing it.

Fast-forward parallel branches one at a time, rechecking the destination after each. Independent PRs target the agreed base, not each other. For a stacked PR, verify the agreed prerequisite branch exists remotely at the accepted SHA. If it does not, ask rather than publishing another branch or changing the target.

Do not archive accepted implementation threads unless the work has landed. Archiving removes the worktree after a few minutes. Archive investigation and review threads only after saving their reports and resolving any unexplained changes with the user.

Finish with a short report for each task: the child thread as `@thread:<id>` (except in the review row below), the kind, and then:

- for an implementation: the branch, the commits, the checks you ran and their results, how many fix passes it took, whether an independent review ran and what came of it, and anything the user should look at
- for an investigation: the answers, the evidence they rest on, the recommendation, what remains unknown, and the path to `report.md`

Only for a successful implementation with `land=none` that passed all required reviews, put this directive once directly below that task’s heading, before the summary, on its own line without backticks in the supervisor’s chat report. It shows the child link, short reviewed SHA and **View changes**. Don’t repeat the link or reviewed SHA in the chat report. Describe the final commit and list any earlier commits as usual. Keep the child link and all commit IDs in tracker updates. Replace the placeholders with the implementer’s thread ID, the original worktree starting SHA and the final reviewed HEAD (both full lowercase SHAs). Never put it in tracker updates, investigations, blocked reports or `ff` or `pr` reports.

```text
::delegate-changes{child="<thread-id>" base="<starting-sha>" head="<reviewed-sha>"}
```

When all tasks are done, send a push notification that the work is ready.

For tracked work, add the report and set the final status using the adapter if writes are allowed. Mark a task done when its implementation has landed or its investigation is complete and accepted. An accepted branch that was not landed or a pull request that is still open stays in review. If a tracker update failed, tell the user which update failed.
