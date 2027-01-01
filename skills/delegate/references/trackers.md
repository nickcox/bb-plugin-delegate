# Tracker procedures

## Choose a tracker

- `none`: ask for another source. Do not look up a tracker task.
- `bb-tasks`: read [bb Tasks](../trackers/bb-tasks.md) directly. Skip checkout detection.
- `auto` (default) or `taskmd`: follow [taskmd checkout selection](../trackers/taskmd.md#choose-the-tracker-checkout) first.
- `custom`: read `trackerGuide` before using the tracker. Use absolute paths as given, expand `~/` from the supervisor’s home directory and resolve other paths relative to the repository root. If empty (the default) or unreadable, ask for a usable guide.

If your instructions name a wrapper or alternative CLI for the selected tracker, use it if it accepts the same commands. If the selected CLI is missing or cannot resolve the project or task, report the problem. Never switch trackers on error.

## Claim and split tasks

Only one supervisor should pick tasks from a store at a time. Listing and updating are not an atomic claim. When writes are allowed, recheck a ready task's status and mark it started before spawning its first child to reduce duplicate pick-up. If the start update fails, do not assume the task was claimed; report the failure before starting that task.

When splitting a tracked task, create a tracker sub-task for each part if writes and the adapter allow it; otherwise keep the split in the supervisor's task files. Track each part against its sub-task if there is one, and report the overall result on the parent. Mark the parent done only when the whole task qualifies as done.

## Setup

Read the [adapter contract](tracker-setup.md#adapter-contract) before creating or checking an adapter guide, or if a custom guide is unclear. Adapters need not support thread attachment. If supported and writes are allowed, attach each child.

Only if the user asks to create a bb Tasks dispatch preset, read [preset creation](tracker-setup.md#bb-tasks-dispatch-preset) first. Receiving a dispatched task is not a request to create a preset.
