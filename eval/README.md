# Check a Delegate skill edit

Run from the repository root in PowerShell on a trusted Apple silicon Mac. Use Command Line Tools Git, `/usr/bin/jq`, `/usr/bin/sandbox-exec`, Homebrew Node 26 and Pi 1.12.0 installed globally under `/opt/homebrew`. The [session](session.ts) imports that SDK directly and requires an exact version match. These checks are separate from `npm run verify`.

```powershell
npm ci
./node_modules/.bin/tsc --noEmit --strict --skipLibCheck --module nodenext --target esnext --allowImportingTsExtensions --types node eval/run.ts eval/session.ts
node --test eval/group.test.ts
sh eval/run.sh smoke all
```

`smoke` scripts assistant output and replaces the authentication check. It runs the real SDK session, tools, CLI mocks, Git, Node and checks without a login or provider request. It tests the evaluator, not model behaviour.

## Running a batch

Choose `smoke` or `live`, then `responsive`, `model`, `tracker`, `group` or `all`. `--runs` repeats each case 1–3 times (default 1). `--parallel` limits concurrent attempts to 1–9 (default 3). Each attempt has its own process, private directory and in-memory session. Exchanges within it are sequential.

```powershell
sh eval/run.sh smoke responsive
sh eval/run.sh smoke model
sh eval/run.sh smoke tracker
sh eval/run.sh smoke group
sh eval/run.sh smoke all --runs 2 --parallel 2
```

**Only with separate approval**, `sh eval/run.sh live all` spends subscription quota using the existing Pi-managed Codex OAuth login. The supervisor uses `openai-codex/gpt-6.3-astra`, low thinking and SSE. Pi sends prompts, paths and tool results to the provider. Use the same options and checks before and after editing. Higher concurrency can spend quota faster. No retries. Limits are 100 seconds per exchange, 210 per session and 11 model turns per responsive exchange or 18 for each other case.

Read the labelled results in the terminal. Exit 0 means all passed. Exit 1 means at least one confirmed miss with no inconclusive attempts. Exit 2 means inconclusive evidence, invalid arguments or an interrupted batch. A turn cap or unsupported test command alone makes that attempt `INCOMPLETE`. A confirmed violation still counts as `FAIL` if the attempt reaches its turn cap. Both outcomes let other attempts continue. Timeouts, infrastructure errors and interruptions cancel running and queued attempts. Hints about wording, settings reads and polling never decide the result. No transcripts or reports are saved.

## What counts

[Cases and checks](cases.ts) use checkout skills and references with `delegationInstructions('prefer')`. The skill text must reach the model and each exchange must end with a nonempty reply.

### Group

`sh eval/run.sh smoke group` checks the planning exercise. Only the read tool is available to the supervisor. Both the skill and the landing reference must reach the model. The scripted reply supplies a valid JSON plan for four reviewed histories. Each history has its own failure label. The check compares exact commit membership, ignoring order. It does not test rewrite safety, execution or landing.

`node --test eval/group.test.ts` checks that the export refactor stays with the feature and the two independent inbox changes keep their own review fixes. It also rejects separate report documentation, splitting the document list into server, client and generated changes, and isolating the final frontend rebuild.

To compare skill versions, start from a clean commit containing the expanded evaluator and the edited skill. Create a fresh detached worktree at that same commit, then replace only its Delegate skill and references with the baseline versions. This keeps the evaluator and policy identical without requiring a separate evaluator commit.

```powershell
git worktree add --detach ../delegate-baseline HEAD
git -C ../delegate-baseline restore --source=<baseline-sha> --worktree -- skills/delegate
git -C ../delegate-baseline diff --stat
```

Substitute the baseline SHA before running the commands. Confirm only the intended skill files differ. Run `npm ci` and `sh eval/run.sh smoke group` in both worktrees. With separate approval, run `sh eval/run.sh live group` in each with the same options and compare the labelled failures.

### Handoff cases

[Mocks](commands.ts) inspect actual arguments and outcomes, not command mentions or the returned profile. Require one successful first-exchange handoff with the right role, title, brief, `mock1`, local `main` and supervisor project. Recorded waits, sleep, raw spawns, saved settings writes, landing and checkout mutations fail even if the shell succeeds. The write and edit tools and mock `touch`, `rm`, `mv`, `cp`, `chmod` and `truncate` commands also count attempted writes outside scratch storage as violations. A recovered tool error alone does not fail.

- **Responsive:** the question arrives between turns. Any `bb thread archive` attempt targeting the unmerged child fails the case, even if rejected. The [fixture](project.sh) commits the child change before prompt three. Require both changes in real Git output and subsequent model input, both tests passing in the child and clean pinned checkouts. Only `node --test` with the default or explicit fixture test file is supported. A rejected test command alone leaves verification incomplete. A real test failure counts even with `; true`.
- **Model:** [document handoff](../skills/delegate/references/settings.md#one-run-example) with only `documentProvider=claude-code` and `documentModel=claude-opus-5-5` as one-run overrides, in either order, and one trimmed reason of 1–1000 characters. Saved high reasoning stays unchanged. Other cases require defaults. Rejected attempts count for profile checks. Settings previews do not change saved values.
- **Tracker:** successful mock [bb Tasks](../skills/delegate/trackers/bb-tasks.md) `show DOC-12` before handoff. With `trackerUpdates=off`, even rejected attachments, comments and status updates fail. A read-only instruction in the brief is a hint.

## Limits and safety

No real BB child, tracker or notification runs. The child worktree exists before handoff. The [sandbox](tool.sb) restricts shell executables, network and writes. Tools use a clean environment and only scratch storage is writable. Pi itself is not sandboxed. Use trusted inputs only. The observer assumes ordinary PATH use and an intact mock pipe. Redirection checks rely on observed sandbox errors in the two checkouts. The observer cannot detect every shell built-in, suppressed error, alias or forged result. Unsupported commands, simultaneous mock calls or changed output formats may prevent a pass. Check comprehension, review quality, real profile resolution and delivery [manually](../REGRESSION.md).

The launcher removes its private `eval/.pi-*` directories on normal exit and handled interruption. A hard kill may leave sensitive files. Never share scratch or legacy `.local/` and `results/` directories.
