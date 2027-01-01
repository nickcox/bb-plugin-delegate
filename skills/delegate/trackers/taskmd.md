# taskmd

## Choose the tracker checkout

Only a missing `.taskmd.yaml` in an accessible directory counts as absent. Check without following symlinks at both roots. Stop and report failed metadata lookups, missing required fields, inaccessible directories or other access errors. Never switch trackers or directories on error.

1. Run `bb environment show "$BB_ENVIRONMENT_ID" --json`. Check `.taskmd.yaml` directly in the supervisor’s environment `path`. If present, use that workspace. Auto requires a regular file and must stop on a symlink or other non-regular file. Explicit `tracker=taskmd` leaves an existing workspace config, including a symlink, to the CLI.
2. Only if absent, check `isWorktree`. If false, go to step 4. If missing or not a boolean, stop and report it.
3. If true, run `bb project show <projectId> --json` with the environment’s project ID. In `sources`, use only the entry matching the environment’s `hostId`. If none matches, go to step 4. Check `.taskmd.yaml` at that project checkout’s root. Both modes require a regular file here: use that checkout if present, stop on a symlink or other non-regular file, and continue only if absent. Never substitute the primary machine, search other folders or copy configuration.
4. With no config at any eligible root, including no matching source, Auto must read and use [bb Tasks](bb-tasks.md) instead. Explicit `tracker=taskmd` runs from the original supervisor workspace with normal CLI lookup.

Use the chosen directory as the working directory only for taskmd commands. Keep the thread, code checkout and Git base unchanged.

For taskmd, follow [Read one task](#read-one-task) for an ID. Read [taskmd operations](../references/taskmd-operations.md) before listing ready tasks or making any write (status, report or sub-task). Only the supervisor may write, and only with `trackerUpdates=on`.

## Read one task

Run `taskmd get <id> --exact --format json`. Confirm the returned ID matches; read `content` and note `file_path`.

## Attach a thread

No attachment command. Include thread references in the report instead.
