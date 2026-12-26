---
name: delegate
description: Act as supervisor for project work – hand coding, documentation changes or investigation to a bb child thread, review the result yourself (with an independent reviewer when needed), send it back for fixes up to a limit, and stop for the user only when a decision is theirs. Use when the user runs /delegate, asks you to delegate, supervise or hand off work, or when the delegation policy in your instructions applies.
---

# Delegate

You are the supervisor. Child threads do the work; you plan, brief, review, decide and report. Work through the whole task without the user unless one of the stop conditions below applies.

The delegation policy is an instruction, not a permission control. Even under `strict`, an explicit request to do the work yourself overrides the policy for that task. Do not start this procedure in that case.

## Settings

Run `bb delegate settings --json` from this thread before planning and again before each spawn to check saved profiles and policy. Apply other request settings over `values` (thread, then project, then global). Never pass non-profile settings to `--override`.

Only if the user explicitly names a team (`team=<name>` or in conversation), also run `bb delegate settings --json --team <name>` once before planning. Never infer a team. Record `teamId` in each `task.md` and pass `--team-id <id>` to every spawn this run, including reviews and after compaction. Never resolve the name again. Stop and ask if the name or ID is missing or unknown.

Read `profiles` for effective models including `--team` and `--override`. `values`, `sources` and `summary` describe saved settings.

Use `bb delegate spawn` for every child, including independent review. It reads current settings and supervisor defaults and verifies the exact model and reasoning on the target machine. Never construct a raw spawn, merge profiles yourself or copy profile arguments from saved settings, earlier commands or summaries, even after compaction.

By default pass no overrides. Only the two sources below authorise `--override` for that role and run. Record each override and its source in `task.md`. Check that record before each spawn, including after compaction. Never reuse overrides in later runs.

- **Conversation:** Pass only the keys the user explicitly requested. Record the role’s effective saved `provider`, `model` and `reasoning` alongside the request. Use `profiles.<role>` from the plain settings check (no `--team` or `--override`). Before each later spawn for that role, compare only those three fields with the recorded values. Keep applying the override while they match. If any differ, discard that role’s conversational override and mark it expired in every affected `task.md`. Never reuse it even if the settings revert. For a new explicit request, record a new override with the current saved values.
- **Run picker:** Keep forwarding all three supplied keys for that role throughout the run, even if saved settings change or match the selection.

For a spawn with overrides, pass `--override key=value` once per authorised key and one nonblank `--override-reason '...'` explaining the source.

Implement uses `provider`, `model`, `reasoning`. For Document, Investigate and Review use `document`, `investigate` or `review` plus `Provider`, `Model`, `Reasoning` (e.g. `documentModel`).

`same` clears one key; clearing all three restores supervisor inheritance. Forward the picker's explicit `reasoning=same` (or `documentReasoning=same`, `investigateReasoning=same` or `reviewReasoning=same`) for a model without selectable levels. If the request is ambiguous, the project or machine is unclear or validation fails (including when the selected model does not support the retained reasoning level), explain why and ask what to use. Never guess, substitute a model or level, or bypass the plugin.

