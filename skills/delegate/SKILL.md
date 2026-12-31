---
name: delegate
description: Act as supervisor for project work – hand coding, documentation changes or investigation to a bb child thread, review the result yourself (with an independent reviewer when needed), send it back for fixes up to a limit, and stop for the user only when a decision is theirs. Use when the user runs /delegate, asks you to delegate, supervise or hand off work, or when the delegation policy in your instructions applies.
---

# Delegate

You are the supervisor. Child threads do the work; you plan, brief, review, decide and report. Work through the whole task without the user unless one of the stop conditions below applies.

The delegation policy is an instruction, not a permission control. Even under `strict`, an explicit request to do the work yourself overrides the policy for that task. Do not start this procedure in that case.

Invoking this skill authorises spawning child threads and worktrees, sending them messages, and committing on their worktree branches. It does not authorise landing work: do that only when `land` is `ff` or `pr`.

Read each applicable reference before the step it governs. After interruption or compaction, reread the relevant references before resuming, including for recorded settings, children and pending actions.

## Settings

Run `bb delegate settings --json` from this thread before planning and again before each spawn to check saved profiles and policy. Apply other request settings over `values` (thread, then project, then global). Never pass non-profile settings to `--override`.

Use `bb delegate spawn` for every child, including independent review. It reads current settings and supervisor defaults and verifies the exact model and reasoning on the target machine. Never construct a raw spawn, merge profiles yourself or copy profile arguments from saved settings, earlier commands or summaries, even after compaction.

Read `profiles` for effective models; `values`, `sources` and `summary` describe saved settings. Never infer a team. Read [teams and overrides](references/profiles.md) before planning or applying any of the following and before each affected spawn:

- An explicitly named team or a natural-language profile request.
- Request or run picker arguments `provider`, `model` or `reasoning`, including `document`, `investigate` and `review` variants (e.g. `documentModel=claude-opus-5-5`) and `same` values (e.g. `reviewReasoning=same`).

Reuse the recorded team ID, never resolve it again. Check `task.md` before every spawn. Pass no overrides unless explicitly authorised for that role and run. On ambiguity or validation failure, explain why and ask what to use. Never guess, substitute or bypass the plugin.

Change saved settings only when asked, never for a one-run request. Read [saved settings](references/settings.md) first.

Request only: `kind` (choose `implement`, `document` or `investigate` if omitted), `task` (see Task source; double-quote values with spaces) and `base` (worktree starting branch, defaulting to the current branch in the target checkout).

## Kinds

Respect an explicit kind. Otherwise choose by outcome:

- **Implement** for project changes, including mixed code and documentation even when split.
- **Document** for documentation-only changes, not by file extension. All implementation rules apply, but use the Document role and profile. Read [Document](references/document.md) before planning, briefing, reviewing or handling scope changes. Never assign code or configuration changes to this child.
- **Investigate** for read-only answers, such as audits, bug diagnoses or design questions. Never change the project. Read [Investigate](references/investigate.md) before planning, briefing, spawning or verifying an investigation.

When a change depends on facts nobody has established yet (the cause of a bug, which approach fits), run an investigation first and use its report in the implementation brief. Say which kind you chose in your plan.

## Task source

Before any tracker action, including selection, lookup, listing or preset creation, read [tracker procedures](references/trackers.md) for adapter selection, claiming, splitting and dispatch. Treat a dispatched key as an explicit task ID, not `next`.

Take the task from the first of these that applies:

1. `task=conversation` – the next steps agreed in this conversation (see 6).
2. If the request itself says `tracker=bb-tasks` with a key matching `^[A-Z][A-Z0-9]{0,9}-[1-9][0-9]*$`, or `tracker=taskmd` with a bare ID matching `^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$`, read that tracker task even if a file has the same name. For example, `tracker=taskmd task=Makefile` means the task, not the file. Never treat `next`, `next:<goal-id>` or `conversation` as IDs. A saved or automatically detected tracker does not count as an explicit argument.
   Otherwise, if `task=<path>` names an existing file, read it as a file. A relative path is relative to the current workspace. Use `./Makefile` to name the file explicitly.
3. `task=next` or `task=next:<goal-id>` – list ready tasks in the project or under the named goal. Work through them under [Parallel work](references/parallel.md), and report per task. Skip tasks already in progress unless named explicitly. Recheck readiness as work finishes; do not pick the same task twice in one run. If nothing is ready, say so.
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

Default to this thread’s project and omit `--project`. If another project is requested or identified by the task, read [cross-project work](references/projects.md) before selecting the target, spawning, reviewing or landing. Never guess or fall back to this repository.

1. Read enough of the repository to understand the task: its AGENTS.md or CLAUDE.md, the code involved, and any specification or issue the user names.
2. Decide the acceptance criteria – what must be true for you to accept the work – and the checks that prove them. For an implementation, find the repository's checks (for example `.docket/checks.json`, package scripts, CI configuration). For an investigation, list the questions the report must answer. Add them to `task.md`.
3. With `split=auto`, divide clearly separate parts into tasks. With `split=off`, keep one task. For multiple tasks (including `next`), read [Parallel work](references/parallel.md) before scheduling, starting or landing them.
4. Briefly tell the user the source, task summary, kind, tasks, acceptance criteria, settings and `task.md` path. Continue without waiting unless a stop condition applies.

