# Select an existing environment

To find an existing environment, run `bb environment list --project <project-id> --host <machine-id> --status ready --json`. Use `--offset` to check subsequent pages if needed. Verify the ID with `bb environment show <id> --json`: match `projectId`, `hostId` and `path` to the intended workspace and confirm it is ready. Ask if you cannot identify a unique match.
