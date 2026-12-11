# bb-plugin-delegate

A bb plugin for supervised delegation. A supervisor thread hands a coding task to an implementer thread in its own worktree, reviews the work itself, sends it back for fixes up to a limit, and stops for you only when a decision is yours.

## What it adds

- **The `delegate` skill** (`skills/delegate/SKILL.md`), available as `/delegate` in every thread. It describes the supervisor's procedure: where the task comes from, briefing, spawning, review, fix passes, stop conditions, landing and reporting.
- **The `catch-up` skill** (`skills/catch-up/SKILL.md`), available as `/catch-up` in supervisor threads. It checks the conversation, task files and child threads, recaps what happened since your last message and asks about outstanding decisions one at a time. It changes nothing until you answer.
- **Two kinds of task.** Implementation produces commits on a worktree branch; investigation produces a report and never changes the project. The supervisor chooses the kind unless the request names it with `kind=implement` or `kind=investigate`.
- **Saved settings**, at three levels (a fresh install has delegation off and every profile empty, meaning the supervisor thread's own provider and model); a value set for a thread takes precedence over one set for its project, which takes precedence over the value for all projects:
  - the delegation policy (`delegation`: `off`, `prefer`, `strict`)
  - the implementer profile (`provider`, `model`, `reasoning`), the most fix passes (`passes`), what to do with accepted work (`land`) and whether to divide work into several tasks (`split`), and the most child threads running at once (`parallel`, default 4)
  - the investigator profile (`investigateProvider`, `investigateModel`, `investigateReasoning`)
  - independent review (`review`: `auto`, `supervisor`, `independent`) and the reviewer profile (`reviewProvider`, `reviewModel`, `reviewReasoning`)
  - the task tracker (`tracker`), whether the supervisor writes to it (`trackerUpdates`) and the path to a custom adapter (`trackerGuide`)
- **A delegation policy for top-level threads.** Unless `delegation` is `off`, the plugin adds instructions asking the thread's agent to delegate investigation and implementation with the skill. `prefer` still allows quick reads and trivial edits; `strict` forbids project edits. Child threads and side chats get no policy, so implementers do their own work.
- **A Delegate row in the thread context card**, showing the model and passes that apply to the thread. Clicking it opens a dialog to change the values for the thread or for its project.
- **Composer controls:**
  - a Delegate button beside the voice button, which opens a dialog to change settings for one run and send
  - a "Delegate…" row in the `+` menu, which opens the same dialog (the button is hidden when the composer uses its compact layout)
  - a "Send as delegated task" row in the send button's menu, which sends straight away with the saved settings

  Each sends the draft as `/delegate <changed settings>` followed by the draft as the task. With an empty draft in an existing thread, the task is the next steps agreed in that conversation.
- **Settings for all projects** on the Delegate settings page. The page and the thread and project dialog use the same form: **Delegation**, **Models**, **Review and results**, and **Planning and tasks**. At the end, **More settings** holds the fix pass limit, the limit on child threads running at once, tracker updates and the custom tracker guide. It starts closed unless one of its visible settings can be reset. The form hides the reviewer model when independent review is set to **Never**, tracker updates when there is no tracker, and the guide unless a custom tracker is selected. Reset on the settings page restores the plugin's default. Below the form, **Projects with their own values** lists project overrides and lets you remove them.
- **Profile warnings** in the forms and CLI. **Use supervisor's model** clears the profile so it uses the settings of whichever thread runs `/delegate` as supervisor. Otherwise, choose a provider, one of its models and a reasoning level. If bb cannot fetch a provider's model list, Delegate does not warn about the model. The skill stops and asks you before spawning a role whose profile reports an issue.

## CLI

The skill reads its settings with `bb delegate settings --json`. The same commands are available to you:

```sh
bb delegate settings [--thread <id>] [--project <id>] [--json]
bb delegate set <key> <value> --level thread|project|global [--thread <id>] [--project <id>]
bb delegate unset <key> --level thread|project|global [--thread <id>] [--project <id>]
```

Run from a thread, the commands use that thread and its project. `--project` on its own means the project rather than the calling thread. Keys are listed under Saved settings above; `passes` takes 1–20.

`settings --json` reports a warning in `profiles.<role>.issue`, or `null` if there is no warning. `set` rejects unknown provider IDs, but saves one key at a time even if the profile is incomplete or the model does not match the provider. It reports the issue so you can correct the other keys.

## Task trackers

Use `/delegate task=conversation` for agreed next steps or `/delegate task=docs/plan.md` for a file. Use `/delegate task=DOC-12` for a tracker task, `/delegate task=next` for ready work, or `/delegate task=next:DOC-12` for ready work under a goal. Existing file paths are read as files. The supervisor skips tasks already in progress unless you name them explicitly and reports on each task separately.

| Setting | Values |
| --- | --- |
| `tracker` | `auto` (default) uses [taskmd](skills/delegate/trackers/taskmd.md) when `.taskmd.yaml` exists at the repository root, and [bb Tasks](skills/delegate/trackers/bb-tasks.md) otherwise. Choose `none`, `bb-tasks`, `taskmd` or `custom` to override this. |
| `trackerUpdates` | `auto` (default) writes to bb Tasks and reads file-based trackers without changing them. `on` allows writes and `off` forbids them. Writes include status changes, reports, sub-tasks and thread attachments. |
| `trackerGuide` | Path to your adapter for `tracker=custom`. Leave it empty otherwise. Use an absolute path, a path starting with `~/`, or one relative to the repository root. Quote paths with spaces. |

For example, `bb delegate set tracker taskmd --level project` selects taskmd for a project. Only the supervisor updates tasks, and it never commits or pushes tracker files unless you ask. Use one supervisor at a time to pick ready work from a store; the tracker does not reserve a task when it lists it.

### Custom adapters

A custom adapter is a Markdown file with instructions, not executable code. Use the same headings as the built-in adapters and describe any operations the tracker does not support. For example, this is a minimal read-only adapter for a taskmd store with a different config file:

```markdown
## Read one task
Run `taskmd --config config/tasks.yaml get <id> --exact --format json` from the repository root.

## List ready tasks
Run `taskmd --config config/tasks.yaml next --status pending --format json`.
For a goal, add `--root <goal-id>` and keep only work in scope.

## Set status
Not supported by this read-only adapter.

## Add the report
Not supported. Report in the conversation only.

## Create a sub-task
Not supported.

## Attach a thread
Not supported.
```

### Dispatch a bb Tasks task to a supervisor

Create a preset yourself or ask Delegate to create it. It will not create one automatically. Choose the provider, model, reasoning level and permission mode (`accept-edits`, `auto` or `full`). Use the project default environment so the supervisor can spawn children in their own worktrees:

```sh
bb tasks preset create --name "Delegate supervisor" \
  --provider <provider> --model <model> --reasoning <level> \
  --permission <mode> --environment project-default \
  --instructions "Use the delegate skill as supervisor for the dispatched bb Tasks task. Use tracker=bb-tasks and task=<the dispatched task key>."
```

Choose the preset in the task's dispatch menu or run `bb tasks dispatch DOC-12 --preset "Delegate supervisor"` with your task key.

## Where values are stored

| Level | Storage |
| --- | --- |
| All projects | The plugin's key-value storage, under `global` (Settings → Installed plugins → Delegate) |
| One project | The plugin's key-value storage, under `project:<project-id>` |
| One thread | The thread's plugin metadata, under the `delegate` namespace |

## Development

```sh
npm install
npm run typecheck
npm test          # node:test, using bb's fake plugin host
bb plugin build
bb plugin install .        # first time
bb plugin reload delegate  # after changes
```

`settings.ts` holds the rules shared by the server, the UI and the tests. `server.ts` stores the values and registers the RPC methods and the CLI. `app.tsx` is the UI.

The context card row, app overlays and provider picker use bb SDK APIs marked experimental, so a bb update may need small changes here. Run `bb plugin types` after upgrading bb to update the SDK declarations.

## Limits

- bb shows the thread context card only in panes wide enough for it, and only while bb's `threadContextCard` experiment is on; otherwise the Delegate row is not visible. The composer controls and the CLI work either way.
- The per-run dialog's Delegate button is disabled while the thread is running a turn, so a delegation never steers a turn already in progress.
