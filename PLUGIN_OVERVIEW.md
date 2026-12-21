Keep the discussion in your current thread while a child thread does the work. Your current thread acts as supervisor: it briefs the child, checks the result and asks follow-up questions or requests fixes so you don’t have to pass messages between threads.

## Try it

In a new top-level thread, choose **Delegate** in the composer or send a request like this:

`/delegate kind=investigate Which checks run in CI but not in the local test command? Cite the files.`

Investigators report their findings. They’re instructed not to edit the project, but this isn’t a read-only sandbox.

To make a change, ask for it with `/delegate kind=implement`. The implementer commits in a separate Git worktree. The supervisor reviews the diff and runs checks. By default, you get a reviewed branch, not a merge.

For documentation-only changes, use `/delegate kind=document` or let the supervisor choose it automatically. Document has its own model settings and follows the same worktree and review process as Implement. Use Implement for changes to both code and documentation.

Choose a model for each role or use the supervisor’s model. Risky changes get an independent review by default. You can require one for every change. Use `/catch-up` to recap progress and answer outstanding questions.

## Requirements and permissions

You need bb 0.50 or later, a configured provider and a Git project with at least one commit and bb worktree support. Child threads use provider quota and normally inherit your thread’s permission mode. Opening pull requests requires an authenticated GitHub CLI.

Tracker tasks are optional. By default, Delegate can update bb Tasks even during investigations, but only reads file-based trackers. It also supports custom adapters. For taskmd suggestions, install the native taskmd CLI on the workspace machine (macOS or Linux).

Save sets of role models under **Manage teams** in Delegate settings and reuse them across projects or for a single run. Existing model settings aren’t migrated on upgrade.

See the [user guide](https://github.com/nickcox/bb-plugin-delegate/blob/main/docs/guide.md) for settings and examples.