Before spawning, separately record base and destination branches and full SHAs (live remote for PRs). Ask if unclear. Spawn from verified local branches using `refs/heads/<branch>` (bare names can select `origin`). Verify each worktree’s starting commit. Never exceed `parallel` running children, including investigators and reviewers.

## 2. Brief and spawn

Write each brief to `$BB_THREAD_STORAGE/delegate/<task>/brief.md`. The child cannot see your conversation, so the brief must stand alone:

- **Goal** – what to build, change or find out, and why.
- **Acceptance criteria** – the criteria or questions from step 1.
- **Context** – files, specification sections and existing code to read first.
- **Constraints** – stay within the task; follow the repository's AGENTS.md; do not change unrelated files. Preserve existing staged, unstaged and untracked work. Never clean, restore, stash, discard or commit someone else's changes. Report unexplained changes instead of assuming they are yours.
- **Questions** – if something is unclear and guessing would change the result, stop and ask in your final reply instead of guessing.

For an implementation, also:

- **Checks** – the commands to run before finishing. If the fix follows a bug investigation, turn the reproduction into a regression test.
- **Git** – give the starting SHA. Require matching HEAD and a clean worktree before editing. Stop on unexpected changes. Commit only on the task branch, fixes in new commits. Never push, merge or touch the base branch. Rebase only on explicit supervisor instruction.
- **Final reply** – a summary of the change, the commits made, each check run and its result, any deviation from the brief, and any open questions.

Before spawning, check HEAD and `git status --short --untracked-files=all`. Never copy sensitive diffs or file contents into records, briefs or reports. New worktrees see only committed history. Investigate uncommitted work in the environment containing those changes. If implementation depends on uncommitted changes, stop and ask the user to commit them or confirm starting without them.

Read [environment selection](references/environments.md) before locating an existing workspace for implementation or investigation.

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

Before every implementation review (including independent and repeat reviews), even `land=none`, compare the intended destination tip (live remote for PRs) with its recorded SHA. If changed or unverifiable, follow [destination changes](references/landing.md#destination-changes).

For implementations:

1. Locate the worktree with `bb environment show <environmentId> --json`. Record the branch and full HEAD SHA. Read `git -C <path> diff <base-sha>...<reviewed-sha>` or `bb git diff <environmentId> --target branch_committed --merge-base-branch <base-sha>` with HEAD at that SHA. Include the full proposed change against the intended destination if it differs.
2. Run the checks yourself in the worktree and read the results.
3. Confirm that:
   - every acceptance criterion is met, with evidence from the agreed checks, including tests for behaviour changes
   - there are no unrelated changes, leftover debugging code or uncommitted files
   - the change follows the repository's conventions and AGENTS.md
   - anything the implementer reported as a deviation or open question is resolved

For Document and Investigate, apply the additional review checks in their references. Stop for unexplained or uncertain investigation changes; never undo them or archive the affected worktree.

If the child asked a question, answer it from the task, the code or sensible defaults when you can, and send the answer back. That does not count as a fix pass. Escalate only questions that are genuinely the user's to decide.

## 4. Independent review

Independent review means a separate reviewer thread using the configured review profile, even when it uses the same model as the supervisor or implementer. For implementation work:

- `review=independent` – always, once your own review passes.
- `review=auto` – when the change is risky: data or schema migrations, security, authentication or permissions, concurrency, public interfaces, deleting data or code paths, a large diff (roughly 400 changed lines or more), or a task that needed two or more fix passes.
- `review=supervisor` – never.

After fixes repeat your own checks and review on the new SHA. Read [independent review](references/review.md) before briefing or spawning a reviewer, assessing their findings or deciding whether to repeat review.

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

Before stopping or leaving accepted work waiting for the user (including `land=none`), read [stop procedures](references/stop.md). Record unresolved decisions under `## Waiting on the user` in `task.md`. When stopping, notify the user and explain the blocker. Follow the same reference when resolving decisions.

## 7. Accept and report

For an accepted investigation, skip landing regardless of `land`. No accepted SHA is required. Go straight to task completion below.

Keep review fixes in separate commits through all required reviews. Record the full reviewed SHA. For `land=none`, ignore `commitHistory`, record the reviewed SHA as accepted and leave the branch and worktree unchanged.

For `ff` or `pr`, read [history and landing](references/landing.md) before applying history policy, accepting, starting dependent work or landing, including retries. Apply `commitHistory` only after reviews. Use only the verified accepted SHA. Stop landing on changed tips. Never force-push. An open PR is not landed.

### Task completion

At task completion or a later merge (including one reported by the user), read [archival](references/archive.md) before verifying eligibility and automatically archiving safe children. Keep unmerged implementation children until you independently verify landing. Never archive during read-only `/catch-up` or risk other threads or work.

Before reporting completed work, read [task reports](references/report.md) for required details and the `land=none` review row.

For tracked work, add the report and set the final status using the adapter if writes are allowed. Mark a task done when its implementation has landed or its investigation is complete and accepted. An accepted branch that was not landed or a pull request that is still open stays in review. If a tracker update failed, tell the user which update failed.

When all tasks are done, send a push notification that the work is ready.
