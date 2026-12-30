# Record and communicate a stop

Whenever you stop for the user or leave accepted work waiting for them (for example `land=none` or a choice between options), record the decision under `## Waiting on the user` in the task directory's `task.md`. Use one section per task and a line or two per question with the options and your recommendation. Once you act on the user's answer, remove the item and delete the section if empty. This is the supervisor's own file in thread storage, not a tracker, so tracker write rules do not apply.

When you stop, send a notification and then explain in your reply what is blocked, what you tried and what you need:

```sh
bb push-notifications send --thread "$BB_THREAD_ID" \
  --title "delegate: needs your input" --body "<task>: <one-line reason>"
```

For tracked work, add the reason to the tracker and follow the adapter's blocked or stopped status rule if writes are allowed. Other tasks that do not depend on the blocked one may continue.
