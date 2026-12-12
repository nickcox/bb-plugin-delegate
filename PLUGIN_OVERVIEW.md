Turn a thread into a supervisor for coding work. It hands the task to an implementer thread in its own git worktree, reviews the result itself, sends it back with numbered findings, and asks you only when a decision is yours.

## What you get

- A `/delegate` skill that covers planning, briefing, review, a capped number of fix passes, stop conditions, landing and the final report.
- A `/catch-up` skill for supervisor threads that recaps work since your last message and asks about outstanding decisions one at a time.
- Saved settings for the implementer's provider, model and reasoning level, the most fix passes, and what happens to accepted work. Set them for all projects, for one project or for one thread.
- A Delegate button and `+` menu row in the composer open a dialog to change settings for one run. The send menu can delegate straight away with the saved settings. The dialog can use your draft, agreed next steps in an existing conversation, a Markdown file or a tracker task. With another source, your draft becomes extra instructions.
- A Delegate row beside each thread showing the settings that apply, with a dialog to change the thread or project values.
- The same form under **Settings for all projects** on the Delegate settings page, with **Delegation**, **Models**, **Review and results**, and **Planning and tasks**. Less commonly changed options are under **More settings**. In a model picker, **Use supervisor's model** clears the profile so it uses the settings of the thread running `/delegate`. Reset on the settings page restores the defaults. Project overrides are listed below the form.
- Profile warnings for saved settings. Independent review uses a separate thread with the review profile, even if the model is the same.

The delegation policy gives the agent instructions, not enforced permissions. Even with `strict`, you can explicitly ask the agent to do the work itself.

## Task trackers

Delegate can read a task by ID, pick ready work with `task=next`, or pick ready work under a goal with `task=next:<goal-id>`. It supports bb Tasks and taskmd. Set `tracker` in the **Planning and tasks** section: `auto` checks for `.taskmd.yaml` in the workspace first. In a bb Git worktree it also checks the project checkout on that machine if the file is missing. It uses bb Tasks if neither has the file. Use `trackerUpdates` to allow or disallow updates. By default, the supervisor writes to bb Tasks and leaves file-based trackers unchanged.

For another tracker, set `tracker=custom` and give `trackerGuide` the path to a Markdown adapter that describes the tracker commands. The [user guide](docs/guide.md#custom-adapters) shows the required headings and an example.

A [bb Tasks dispatch preset](docs/guide.md#dispatch-a-bb-tasks-task-to-a-supervisor) can start a supervisor in the project default environment with your chosen provider, model, reasoning level and permission mode. Dispatch attaches the supervisor and can move the task to `in_progress` before Delegate runs. For read-only tracker access, use `/delegate tracker=bb-tasks task=DOC-12 trackerUpdates=off` directly.

## For agents

The skill reads policy with `bb delegate settings --json`. For each child, `bb delegate spawn` resolves the current role profile and checks the exact model on the target machine. Only an explicit user request or run picker change supplies one-run overrides and a reason. The supervisor asks if it cannot verify the profile. It changes saved settings with `bb delegate set` only when you ask.
