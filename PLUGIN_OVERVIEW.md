Hand a question or a code change to a child thread. Your current thread supervises the work and gives you an answer or a reviewed Git branch. Investigators are instructed not to change the project. This isn’t a read-only sandbox.

## What you get

- A `/delegate` skill that covers planning, briefing, review, a capped number of fix passes, stop conditions, landing and the final report.
- `/catch-up` recaps work since your last message. It asks about outstanding decisions one at a time. It’s available in top-level threads that aren’t forks.
- Save a provider, model and reasoning level for each role: implementer, investigator and reviewer. Set the fix limit and what happens to accepted work. Save settings for all projects, one project or one thread.
- A Delegate button and `+` menu row in the composer open a dialog to change settings for one run. With a text draft, the send menu can delegate with saved settings. The dialog can use your draft, agreed next steps in an existing conversation, a Markdown file or a tracker task. With another source, your draft becomes extra instructions.
- A Delegate row beside each thread showing the settings that apply, with a dialog to change the thread or project values.
- The same form under **Settings for all projects** on the Delegate settings page, with **Delegation**, **Models**, **Review and results**, and **Planning and tasks**. Less commonly changed options are under **More settings**. In a model picker, **Use supervisor's model** clears the profile so it uses the settings of the thread running `/delegate`. Reset on the settings page restores the defaults. Project overrides are listed below the form.
- Profile warnings for saved settings. Independent review uses a separate thread with the review profile, even if the model is the same.

The delegation policy gives the agent instructions, not enforced permissions. Even with `strict`, you can explicitly ask the agent to do the work itself.

## Task trackers

Delegate can read a task by ID, pick ready work with `task=next`, or pick ready work under a goal with `task=next:<goal-id>`. It supports bb Tasks and taskmd. Set `tracker` in the **Planning and tasks** section: `auto` checks for `.taskmd.yaml` in the workspace first. In a bb Git worktree it also checks the project checkout on that machine if the file is missing. It uses bb Tasks if neither has the file. Use `trackerUpdates` to allow or disallow updates. Browsing or selecting a suggestion doesn’t update tasks. Submitting a task allows bb Tasks updates by default, even for investigations, but leaves file-based trackers unchanged. The picker can’t override `trackerUpdates` for one run.

For another tracker, set `tracker=custom` and give `trackerGuide` the path to a Markdown adapter that describes the tracker commands. The [user guide](https://github.com/nickcox/bb-plugin-delegate/blob/main/docs/guide.md#custom-adapters) shows the required headings and an example.

A [bb Tasks dispatch preset](https://github.com/nickcox/bb-plugin-delegate/blob/main/docs/guide.md#dispatch-a-bb-tasks-task-to-a-supervisor) can start a supervisor in the project default environment with your chosen provider, model, reasoning level and permission mode. Dispatch attaches the supervisor and can move the task to `in_progress` before Delegate runs. For read-only tracker access, use `/delegate tracker=bb-tasks task=DOC-12 trackerUpdates=off` directly.

## For agents

The skill reads policy with `bb delegate settings --json`. For each child, `bb delegate spawn` resolves the current role profile and checks the exact model on the target machine. A run picker selection overrides all three profile fields, even unchanged values. A conversational request overrides only the requested fields. Both require a reason. The supervisor asks if it cannot verify the profile. It changes saved settings with `bb delegate set` only when you ask.
