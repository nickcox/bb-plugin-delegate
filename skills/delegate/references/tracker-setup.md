# Tracker setup

## Adapter contract

Each adapter uses these headings. State which operations are unsupported.

- **Read one task** – how to find the task by ID and read its details.
- **List ready tasks** – how to find ready tasks in the project and under a goal.
- **Set status** – how to record started, in review, done, and blocked or stopped.
- **Add the report** – where to record the outcome or why work stopped.
- **Create a sub-task** – how to record part of a task when the supervisor splits work.
- **Attach a thread** – optional; how to link child threads to the task.

## bb Tasks dispatch preset

Create a preset only when the user asks. Use the provider, model, reasoning level and permission mode (`accept-edits`, `auto` or `full`) they choose. Ask for any that are missing. Use the project default environment so the supervisor can create its own child worktrees. Leave `<the dispatched task key>` in the instructions.

```sh
bb tasks preset create --name "Delegate supervisor" \
  --provider <provider> --model <model> --reasoning <level> \
  --permission <mode> --environment project-default \
  --instructions "Use the delegate skill as supervisor for the dispatched bb Tasks task. Use tracker=bb-tasks and task=<the dispatched task key>. Defer all further tracker writes to Delegate's trackerUpdates rules, including updates requested by dispatch."
```

The user can then choose that preset when dispatching a task, or run `bb tasks dispatch <key> --preset "Delegate supervisor"`.
