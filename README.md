# Delegate

Use `/delegate` in a bb thread to get an investigation report or a reviewed change on a Git branch. Your thread becomes the supervisor. It briefs a child thread, checks the result itself and sends back anything that needs fixing. You don’t need a task tracker.

```mermaid
flowchart TD
    S[Supervisor plans the task] --> I[Implement or Document in a Git worktree]
    S --> Q[Investigate and report]
    I --> R[Supervisor reviews the result]
    Q --> R
    R -->|Needs work| F[Child fixes or follows up]
    F --> R
    R -->|Accepted| A[Reviewed branch or report]
    R -->|Blocked or fix limit reached| U[You decide how to proceed]
```

## Install

You’ll need bb 0.50 or later with the `bb` CLI, Git and access to GitHub and the npm registry. bb supplies npm for Git installs. Separate Node.js and npm installations are only for [development](CONTRIBUTING.md).

**Installs and updates run third-party code with full trust.** Check the repository, tag and commit before confirming.

```sh
bb plugin install 'git:https://github.com/nickcox/bb-plugin-delegate.git@^0.5.0'
bb plugin source delegate
bb plugin list
```

`^0.5.0` tracks compatible `0.5.x` releases. To pin exactly `v0.5.0`, replace `@^0.5.0` with `@v0.5.0`. A bare URL tracks the default branch. Verify the source and commit with `source` and the running version with `list`.

If you installed Delegate with `^0.4.0`, you won’t receive `0.5.x` automatically. **Your Delegate model settings won’t migrate.** Note your model selections before upgrading, then run this command to opt in to `0.5.x` without reinstalling:

```sh
bb plugin update delegate --range '^0.5.0'
```

After upgrading, choose your models again in Delegate.

## Try a task

Open a new top-level thread in a Git project with at least one commit. You need a working provider and bb Git worktree support on the target machine. Children use provider quota and normally inherit your thread’s permission mode.

Start with a question about files. `kind=investigate` tells the agents not to change the project. It doesn’t enforce a read-only sandbox.

```text
/delegate kind=investigate Which checks run in CI but not in the local test command? Cite the files. Don’t run the checks or edit anything.
```

The supervisor states its plan, starts without waiting for approval and checks the investigator’s evidence. If bb can’t verify the model’s reasoning levels, [check the provider on the target machine](docs/guide.md#troubleshooting).

For a change, describe the behaviour you want and how to check it:

```text
/delegate kind=implement Reject empty email addresses on the sign-up form. Add a test for whitespace-only input.
```

For documentation alone, try `/delegate kind=document Update the setup guide to match the install script.` Document has its own model settings. The supervisor chooses it automatically for documentation-only changes and uses Implement for mixed code and documentation.

For either kind, the implementer commits on a worktree branch. The supervisor reviews the diff, runs checks and requests independent review for risky changes by default. To require a separate reviewer even for a small change:

```text
/delegate review=independent Fix the off-by-one error on the last page of search results. Test an exact multiple of the page size.
```

By default, the commits stay on the branch. No merge, push or pull request. In a successful reviewed `land=none` implementation report, the row below each task heading links to the child thread and shows the short reviewed SHA. Choose **View changes** beside it to inspect the committed changes from the original base in the supervisor’s side panel. Opening it doesn’t approve or land anything. The panel reads the child worktree when it loads, not a saved copy. If HEAD has changed or a preview is unavailable, use the child thread link to follow up. Run `/catch-up` in the supervisor thread for progress and outstanding decisions.

## When children are archived

At task completion the supervisor automatically archives only that task’s recorded children. It saves and accepts investigation reports and accounts for any changes first. Reviewers stay open until their findings are saved and follow-up is complete.

Implement and Document children stay open until the supervisor verifies the accepted change on the intended branch. If the supervisor merges later in the conversation or you tell it you merged the branch or PR, it checks Git or the PR record first. An unmerged `land=none` branch, a failed merge or an open PR doesn’t count. Read-only `/catch-up` never archives threads. Ask for follow-up before merging to reuse the child.

Archiving the last live thread can remove its worktree. The supervisor keeps children open for ongoing or unresolved work, planned reuse, or if archiving could disrupt other threads or lose work. Ask it to keep a child open if you’ll need it later.

## Delegate from the composer

Choose **Delegate…** from the `+` menu to use your draft, a Markdown file, a tracker task or agreed next steps. You can change models and review for this run. For agreed steps, you can also type `/delegate task=conversation`.

**Tracker tasks:** Browsing doesn’t change tasks. Submitting one allows bb Tasks updates by default, even for investigations. File-based trackers stay read-only by default. To avoid tracker writes, skip dispatch and use a direct request such as `/delegate tracker=bb-tasks task=DOC-12 trackerUpdates=off`. See [tracker setup and permissions](docs/guide.md#choose-a-tracker-task).

![Delegate dialog with agreed next steps selected and the default models, review and planning settings](docs/images/delegate.png)

## Change the defaults

**Upgrading:** Existing model settings aren’t migrated. Choose your models again after updating. You can now save and reuse [teams](docs/guide.md#teams) across projects.

[Automatic delegation](docs/guide.md#automatic-delegation) is off. Open **Settings → Installed plugins → Delegate** for all projects or the **Delegate** row in the thread context card for project or thread settings. The [user guide](docs/guide.md) covers review limits, landing options and the CLI.

## Licence

Delegate is available under the [MIT licence](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) for the UI components and helpers.
