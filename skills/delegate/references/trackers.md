# Tracker procedures

## Choose a tracker

With `tracker=none`, ask for another source instead of looking up a tracker task. Otherwise read the selected adapter before using the tracker:

- `auto` (default) or `taskmd`: follow [taskmd checkout selection](../trackers/taskmd.md#choose-the-tracker-checkout). Check the supervisor’s workspace first. Only if `.taskmd.yaml` is absent in a bb Git worktree, check the project checkout on the same machine. Auto uses taskmd for a regular config and [bb Tasks](../trackers/bb-tasks.md) only when no eligible checkout has a config. Stop and report failed checks.
- `bb-tasks`: skip checkout selection and use [bb Tasks](../trackers/bb-tasks.md) directly.
- `custom` only: read `trackerGuide` as an absolute path, expand `~/` from the supervisor's home directory, or resolve it relative to the repository root. Ask for a usable guide if the path is empty (the default) or the file cannot be read.

If your instructions name a different command for this tracker that accepts the same commands (for example a wrapper), use it in place of the tracker's CLI. If the selected CLI is missing or cannot resolve the requested task or project, report the problem rather than trying a different tracker.

## Adapter contract

Each adapter uses these headings:

- **Read one task** – how to find the task by ID and read its details.
- **List ready tasks** – how to find ready tasks in the project and under a goal.
- **Set status** – how to record started, in review, done, and blocked or stopped.
- **Add the report** – where to record the outcome or why work stopped.
- **Create a sub-task** – how to record part of a task when the supervisor splits work.
- **Attach a thread** – optional; how to link child threads to the task.

## Claim and split tasks

Only one supervisor should pick tasks from a store at a time. Listing and updating are not an atomic claim. When writes are allowed, recheck a ready task's status and mark it started before spawning its first child to reduce duplicate pick-up. If the start update fails, do not assume the task was claimed; report the failure before starting that task.

When splitting a tracked task, create a tracker sub-task for each part if writes and the adapter allow it; otherwise keep the split in the supervisor's task files. Track each part against its sub-task if there is one, and report the overall result on the parent. Mark the parent done only when the whole task qualifies as done.

## bb Tasks dispatch preset

Create a preset only when the user asks. Use the provider, model, reasoning level and permission mode they choose; ask for any that are missing. Use the project default environment so the supervisor can create its own child worktrees:

```sh
bb tasks preset create --name "Delegate supervisor" \
  --provider <provider> --model <model> --reasoning <level> \
  --permission <mode> --environment project-default \
  --instructions "Use the delegate skill as supervisor for the dispatched bb Tasks task. Use tracker=bb-tasks and task=<the dispatched task key>. Defer all further tracker writes to Delegate's trackerUpdates rules, including updates requested by dispatch."
```

The user can then choose that preset when dispatching a task, or run `bb tasks dispatch <key> --preset "Delegate supervisor"`.
