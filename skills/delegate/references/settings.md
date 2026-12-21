# Saved settings

Only when the user asks for a saved change (for example, “use Claude for this project from now on”), use `bb delegate set <key> <value> --level thread|project|global`. Use `bb delegate unset <key> --level ...` to inherit from the level below or restore the plugin default at the global level. Set all three profile values to `same` to use the supervisor thread's own profile.

`bb delegate team save Economy` copies the global models without selecting the copy. `bb delegate set team Economy --level thread` selects it. Use `unset team` at project or thread level to inherit again. Global model edits change the selected team everywhere. Local role overrides stay in place when switching teams.

The CLI checks provider IDs and warns if a profile is incomplete or the model does not match the provider. The user can also edit all three values together in the Delegate settings form. `delegation` (`off`, `prefer`, `strict`) controls when to delegate, not how.

`commitHistory` is a supervisor setting for `land=ff` or `land=pr` only. Use `repo` (default), `group`, `single` or `preserve`. For example, `/delegate land=pr commitHistory=group` groups related changes for one run. Never pass it to `spawn --override`.

## One-run example

For “delegate an investigation for me using Opus 5.5”, pass only the requested provider and model for that investigation. Do not save them.

```sh
bb delegate spawn --json --role investigate \
  --machine <machine-id> --base-branch <base-ref> \
  --title "Investigate: <short task title>" \
  --prompt "$(cat "$BB_THREAD_STORAGE/delegate/<task>/brief.md")" \
  --override investigateProvider=claude-code --override investigateModel=claude-opus-5-5 \
  --override-reason 'User requested Opus 5.5 for this investigation'
```
