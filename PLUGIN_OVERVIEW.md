Turn a thread into a supervisor for coding work. It hands the task to an implementer thread in its own git worktree, reviews the result itself, sends it back with numbered findings, and asks you only when a decision is yours.

## What you get

- A `/delegate` skill that covers planning, briefing, review, a capped number of fix passes, stop conditions, landing and the final report.
- Saved settings for the implementer's provider, model and reasoning level, the most fix passes, and what happens to accepted work. Set them for all projects, for one project or for one thread.
- A Delegate button, `+` menu row and send menu row in the composer, so delegating the task you have typed, or the next steps you have just agreed, takes one click.
- A Delegate row beside each thread showing the settings that apply, with a dialog to change the thread or project values.
- The same form under **Settings for all projects** on the Delegate settings page. The plugin saves these values in its own storage, and Reset restores the defaults. Project overrides are listed below the form.
- Profile warnings when a profile is incomplete or its model is not offered by its provider. If the model list is unavailable, there is no warning about the model.

## For agents

The skill reads its settings with `bb delegate settings --json` and asks you what to do if the profile it needs reports an issue. It changes saved settings with `bb delegate set` only when you ask.
