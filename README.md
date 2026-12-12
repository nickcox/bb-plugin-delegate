# Delegate

Hand a coding task to a bb thread and come back to a reviewed branch or an answer. The thread you’re in becomes the supervisor. It briefs a child thread, checks the result itself and sends back anything that needs fixing. You can follow the work in one conversation without passing messages between agents.

```mermaid
flowchart TD
    S[Supervisor plans the task] --> I[Implement in a Git worktree]
    S --> Q[Investigate and report]
    I --> R[Supervisor reviews the result]
    Q --> R
    R -->|Needs work| F[Child fixes or follows up]
    F --> R
    R -->|Accepted| A[Reviewed branch or report]
    R -->|Blocked or fix limit reached| U[You decide how to proceed]
```

## Install

You’ll need bb 0.50 or later, a Git project and a configured agent provider. The [GitHub repository](https://github.com/nickcox/bb-plugin-delegate) is private. You need access to it and Git authentication for GitHub over HTTPS on the machine where you install Delegate.

Run this in a terminal and confirm the install when bb prompts you:

```sh
bb plugin install https://github.com/nickcox/bb-plugin-delegate.git
```

Run `bb plugin list` to check that `delegate` is running. No initial configuration is needed. Automatic delegation is off by default. You can still use `/delegate`, `/catch-up` and the composer controls.

## Try a task

Open a thread in your project. Start with a question that leaves your project unchanged:

```text
/delegate kind=investigate Which checks run in CI but not in the local test command? Show me where each is defined.
```

The supervisor tells you what it plans to check and gets started without waiting for approval. An investigator gathers evidence. The supervisor checks the findings against the code or command output and reports what it could verify, what’s still unknown and where to find the full report.

For a change, describe the behaviour you want and how to check it:

```text
/delegate kind=implement Reject empty email addresses on the sign-up form. Add a test for whitespace-only input.
```

The implementer commits on a separate worktree branch. The supervisor reads the diff, runs the checks and reports the branch, commits, results and any fixes. By default, it leaves the branch for you. It doesn’t merge, push or open a pull request.

If you’ve already agreed on a plan in the thread, use it without copying it into a new prompt:

```text
/delegate task=conversation
```

To require a second review even for a small change, ask for a separate reviewer thread:

```text
/delegate review=independent Fix the off-by-one error on the last page of search results. Test an exact multiple of the page size.
```

When you return, ask the supervisor what’s happened since your last message. It checks the records and asks about unresolved decisions one at a time. It changes nothing until you answer.

```text
/catch-up
```

## Delegate from the composer

Use the Delegate button beside the voice button or choose **Delegate…** from the `+` menu. In compact layouts, use the menu. The dialog lets you change models, review and other settings for this run only.

In **Task**, choose **Text in the composer** to use your draft as the task. If you choose **Next steps agreed in this conversation**, **A Markdown file** or **Task tracker**, your draft becomes extra instructions. To skip the dialog and use saved settings, choose **Send as delegated task** from the send menu.

![Delegate dialog with agreed next steps selected and the default models, review and planning settings](docs/images/delegate.png)

## Change the defaults

Open **Settings → Installed plugins → Delegate** for all projects. Use the **Delegate** row in the thread context card for project or thread settings. Thread settings override project settings, which override the defaults for all projects. If the card isn’t visible, see [troubleshooting](docs/guide.md#troubleshooting) or use the [CLI](docs/guide.md#cli).

| Setting | Default |
| --- | --- |
| Automatic delegation | Off |
| Child models | Same as the supervisor |
| Parallel work | Split independent work, with up to four children running at once |
| Fix limit | Five passes per task |
| Independent review | When a change is risky |
| Accepted work | Leave the branch for you |
| Tracker updates | Update bb Tasks but leave file-based trackers unchanged |

To enable [automatic delegation](docs/guide.md#automatic-delegation), set `delegation` to `prefer` or `strict`.

See the [user guide](docs/guide.md) for task sources, stop conditions, tracker permissions and all settings. For local development, see [Contributing](CONTRIBUTING.md).

## Licence

Delegate is available under the [MIT licence](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) for the UI components and helpers.
