# Delegate user guide

[Install and try Delegate](../README.md#install) · [Task sources](#task-sources) · [Composer](#composer) · [Parallel work](#parallel-work) · [Review and fixes](#review-and-fixes) · [Landing](#landing) · [Catch up](#catch-up) · [Settings](#settings) · [CLI](#cli) · [Task trackers](#task-trackers) · [Troubleshooting](#troubleshooting)

## Task sources

Start in a top-level thread that isn’t a fork. You can use both `/delegate` and `/catch-up` there, even with the automatic delegation policy off. A fork without a parent gets `/delegate` only. Children, including forks with a parent, get neither skill. The automatic policy doesn’t apply to children or forks.

In a child thread, the Delegate button is hidden. bb still shows the **+** and send menu entries, but disables them. Delegate follows parent changes in bb’s live thread list. If the thread isn’t listed, Delegate checks its parent when you open the thread and again before sending. The controls are unavailable while the initial check runs or if it fails. Reopen an already open menu to see the updated options.

Running `/delegate` makes the current thread the supervisor. You authorise it to start child threads and worktrees, send messages to the children and have implementers commit on their worktree branches. Children consume provider quota and normally inherit the supervisor’s permission mode, adjusted for the child provider. [Landing](#landing) and [tracker updates](#task-trackers) have separate settings.

You don’t need a tracker for a text request, agreed next steps or a Markdown file. The supervisor checks these sources in order and uses the first match:

1. `/delegate task=conversation` uses the next steps you agreed on in this thread, excluding ideas you set aside.
2. `/delegate task="docs/import plan.md"` reads an existing file. Relative paths start in the current workspace. An existing file takes precedence unless the request explicitly pairs a built-in tracker with a bare ID in its format. For example, `tracker=taskmd task=Makefile` and `tracker=bb-tasks task=DOC-12` name tracker tasks even when those files exist. Use `task=./Makefile` to specify the file. Saved settings alone don’t change file precedence.
3. `/delegate task=next` picks ready work from the project. `/delegate task=next:DOC-12` limits it to work under a goal, excluding the goal itself. Either can start several tasks.
4. `/delegate task=DOC-12` reads one tracker task by ID, even if it’s already in progress.
5. `/delegate Add a test for an empty import file.` uses the task text you supply.
6. `/delegate` on its own uses the agreed next steps. If the conversation is unclear, the supervisor checks the thread history and asks if it still can’t tell what you agreed.

Use `Extra instructions:` to change a constraint for this run. These instructions take precedence over conflicting parts of the task. The supervisor points out conflicts in its plan and includes your instructions in each brief and review.

```text
/delegate task=docs/plan.md

Extra instructions:
Keep the old command name as an alias. Don’t add dependencies.
```

Three options apply only to the request. You can’t save them with `bb delegate set`.

| Option | If omitted | Values |
| --- | --- | --- |
| `task` | Request text, then agreed steps | `conversation`, file path, tracker ID, `next` or `next:<goal-id>` |
| `kind` | Supervisor chooses | `document` for documentation-only changes, `implement` for other changes or `investigate` for an answer |
| `base` | Current branch in the target checkout | Branch to start worktrees from |

The supervisor respects an explicit kind. With **Let the supervisor choose**, it chooses by what you want done, not the file extension. A code change with a guide update uses Implement even if split into separate tasks. A request to explain the guide without changing it uses Investigate.

`/delegate kind=document Update the setup guide to match the current installation commands.`

Document uses its own model profile but counts as an implementation throughout this guide. It follows the same worktree, commit, review, fix and landing rules. The supervisor checks the diff changes only documentation. If code or configuration must change, the child stops and reports why. The supervisor asks you before proceeding unless it chose Document automatically and you already authorised those changes. In that case it starts an Implement child with the Implement profile and relevant checks.

The supervisor checks clarity, terminology, repetition and accuracy against the source. Checks can include links, anchors, formatting and a documentation build rather than unrelated code tests.

If a fix depends on facts nobody has established yet, the supervisor can investigate first and include the findings in the implementation brief. Investigators are instructed to leave the project unchanged. This isn’t a read-only sandbox. The supervisor [checks for changes](#review-and-fixes), and a tracked investigation can still update the tracker. For a bug, the report should explain how to reproduce it, where the failing case differs from a working one and what evidence supports the proposed cause.

## Composer

Use **Delegate…** in the `+` menu or the button beside the voice button. The button is hidden in compact layouts. Choose the task source and kind, add instructions or change the settings for this run. The dialog shows only the roles and options that apply to the selected kind. For example, an investigation has no landing option.

With **Text in the composer**, the draft is the task. With another source, the draft and anything you type in the extra instructions box go under `Extra instructions:`. You can supply a file path or tracker reference without a draft. Only existing threads can use agreed next steps.

With a text draft, **Send as delegated task** in the send menu skips the dialog and uses saved settings. bb 0.51 only shows the send menu when you can submit. With an empty draft in an existing thread, choose **Next steps agreed in this conversation** in the dialog or type `/delegate task=conversation`. An attachment alone isn’t task text. Wait for uploads to finish before sending. If you can’t send, see [troubleshooting](#troubleshooting).

### Choose a tracker task

Choose **Task tracker** as the task source. The **Task tracker** setting under **Planning and tasks** starts with your saved choice. Changing it here affects only this run. Browsing or selecting a suggestion doesn’t change or reserve a task.

**Submitting a task uses the saved `trackerUpdates` setting, even for an investigation.** By default the supervisor can update bb Tasks but not file-based trackers. The dialog has no one-run control for updates. To investigate without tracker writes, skip [bb Tasks dispatch](#dispatch-a-bb-tasks-task-to-a-supervisor) and type a direct request instead, replacing the example key:

```text
/delegate kind=investigate tracker=bb-tasks task=DOC-12 trackerUpdates=off
```

Focus **Task ID or selector** to list open tasks from bb Tasks or taskmd. Type part of a key or title to filter the list. Click a row or highlight it with ↑/↓ and press Enter. When you submit, Delegate sends the selected tracker and ID, for example `tracker=bb-tasks task=DOC-12` or `tracker=taskmd task=001`, even if the saved setting matches. A new worktree can’t switch that selection to another tracker. Enter without a highlighted row keeps what you typed. You can always type an ID, `next` or `next:<goal-id>`, even when the list is unavailable.

For bb Tasks suggestions, install the **Tasks** plugin and link exactly one Tasks project to your bb project. Delegate lists backlog, to-do, in-progress and in-review tasks from that project. To link a project, open one of its tasks in bb Tasks, choose **Dispatch target → Link a bb project** and select your bb project.

For bb Tasks, Delegate loads up to four pages of 500 tasks and tells you if there are more. Filtering searches only the loaded tasks. Choose **Refresh** to reload them or **Retry** after an error.

Before a new workspace exists, Delegate checks the selected host’s project checkout, or the primary checkout by default. The new workspace may differ. For a custom or personal folder, start the thread first or choose **bb Tasks** explicitly to skip detection.

With **No tracker**, choose another tracker or change the task source before sending. For a custom tracker, save a [tracker guide](#custom-adapters) in Delegate settings and enter the reference manually.

#### taskmd suggestions

taskmd is optional. For suggestions, install a trusted native taskmd binary on the workspace machine (macOS or Linux). Delegate runs `taskmd list --format json --no-color` there, not on the bb server. It uses the chosen tracker directory and keeps taskmd’s default unified worktree reads.

The list shows up to 2,000 distinct IDs. It includes blocked and in-progress tasks but excludes completed and cancelled tasks. Choose **Refresh** to reload the list. Before sending a selection, Delegate checks the workspace and tracker again without reloading the list. Manual entries keep your tracker setting, including automatic detection.

Delegate checks for `.taskmd.yaml` at the root of the current or reused workspace, including on remote machines. Only if it’s missing in a bb Git worktree does Delegate check the project checkout on the same machine. This works even when Git excludes the config locally. The picker tells you when it uses the project checkout. Delegate never searches other machines or copies the config.

- **Automatic detection** requires a regular config file. A directory or symlink causes an error. If no eligible checkout has a config, Delegate uses bb Tasks.
- **Explicit taskmd** lets the CLI handle an existing workspace config, including a symlink. If no eligible checkout has a config, taskmd runs in the workspace using normal CLI lookup, which can find `.taskmd.yaml` in a parent folder.

Both modes stop if the workspace config is missing and bb can’t confirm whether the workspace is a worktree. In the fallback project checkout, any config must be a regular file, not a symlink. Neither mode switches locations if a checkout is broken or a check fails.

**Installation and limits**

- Delegate checks `/opt/homebrew/bin/taskmd` on macOS, then `/usr/local/bin/taskmd` and `/usr/bin/taskmd`. It accepts macOS Homebrew links to the taskmd Cellar. It ignores `PATH`, shell wrappers, other link targets and binaries inside the workspace. The installation directories and system Git must be trustworthy. Delegate doesn’t verify publisher signatures or sandbox taskmd’s file reads.
- The picker supplies a minimal environment with `/usr/bin:/bin` for Git, without your shell, home directory variable or `TASKMD_*` overrides. The supervisor’s own CLI environment can differ. The picker stops after 10 seconds or 4 MiB of combined output. It doesn’t automatically retry.
- Suggestions require a JSON array (tested with taskmd 0.8.1). IDs must start with an ASCII letter or digit and contain only letters, digits, `_` or `-` (128 characters maximum). `next` and `conversation` are reserved. Invalid JSON, malformed rows or invalid open task IDs stop the listing. Delegate skips closed tasks and omits individual display fields with invalid types, unsafe controls or excessive length (512 characters for titles, 64 for statuses and priorities). Unicode titles, including compound emoji, are supported. Type the reference manually if your installation, platform or IDs aren’t supported.

### Choose a Markdown task

Choose **A Markdown file** and focus **Path**. Type part of a filename or folder path. Click or tap a result, or use ↑ and ↓ then Enter. For a filename with just one suggestion, Enter selects it. Escape closes the suggestions without closing Delegate.

You can also paste a path relative to the main workspace folder, such as `docs/Release plan.md`, `"./docs/Release plan.md"` or `docs/Release\ plan.md`. Use `/` between folders. Both `.md` and `.markdown` are supported. Extra project folders aren’t part of the search.

If results are partial, type more of the path. Suggestions can be out of date and omit ignored files and symbolic links. For these files or paths longer than the 256-character search limit, paste the full relative path and choose **Delegate**.

On send, Delegate asks bb to read that one file to check it’s accessible and inside the workspace. The check rejects missing files, links outside the workspace and files over bb’s read limit (25 MiB for Markdown in bb 0.51). Delegate discards the contents and sends only the relative path, for example `task="docs/Release plan.md"`.

If the workspace folder itself is a symbolic link, bb 0.51 can list its files but won’t verify them on send. Open the link’s target folder directly in bb and delegate from there.

- **Existing thread:** Delegate searches the thread’s environment, including remote checkouts and worktrees. If the search fails, retry. If the thread has moved, reopen Delegate.
- **New thread:** Delegate searches a selected existing environment. For a custom or personal folder, start the thread first. For a new worktree or provider workspace, Delegate searches the project checkout on the selected host when available, otherwise the project default. The picker tells you when it uses a project checkout. The new workspace may have different files. If that matters, start the thread first and choose the file there.

## Parallel work

The supervisor states the source, tasks, acceptance criteria, checks and settings in its plan. It then continues unless it needs a decision. Each child gets a written brief because it can’t see the supervisor’s conversation.

With `split=auto`, the supervisor can divide a request into tasks. It runs them together only if they affect separate files or modules, need no shared unresolved decision and can be reviewed and accepted separately. Use `split=off` to keep a task together or `parallel=1` to run children one at a time. The limit counts implementers, investigators and independent reviewers together. A lower bb machine limit can leave a child waiting to start.

Independent worktrees start at the same verified commit. Dependent work waits for the prerequisite to pass review and starts at its accepted commit. Starting there doesn’t authorise changes to the prerequisite branch. The supervisor records the intended destination separately.

Worktrees start from committed history. If an implementation needs local edits, the supervisor asks you to commit them or confirm that it should start without them. For a question about uncommitted changes, the investigator uses the current environment instead. Both agents are instructed to skip commands that write files there, including generated output. Temporary scripts or fixtures for an investigation are allowed only in a new isolated worktree.

## Review and fixes

The supervisor reads the diff and runs the checks itself. For investigations it checks the answers against the cited files, reproduction steps or command output. Implementations must start and finish in a clean worktree. For investigations the supervisor compares the final state with the starting state, including staged, unstaged and untracked files. It preserves existing work, reports unexplained changes rather than undoing them and keeps sensitive diffs out of task records and reports.

Independent review adds a reviewer in the implementer’s environment after the supervisor’s own review passes. The reviewer is instructed not to change files. The reviewer gets a separate thread even if it uses the same model. The supervisor decides which findings need fixes. A request for a new feature outside the task goes back to you or into the report as a possible follow-up.

- `review=auto` (default) requests review for risky changes such as migrations, security or permission changes, concurrency, public interfaces, deletions, large diffs (roughly 400 changed lines or more) or work that took at least two fix passes. After fixes the supervisor reassesses the risk and requests another review if newly required or if the fixes went beyond the findings.
- `review=independent` requires independent review for every implementation and again after fixes.
- `review=supervisor` leaves review to the supervisor alone.

The supervisor sends numbered findings to the same child, with file and line references, expected behaviour and which fixes are required. Each message counts as one fix pass for that task, however many findings it lists. Fixes go into new commits. The supervisor repeats its checks on the new commit. Each round of investigation follow-up questions also counts as a pass. Answering a child’s clarification question doesn’t.

### When work stops

The supervisor stops the affected task and asks you when:

- the task still fails review after the allowed passes, the same finding remains after two passes, or a child fails twice in a row;
- a question changes what gets built and the task, code and specification don’t answer it;
- an investigation disproves an assumption or leaves a choice you need to make;
- the next step is destructive, irreversible or external and you haven’t authorised it.

The supervisor sends a notification and explains what it tried and what it needs from you. Unrelated tasks can continue. You also get a notification when all the work is ready.

## Landing

`land` applies only to accepted implementations. Investigations end with a report, whatever the setting.

| Setting | Result |
| --- | --- |
| `land=none` (default) | Leave the branch and worktree for you. No merge, push or pull request. |
| `land=ff` | Fast-forward the destination to the exact accepted commit in a clean checkout. No merge commit. |
| `land=pr` | Push the accepted commit to the source branch and open a pull request with `gh`. You need remote access and an authenticated GitHub CLI. The PR stays open for review. |

For fast-forwards and PRs, **Commit history** appears below the accepted work setting. Review fixes stay separate until reviews finish. **Leave the branch** keeps the reviewed history unchanged.

| Commit history | What happens after review |
| --- | --- |
| Repository default (`repo`) | Follow repository guidance. Keep commits if there is no guidance. |
| Group related changes (`group`) | Fold corrections into the changes they fix. Keep changes separate if they can be understood or reverted independently. |
| One commit per task (`single`) | Combine the task’s changes into one commit. |
| Preserve commits (`preserve`) | Keep the reviewed commits. |

Repository instructions including AGENTS.md take precedence. The supervisor reports conflicts. Only unpublished commits from this task may change. New messages describe the result. The supervisor verifies the same parent and identical reviewed tree before using the final accepted SHA for landing or dependent work.

Before a fast-forward or PR, the supervisor checks the repository, clean worktree, accepted commit and recorded destination commit, including the remote destination for a PR. If either branch has moved, landing stops. Unexpected changes need your decision. If the base advanced as expected, the implementer updates the branch as needed and the supervisor repeats checks, required reviews and the commit history step before accepting the new tip. It never force-pushes.

Fast-forwards run one at a time. Independent PRs target the agreed base. A stacked PR needs the prerequisite branch on the remote at the accepted commit. The supervisor verifies the remote tips before opening a PR and checks its base, head commit and URL afterwards.

The final report links each child and lists commits, checks, fix passes and review results, or investigation findings, evidence, recommendations and remaining questions. At task completion the supervisor [automatically archives eligible children](../README.md#when-children-are-archived). Unlanded implementations stay open.

### View changes

For each `land=none` implementation that passes all required reviews, the supervisor’s report includes a row below the task heading. It links to the child thread and shows the short SHA of the reviewed commit.

Choose **View changes** to open the supervisor’s side panel. It shows the committed changes from the original base to the reviewed commit. Opening the panel doesn’t approve or land anything.

The panel reads the child worktree when it loads, not a saved snapshot. If `HEAD` no longer matches the reviewed commit or a preview is unavailable, use the child thread link to follow up.

## Catch up

Run `/catch-up` in the supervisor thread. It recaps activity since your last message, including failures and work still running. It checks older records for unresolved decisions too. It distinguishes accepted work from an open PR or a landed change by checking Git and PR state where available. An idle or archived child doesn’t prove the work landed.

The supervisor keeps `task.md`, briefs, fix messages, reports and reviews in `$BB_THREAD_STORAGE/delegate/<task>/`. `task.md` records the source, criteria, overrides, children, progress, landing details and any **Waiting on the user** questions. These are thread records, separate from your tracker.

After an interruption, the supervisor compares those records with thread history, Git, the tracker and any PR before resuming. It reports gaps rather than repeating an action whose outcome is unclear. `/catch-up` makes no changes until you answer. It asks the most important question first, gives options and a recommendation, then acts only on your answer before asking the next question.

## Settings

For each behaviour setting, a one-run choice takes precedence over the thread setting, then the project setting, then the value for all projects. The plugin default applies if you haven’t set a value. The supervisor reads settings before planning and again before starting each child.

- **Settings → Installed plugins → Delegate** sets values for all projects. Reset restores the plugin default. **Projects with their own values** lists project overrides and lets you remove them.
- In the **Delegate** run dialog, select **thread** or **project** to edit saved defaults. A new thread with a selected project offers only **project**. Close settings to return to the run. Saved defaults apply to fields you haven’t changed for this run. Thread values still take precedence over project values.
- The **Delegate** row in the thread context card shows the implementer model and pass limit. Open it to change thread or project values. Reset removes the override so the next level applies.
- **More settings** in the saved settings forms contains the pass and concurrency limits, tracker updates and custom guide. Choose a tracker to see update options, or **Custom** for the guide.

| Key | Default | Permitted values |
| --- | --- | --- |
| `delegation` | `off` | `off`, `prefer`, `strict` |
| `passes` | `5` | Whole number from 1 to 20 per task |
| `parallel` | `4` | Whole number from 1 to 10 across all child roles |
| `split` | `auto` | `auto`, `off` |
| `review` | `auto` | `auto`, `supervisor`, `independent` |
| `land` | `none` | `none`, `ff`, `pr` |
| `commitHistory` | `repo` | `repo`, `group`, `single`, `preserve` (only for `ff` or `pr`) |
| `tracker` | `auto` | `auto`, `none`, `bb-tasks`, `taskmd`, `custom` |
| `trackerUpdates` | `auto` | `auto`, `on`, `off` |
| `trackerGuide` | Empty | Single-line path for a custom adapter, or empty |

### Automatic delegation

With `off`, use `/delegate` or ask explicitly. `prefer` asks the agent to delegate investigations, documentation changes and coding but allows quick answers and trivial edits of a line or two. `strict` tells it to delegate coding, documentation changes, investigation, bug reproduction and audits, and not to edit project files itself. It can still read files to plan, answer questions and review work.

The policy gives instructions only to top-level threads that aren’t forks. It doesn’t enforce permissions. Even under `strict`, you can explicitly ask the agent to do a particular task itself.

### Models and reasoning

Each child initially uses the supervisor’s provider, model and reasoning level. **Upgrading:** Delegate does not migrate existing model settings. Choose your models again after updating. Other settings are unchanged.

All profile keys default to empty. Each accepts a name of up to 120 characters or an empty value (`same` in the CLI).

| Role | Provider | Model | Reasoning level |
| --- | --- | --- | --- |
| Implementer | `provider` | `model` | `reasoning` |
| Document | `documentProvider` | `documentModel` | `documentReasoning` |
| Investigator | `investigateProvider` | `investigateModel` | `investigateReasoning` |
| Independent reviewer | `reviewProvider` | `reviewModel` | `reviewReasoning` |

**Use supervisor’s model** clears all three fields for that role. The child then uses the profile of whichever thread runs `/delegate`. An explicit saved profile doesn’t fill gaps from the supervisor. Choose a provider, a model and a reasoning level if the model offers one.

Leave the reasoning level blank only if bb confirms the model has no selectable levels. In that case the picker clears any previous level. Before starting each child, [the spawn command](#spawn-a-child) reads the current settings and checks the exact model and level at the destination, including any changes for this run. If it can’t verify your choices, the supervisor asks you what to use. See [troubleshooting](#troubleshooting) if a working supervisor model fails this check.

For one run, selecting a role’s profile in the dialog supplies all three values, even those that match saved settings. A conversational request overrides only the keys you specify. For example, if you name only an investigator model, the supervisor checks whether the existing provider and reasoning settings work with it. Neither method changes saved settings.

### Teams

To reuse different combinations of models, open **Settings → Installed plugins → Delegate → Manage teams**. Enter a unique name and choose **Save as new team**. This copies all four global profiles, including **Use supervisor’s model** choices. Edit the copy under **Edit team** without selecting it for use. Names ignore case and can contain up to 80 letters, numbers, spaces, dots, underscores or hyphens. Start with a letter or number. `Inherit` is reserved.

With more than one team, **Models** offers a selector. Global edits change the selected team everywhere. Projects, threads and runs can inherit or select a team. Changes to individual roles at these levels apply only there. Switching teams keeps these overrides. **Reset** removes a local override, while **Use supervisor’s model** explicitly selects the supervisor’s profile. Within a team, **Reset** restores the supervisor’s profile.

The most specific selection (run, thread, project, then global) supplies all four models. Delegate ignores broader role overrides, then applies overrides from the selected level through to the run. For example, if the project overrides Economy’s reviewer, `/delegate team=Economy review=independent Add an import test` uses Economy’s own reviewer even when Economy is already the global choice. Review policy, landing and tracker permissions are separate.

Renaming a team keeps its selections. To delete the global team, choose a replacement and confirm. Projects and threads using a deleted team inherit again. With one team left, all project and thread selections are cleared permanently, but role overrides remain. You can rename or delete Default like any other team. You cannot delete the last team.

## CLI

Run these settings commands from a bb thread to use that thread and its project. `--project` alone targets the project without the calling thread’s overrides. Use `--thread` to select another thread. In the syntax below, replace angle brackets and their contents, and omit optional arguments in square brackets if you don’t need them.

```text
bb delegate settings [--thread <id>] [--project <id>] [--json] [--team <name>] [--override <key=value>]...
bb delegate set <key> <value> --level <thread|project|global> [--thread <id>] [--project <id>] [--json]
bb delegate unset <key> --level <thread|project|global> [--thread <id>] [--project <id>] [--json]
```

For example, inspect settings, select taskmd for the project, then remove that override:

```sh
bb delegate settings --json
bb delegate set tracker taskmd --level project
bb delegate unset tracker --level project
```

To copy the global profiles, select the copy globally and for this thread, return the thread to inheritance and preview an explicit one-run choice:

```sh
bb delegate team save Economy
bb delegate set team Economy --level global
bb delegate set team Economy --level thread
bb delegate unset team --level thread
bb delegate settings --json --team Economy
```

`--team` requires `--json`. It previews the team in `profiles` without changing saved settings. You can also request a team in conversation, for example “delegate this using the Economy team”. Only for an explicit one-run choice, use the returned `teamId` as `--team-id <id>` on every spawn, including reviews. The ID survives renames. Each spawn uses the team’s latest models, then applies the requested role overrides. Edits don’t change running children. An unknown name or deleted ID stops the run.

`set` rejects unknown provider IDs but saves one key at a time, even if the profile is incomplete or the model doesn’t match the provider. It reports the issue so you can correct the other keys. `unset` removes the override or restores the default at `global` level.

### One-run overrides

Put `key=value` options in `/delegate` to change one run without saving settings. For example:

```text
/delegate passes=2 parallel=1 review=independent land=none task=docs/plan.md
```

To inspect a profile without starting work, use `settings --json` and repeat `--override` once per profile key. Substitute a model ID and level supported by your provider:

```sh
bb delegate settings --json --override provider=pi --override model="<model-id>" --override reasoning=high
```

Only the [profile keys](#models-and-reasoning) are valid with `--override`. The supervisor applies other request settings separately. A partial override of an inherited profile keeps the supervisor’s remaining defaults. `same` clears one key. Clear all three to restore inheritance. For a one-run model known to have no selectable levels, include `--override reasoning=same` alongside its provider and model to clear any previous level. Use `documentReasoning`, `investigateReasoning` or `reviewReasoning` for the other roles.

`profiles.implement`, `profiles.document`, `profiles.investigate` and `profiles.review` show the effective `provider`, `model`, `reasoning`, `sameAsThread` and `issue` (`null` if there’s no warning). An inherited reasoning level is empty for a model known to have no choices. `profiles` includes choices from `--team` and `--override`. `values`, `sources`, `summary`, `levels` and `profileIssues` still describe saved settings. Even with `issue: null`, `spawn` still checks which reasoning levels the model supports.

### Spawn a child

The supervisor uses `bb delegate spawn` for `implement`, `document`, `investigate` and `review`. It always uses the calling thread as the parent, enables automatic notifications and uses that thread’s project unless you supply `--project`. Each call resolves the role profile from current settings and supervisor defaults. Don’t copy model arguments from saved settings or earlier commands.

Use another project only when explicitly requested or unambiguous. Resolve the exact ID and checkout with `bb project list --json` and ask if unclear. Add `--project <target-project-id>` to each spawn for that project, including review. This changes where the child works, not which supervisor’s settings, profiles or overrides apply. Never create an intermediate supervisor. If verification fails, stop rather than retrying without `--project`.

Read the target checkout’s instructions and verify its branch and full base SHA before creating a worktree. Review the child’s changes in the target repository. Check the destination branch, SHA and remote there before landing. **View changes** works for direct children across projects when the ready worktree belongs to the child’s project.

For a new worktree, supply both `--machine` and `--base-branch`. To reuse an environment, run `bb environment list --project <project-id> --host <machine-id> --status ready --json`. Match the project, machine and workspace path before passing `--environment <id>` instead. Ask if there’s no clear match. For `implement` and `document`, this must be a ready bb-managed Git worktree. Investigators and reviewers can also reuse ordinary checkouts. For example, independent review uses the implementer’s environment. Pass the brief as text, not a server path. These shell examples read local files named by `$brief` and `$review_brief`:

```sh
bb delegate spawn --role implement --machine "<machine-id>" --base-branch "<base-ref>" \
  --title "Implement: <task>" --prompt "$(cat "$brief")"
bb delegate spawn --role review --environment "<environment-id>" \
  --title "Review: <task>" --prompt "$(cat "$review_brief")"
```

Selecting a profile in the run picker sends its provider, model and reasoning together, even if they match saved settings. Roles you leave untouched or hide use the run’s selected team or, if none, saved settings. For a request in conversation, pass only the requested profile keys for that role and run. Give a nonblank reason for overrides. For example, for “delegate an investigation for me using Opus 5.5”:

```sh
bb delegate spawn --role investigate --machine "<machine-id>" --base-branch "<base-ref>" \
  --title "Investigate: <task>" --prompt "$(cat "$brief")" \
  --override investigateProvider=claude-code --override investigateModel=claude-opus-5-5 \
  --override-reason 'User requested Opus 5.5 for this investigation'
```

The command checks the exact model in the existing environment or on the chosen machine for a new worktree. If the provider is unavailable, discovery is inconclusive or the reasoning level is unsupported, it stops without starting a child or substituting another selection. Overrides never change saved settings.

The JSON result contains `id`, `environmentId`, `role`, `profile`, `overrides` and `overrideReason`, not the brief. If `environmentId` is `null`, setup is pending. Keep the child ID and check `bb thread show <id> --json` after setup rather than starting another child.

## Task trackers

With `tracker=auto`, Delegate uses [taskmd](../skills/delegate/trackers/taskmd.md) if the workspace root or, for a bb Git worktree, the project checkout on the same machine contains `.taskmd.yaml`. The workspace takes precedence. Otherwise Delegate uses [bb Tasks](../skills/delegate/trackers/bb-tasks.md). Select `taskmd` or `bb-tasks` explicitly to override detection, `custom` for another adapter or `none` to require a different source. If the chosen CLI can’t resolve the project or task, the supervisor reports the problem instead of switching trackers.

Only the supervisor may update the tracker. The same rules apply to implementations and investigations. Writes include status changes, reports, sub-tasks and thread attachments. `trackerUpdates=off` forbids them and `on` allows them. `auto` permits writes to bb Tasks and reads file-based trackers without changing them. For a custom tracker, `auto` follows the adapter’s documented default or stays read-only. The supervisor never commits or pushes tracker files unless you ask.

Use one supervisor at a time to pick ready work from a tracker. Listing tasks doesn’t reserve them. The supervisor skips tasks already in progress unless named explicitly, rechecks readiness as tasks finish and doesn’t pick the same task twice in a run. When writes are allowed, it checks the status and marks the task started before starting a child. If that update fails, it reports the failure rather than assuming it claimed the task.

- **bb Tasks** uses `todo` tasks in the tracker project or direct sub-tasks of the named goal. Use the tracker project prefix or ID, not the bb project ID. Only one level of sub-tasks is supported. When writes are allowed, the supervisor comments on stopped tasks without changing their status.
- **taskmd** uses pending tasks with no unfinished dependencies or direct children. Goal selection excludes outside prerequisites and reports blockers. The default list has five recommendations, so filtering may require a larger limit. The supervisor resolves the tracker directory again from bb metadata because the picker sends the tracker and ID, not the directory. It uses that directory for reads, `next` and permitted writes without changing the code checkout or Git base. taskmd can read across worktrees but writes only in the selected tracker checkout. Before writing, the supervisor checks that the tracker location hasn’t changed and the task belongs to that checkout. If it can’t confirm both, it stops. When writes are allowed, the supervisor marks stopped tasks as `blocked`.

When writes and the adapter allow it, the supervisor creates sub-tasks for split work and reports the overall result on the parent. Otherwise it keeps the split in thread storage. An accepted investigation or landed implementation counts as done. An unlanded branch or open PR stays in review. The parent stays open until all its parts qualify as done.

### Custom adapters

Set `tracker=custom` and point `trackerGuide` to a Markdown file of instructions. Use an absolute path, a path starting with `~/` in the supervisor’s home directory or a path relative to the repository root. Quote paths with spaces. The supervisor asks for a usable guide if it’s missing or unreadable.

Use the built-in adapter headings and describe unsupported operations. Thread attachment is optional. For example, a read-only taskmd tracker with a different configuration file could use:

```markdown
## Read one task

Run `taskmd --config config/tasks.yaml get <id> --exact --format json` from the repository root.

## List ready tasks

Run `taskmd --config config/tasks.yaml next --status pending --format json`.
For a goal, add `--root <goal-id>` and keep only descendants, never the goal itself.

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

**Dispatch changes the tracker before Delegate runs.** bb Tasks attaches the supervisor and moves `todo` or `backlog` to `in_progress`. `trackerUpdates=off` prevents only subsequent writes. For read-only tracker access, skip dispatch and run this directly:

```text
/delegate tracker=bb-tasks task=DOC-12 trackerUpdates=off
```

Create a preset yourself or ask Delegate to create one. It won’t create one automatically. Supply a provider, model, reasoning level and permission mode (`accept-edits`, `auto` or `full`). Use the project default environment so the supervisor can create child worktrees. Replace `<provider>`, `<model>`, `<level>` and `<mode>` below. Leave `<the dispatched task key>` in the instructions. The supervisor takes the key from each dispatched task.

```sh
bb tasks preset create --name "Delegate supervisor" --provider "<provider>" --model "<model>" --reasoning "<level>" --permission "<mode>" --environment project-default --instructions "Use the delegate skill as supervisor for the dispatched bb Tasks task. Use tracker=bb-tasks and task=<the dispatched task key>. Defer all further tracker writes to Delegate's trackerUpdates rules, including updates requested by dispatch."
```

Choose the preset in the task’s dispatch menu or substitute your task key here:

```sh
bb tasks dispatch DOC-12 --preset "Delegate supervisor"
```

## Troubleshooting

| Problem | What to check |
| --- | --- |
| No Delegate row | Use the thread header button in bb 0.51. It pins or unpins the context card when there’s room beside the transcript, or opens it as a popover in a narrow pane. The composer and CLI work without it. If the row says **Retry**, select it to reload settings. |
| Delegate is disabled | Wait for the current turn to finish. Finish or cancel any model edit and supply the required task text or reference. The dialog can’t steer a running turn. |
| Send is blocked | Wait for uploads to finish, check the draft and selected project, then retry. |
| Model warning | Check the provider, model and reasoning level for the affected role under **Models**. Use `bb delegate settings --json` to see which profile applies. |
| `invalid_profile` or unverified reasoning levels | Even with `issue: null` in `bb delegate settings --json`, starting a child requires bb to verify the exact model’s reasoning options on the target machine. No child starts if that check fails. Check provider access and model discovery there, then retry or select a verifiable profile for that role in the run dialog. Choose a supported level unless bb confirms there are none. |
| Delegate stopped working after a bb update | Run `bb plugin list` to check Delegate’s status. The [SDK compatibility notes](../CONTRIBUTING.md#sdk-compatibility) list the experimental APIs Delegate uses. |
| Unexpected settings | Check thread and project overrides before changing global settings. A run-only change won’t appear in saved values. |

For the full agent instructions, see the [delegate](../skills/delegate/SKILL.md) and [catch-up](../skills/catch-up/SKILL.md) skills.
