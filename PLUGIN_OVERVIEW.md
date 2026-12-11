Turn a thread into a supervisor for coding work. It hands the task to an implementer thread in its own git worktree, reviews the result itself, sends it back with numbered findings, and asks you only when a decision is yours.

## What you get

- A `/delegate` skill that covers planning, briefing, review, a capped number of fix passes, stop conditions, landing and the final report.
- A `/catch-up` skill for supervisor threads that recaps work since your last message and asks about outstanding decisions one at a time.
- Saved settings for the implementer's provider, model and reasoning level, the most fix passes, and what happens to accepted work. Set them for all projects, for one project or for one thread.
- A Delegate button and `+` menu row in the composer open a dialog to change settings for one run. The send menu can delegate straight away with the saved settings. Delegate can take the task from your draft or from the next steps agreed in the conversation.
- A Delegate row beside each thread showing the settings that apply, with a dialog to change the thread or project values.
- The same form under **Settings for all projects** on the Delegate settings page, with **Delegation**, **Models**, **Review and results**, and **Planning and tasks**. Less commonly changed options are under **More settings**. In a model picker, **Use supervisor's model** clears the profile so it uses the settings of the thread running `/delegate`. Reset on the settings page restores the defaults. Project overrides are listed below the form.
- Profile warnings when a profile is incomplete or its model is not offered by its provider. If the model list is unavailable, there is no warning about the model.

## Task trackers

Delegate can read a task by ID, pick ready work with `task=next`, or pick ready work under a goal with `task=next:<goal-id>`. It supports bb Tasks and taskmd. Set `tracker` in the **Tasks** section: `auto` uses taskmd if the repository root contains `.taskmd.yaml`, or bb Tasks otherwise. Use `trackerUpdates` to allow or disallow updates. By default, the supervisor writes to bb Tasks and leaves file-based trackers unchanged.

For another tracker, set `tracker=custom` and give `trackerGuide` the path to a Markdown adapter that describes the tracker commands. The [README](README.md#custom-adapters) shows the required headings and an example.

A [bb Tasks dispatch preset](README.md#dispatch-a-bb-tasks-task-to-a-supervisor) can start a supervisor in the project default environment with your chosen provider, model, reasoning level and permission mode. Delegate creates a preset only when asked.

## For agents

The skill reads its settings with `bb delegate settings --json` and asks you what to do if the profile it needs reports an issue. It changes saved settings with `bb delegate set` only when you ask.
