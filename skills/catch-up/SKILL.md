---
name: catch-up
description: Recap delegated work and ask about outstanding decisions one at a time. Use in a supervisor thread when the user runs /catch-up or asks “catch me up” or “what happened while I was away?”
---

# Catch up

You are the supervisor. Until the user answers a decision, read only. Do not write files, update trackers, spawn or message child threads, send notifications, land work, archive threads or change settings.

## Check what happened

Find the user's last message before this request. If context is missing or compacted, recover the conversation and decisions from `bb thread log --self --all` (for long logs, page `--json --limit 100` with `--after-seq <last-seq>` until exhausted). Count every user-role message except those starting with `[bb system]` (bb notifications) or `[bb message from thread:` (messages from other threads). An earlier `/catch-up` counts.

Start your list of open decisions with the `## Waiting on the user` section in each `$BB_THREAD_STORAGE/delegate/<task>/task.md`, where present. Then check the visible conversation and the supervisor's other records:

- Check each `task.md` for the source and overrides, Children, Progress and Landing entries. Include older or incomplete records. Read briefs, fix messages, reports and reviews as needed.
- Run `bb thread list --parent-thread "$BB_THREAD_ID" --include-hidden --include-archived --limit 100 --offset 0 --json`. Increase the offset by the number returned until the array is empty. Combine all pages with saved child IDs and IDs from the supervisor log, removing duplicates.
- Use `bb thread show <id> --json` for each child, including saved IDs absent from the list. Check `thread.status`, `thread.archivedAt` and `thread.environmentId` separately. Use `bb thread log <id> --all` to recover missing replies, questions or pass counts. Report unavailable records.
- For work in another project, verify the target project ID and checkout in `task.md` against the child and `bb project list --json`. Run Git on the recorded machine with `git -C <recorded-checkout>`. For confirmed same-project work, use the supervisor’s repository as usual. If the repository or destination is unclear or inaccessible, report what you cannot verify rather than guessing.
- Treat Document as an implementation, not a read-only investigation. Keep its recorded `document` role and overrides when resuming work.
- For a pending rewrite, reconcile the recorded request with the implementer’s report and Git. Check HEAD against the reported SHA, a linear task-only history on the recorded parent matching the effective policy, and an identical tree to the reviewed SHA. Report what remains unverified. A changed tip alone proves neither a discrepancy nor acceptance.
- Compare the accepted SHA when recorded (otherwise the reviewed SHA outside a pending rewrite) and the recorded destination branch and SHA with Git and any PR in that repository. Distinguish acceptance, an open PR and landed work. Idle or archived status proves none of these.

Briefly recap what happened since that last message: outcomes, work that landed, failures, decisions made and work still running. If even the log lacks the last message, say you cannot tell exactly when the user last wrote and recap from the records instead. Say what you cannot confirm rather than guessing. Refer to children as `@thread:<id>` and link to relevant files.

## Ask about open decisions

Look through the conversation, recovered history and records, including before the recap period. Add any decisions still waiting for the user that were not recorded in `task.md`. Check for:

- accepted work waiting for the user to say whether to land it (`land=none`)
- a [delegate stop condition](../delegate/SKILL.md#6-stop-conditions), such as a task still failing review after all fix passes or a question only the user can answer
- options a child proposed that need the user's choice
- follow-ups you offered that the user has not answered.

Count each decision once. Leave out anything already answered or no longer relevant. A reply about a different task does not settle a decision. If nothing happened and nothing is open, say so in one sentence.

If decisions remain, tell the user you chose the order and ask about the most important one first. Give the context, what they need to decide, why it matters, the options and your recommendation. Ask only one question and wait.

When the user answers, follow [delegate](../delegate/SKILL.md) to take only the action their answer calls for, if any. Then remove the resolved item from `## Waiting on the user` if recorded and delete the section if empty. This `task.md` belongs to the supervisor in thread storage, so tracker write rules do not apply. Check which decisions are still open and present the next one the same way. Stop when none remain.