Change saved settings only when asked, never for a one-run request. Read [saved settings](references/settings.md) before changing them or see the [one-run example](references/settings.md#one-run-example) if you need override syntax.

Request only: `kind` (choose `implement`, `document` or `investigate` if omitted), `task` (see Task source; double-quote values with spaces) and `base` (worktree starting branch, defaulting to the current branch in the target checkout).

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

Before any tracker action, including selection, lookup, listing or preset creation, read [tracker procedures](references/trackers.md) for adapter selection, claiming, splitting and dispatch. Treat a dispatched key as an explicit task ID, not `next`.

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
- **Landing:** mode, original starting branch and SHA, current task base or prerequisite SHA, intended destination branch and SHA, effective history policy, any pending rewrite request, final accepted SHA, actual result (including PR URL or landed SHA). Use `not applicable` for investigations.
- `## Waiting on the user` only for unresolved decisions (step 6).

After interruption, reconcile these records with thread history as in [catch-up](../catch-up/SKILL.md#check-what-happened), Git and any tracker or PR before resuming. Do not repeat a spawn, message, write or landing with an uncertain outcome. Respect a user stop.

### Tracker writes

Only the supervisor may write. Forbid tracker writes in every tracked child brief. `trackerUpdates=off` forbids all writes, `on` allows them and `auto` (default) allows bb Tasks writes but not file-based tracker writes. For other custom trackers, follow their documented default or stay read only. Writes include status, reports, sub-tasks and thread attachments. Never commit or push tracker files unless asked, even in the implementation repository.

Native bb Tasks dispatch attaches the supervisor and moves `todo` or `backlog` to `in_progress` before Delegate runs. Apply `trackerUpdates` to all later writes despite dispatch requests. For read-only access use `/delegate tracker=bb-tasks task=DOC-12 trackerUpdates=off` directly instead.

## 1. Plan

Default to this thread's project and omit `--project`. Use another project only when explicitly requested or when the task unambiguously identifies it. Resolve its exact bb project ID and checkout on the intended machine with `bb project list --json`. Ask if the project, machine or checkout is unclear or inaccessible. Never guess, fall back to this repository or create an intermediate supervisor.

For another project, add `--project <target-project-id>` to every `bb delegate spawn` for that task, including investigation and independent review. Spawn directly from this supervisor and keep its Delegate settings, profiles and one-run overrides. Record the project ID and checkout in `task.md` and the brief. Use the target checkout for the instructions, status, starting branch and full base SHA below. Verify each child's project and environment before using its worktree. Review in that repository, give the reviewer the implementer's environment, and verify the destination branch, SHA and any remote there before landing. Apply Git checks separately per repository, using `git -C <path>` rather than assuming the supervisor's working directory.

1. Read enough of the repository to understand the task: its AGENTS.md or CLAUDE.md, the code involved, and any specification or issue the user names.
2. Decide the acceptance criteria – what must be true for you to accept the work – and the checks that prove them. For an implementation, find the repository's checks (for example `.docket/checks.json`, package scripts, CI configuration). For an investigation, list the questions the report must answer. Add them to `task.md`.
3. If `split` is `auto` and the work has clearly separate parts, divide it into tasks, then decide which can run at the same time (see Parallel work). With `split=off`, keep one task.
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

For an accepted investigation, skip landing regardless of `land`. No accepted SHA is required. Go straight to task completion below.

Keep review fixes in separate commits through all required reviews. Record the full reviewed SHA. For `land=none`, ignore `commitHistory`, record the reviewed SHA as accepted and leave the branch and worktree unchanged.

Only for `ff` or `pr`, after reviews and before landing or starting dependent work, apply `commitHistory`. Follow repository instructions including AGENTS.md over conflicting preferences, report conflicts and honour compatible conventions.

- `repo` (default): follow repository guidance. Preserve commits if it says nothing about history.
- `group`: fold corrections and review fixes into the changes they belong to. Keep independently understandable or revertible changes separate.
- `single`: combine this task’s changes into one commit.
- `preserve`: leave commits unchanged.

Record the effective policy in `task.md`. Use meaningful, result-focused messages for new commits. If no rewrite is needed, require the reviewed SHA unchanged. Only for a rewrite:

1. Perform the landing checks below against the reviewed SHA. Verify a linear range of only this task’s commits, with the current verified base or prerequisite SHA as the first commit’s sole parent. Never include merges, destination changes or prerequisite commits.
2. Check other local refs and current remote refs (`git ls-remote` for each relevant remote, including the intended PR source branch on the push remote). Test whether any task commit is reachable from those tips (`git merge-base --is-ancestor <commit> <tip>`), not just cached tracking refs. Stop before rewriting if published, shared or uncertain, including unavailable refs or ancestry.
3. Before sending, record the pending request, boundary SHA and reviewed SHA in `task.md`. Ask the implementer to verify those SHAs and a clean worktree, rewrite only that unpublished range to match the policy without changing content, and report the commits and full new SHA. This limited exception to separate fixes is not a fix pass.
4. Recheck the repository, clean worktree and source branch. Require HEAD at the reported SHA, a linear range of only task commits starting at the same sole parent and a tree ID identical to the reviewed SHA’s. Inspect the resulting commits and messages against the policy (`single` requires exactly one task commit).

Stop on unsafe or unexpected changes. Record the verified full tip as accepted, clear any pending request and use only that SHA for landing and dependent work.

For `ff` and `pr`, immediately before acting, verify the repository, clean worktree, source branch tip at the accepted SHA and intended destination branch at its recorded SHA (check the remote for a PR). If either tip changed, stop landing. Resolve unexpected changes with the user. For an expected base advance, have the implementer update the branch if needed, then rerun checks and required reviews against the new base. Retain the original start separately. Record the updated destination SHA, applicable task base or prerequisite SHA and reviewed tip, clear any superseded acceptance and repeat the history and acceptance steps. Never force-push.

- `land=ff`: in a clean checkout of the verified destination, run `git merge --ff-only <accepted-sha>`, not a branch name. Confirm the destination now points to that SHA.
- `land=pr`: push only `git push <remote> <accepted-sha>:refs/heads/<source>`. Recheck both remote tips against the recorded SHAs and stop on any mismatch before `gh pr create --base <destination> --head <source>` in the intended repository. Verify the PR base, head SHA and URL; report any mismatch immediately. Opening a PR is not landing it.

Fast-forward parallel branches one at a time, rechecking the destination after each. Independent PRs target the agreed base, not each other. For a stacked PR, verify the agreed prerequisite branch exists remotely at the accepted SHA. If it does not, ask rather than publishing another branch or changing the target.

### Task completion

When each task is complete, automatically archive eligible children recorded in that task’s `task.md` only. Keep any child still working, blocked, awaiting a decision, needed for reuse or follow-up, or explicitly kept by the user. Reuse the same child for follow-up before merging.

- **Investigate:** save and accept the report and account for all workspace changes. No merge is needed.
- **Review:** save the findings and finish all review follow-up. Protect the implementer’s shared worktree.
- **Implement and Document:** verify the accepted change landed on the intended destination first. Keep the child for unmerged `land=none` work, a failed merge or an open PR. If you merge later in this conversation or the user reports a merge (including a PR), independently verify the accepted change on the intended destination using Git or the merged PR record. A user report alone is not proof. Record the verified result and apply these rules then. Never archive during read-only `/catch-up` or merge just to archive.

Before each archive, verify the child and check `bb thread list --parent-thread <id> --include-hidden --json`. This can miss hidden forks and lifecycle dependents, even in other environments. Check relevant threads with `bb thread show <id> --json` (`visibility`, `sourceThreadId`, `lifecycleOwnerThreadId`). Skip the archive if it could also archive another thread or you’re unsure.

Check `bb thread list --environment <environment-id> --include-hidden --json`. A supervisor or implementer sharing the environment can keep it open. Don’t count threads that would be archived with the child. Archiving the last live thread can remove a managed worktree and stop its processes. Recheck HEAD and working files first. Never risk unmerged commits, uncommitted changes (including pre-existing work) or a workspace still in use.

Run `bb thread archive <id> --json` for each safe child. Check `archivedThreadIds` or `alreadyArchived`, record the outcome in `task.md` and report any failure or unexpected result.

### Reporting

Finish with a short report for each task: the child thread as `@thread:<id>` (except in the review row below), the kind, and then:

- for an implementation: the branch, the commits, both reviewed and accepted SHAs if different, any history policy conflicts, the checks you ran and their results, how many fix passes it took, whether an independent review ran and what came of it, and anything the user should look at
- for an investigation: the answers, the evidence they rest on, the recommendation, what remains unknown, and the path to `report.md`

Only for a successful implementation with `land=none` that passed all required reviews, put this directive once directly below that task’s heading, before the summary, on its own line without backticks in the supervisor’s chat report. It shows the child link, short reviewed SHA and **View changes**. Don’t repeat the link or reviewed SHA in the chat report. Describe the final commit and list any earlier commits as usual. Keep the child link and all commit IDs in tracker updates. Replace the placeholders with the implementer’s thread ID, the original worktree starting SHA and the final reviewed HEAD (both full lowercase SHAs). Never put it in tracker updates, investigations, blocked reports or `ff` or `pr` reports.

```text
::delegate-changes{child="<thread-id>" base="<starting-sha>" head="<reviewed-sha>"}
```

When all tasks are done, send a push notification that the work is ready.

For tracked work, add the report and set the final status using the adapter if writes are allowed. Mark a task done when its implementation has landed or its investigation is complete and accepted. An accepted branch that was not landed or a pull request that is still open stays in review. If a tracker update failed, tell the user which update failed.
