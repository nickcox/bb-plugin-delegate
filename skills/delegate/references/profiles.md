# Teams and one-run overrides

Only if the user explicitly names a team (`team=<name>` or in conversation), also run `bb delegate settings --json --team <name>` once before planning. Never infer a team. Record `teamId` in each `task.md` and pass `--team-id <id>` to every spawn this run, including reviews and after compaction. Never resolve the name again. Stop and ask if the name or ID is missing or unknown.

Read `profiles` for effective models including `--team` and `--override`. `values`, `sources` and `summary` describe saved settings.

By default pass no overrides. Only the two sources below authorise `--override` for that role and run. Record each override and its source in `task.md`. Check that record before each spawn, including after compaction. Never reuse overrides in later runs.

- **Conversation:** Pass only the keys the user explicitly requested. Record the role’s effective saved `provider`, `model` and `reasoning` alongside the request. Use `profiles.<role>` from the plain settings check (no `--team` or `--override`). Before each later spawn for that role, compare only those three fields with the recorded values. Keep applying the override while they match. If any differ, discard that role’s conversational override and mark it expired in every affected `task.md`. Never reuse it even if the settings revert. For a new explicit request, record a new override with the current saved values.
- **Run picker:** Keep forwarding all three supplied keys for that role throughout the run, even if saved settings change or match the selection.

For a spawn with overrides, pass `--override key=value` once per authorised key and one nonblank `--override-reason '...'` explaining the source.

Implement uses `provider`, `model`, `reasoning`. For Document, Investigate and Review use `document`, `investigate` or `review` plus `Provider`, `Model`, `Reasoning` (e.g. `documentModel`).

`same` clears one key; clearing all three restores supervisor inheritance. Forward the picker's explicit `reasoning=same` (or `documentReasoning=same`, `investigateReasoning=same` or `reviewReasoning=same`) for a model without selectable levels. If the request is ambiguous, the project or machine is unclear or validation fails (including when the selected model does not support the retained reasoning level), explain why and ask what to use. Never guess, substitute a model or level, or bypass the plugin.

See the [one-run example](settings.md#one-run-example) if you need override syntax.
