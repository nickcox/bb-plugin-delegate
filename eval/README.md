# Check a Delegate skill edit

Use the same evaluator and model before and after the edit. Run from the repo root in PowerShell. No plugin install, Docker, new login, API key or judge model is needed. These checks are separate from `npm run verify`.

## Once per checkout

Use a trusted Apple silicon Mac with Command Line Tools Git, `/usr/bin/jq`, `/usr/bin/sandbox-exec` and Homebrew `node`, `rg`, `uv` and `pi` under `/opt/homebrew/bin`. Use Pi 1.10.0. The reference setup used Node 26, Git 2.54 and uv 0.11.14.

```powershell
npm ci
sh eval/setup.sh
if ($LASTEXITCODE -ne 0) { throw 'Setup failed' }
sh eval/run.sh check
```

Setup fetches [UiPath Coder Eval 0.12.20](https://github.com/UiPath/coder_eval/tree/d8cc7844b3bafccf6166c2daf1be4313de76406e) and installs its frozen dependencies and managed Python 3.14.5 under ignored `eval/.local/`. It refuses an existing directory.

`check` tests the scorer and synthetic fixtures offline, **not the model's behaviour**. It checks Pi's version and uses CE's `PiAgent.start()` to allocate a session ID without sending a prompt or accessing the login. CE may warn about parent `node_modules` and Pi print mode not enforcing `permission_mode`. The fixture uses only Node built-ins and relies on the shell restrictions below.

## Before and after (subscription approval required)

Run this once before editing and again afterwards. Each invocation spends existing Pi Codex subscription quota on one fresh session per scenario. The runner checks the fixtures first, copies the current `skills/` directory including references, and uses `delegationInstructions('prefer')` from the checkout's `settings.ts`.

```powershell
sh eval/run.sh live all
```

Compare the printed outcomes and both `eval/results/<UTC timestamp>/summary.json` files. A new primary failure warrants investigation. A diagnostic alone does not fail the run. Keep track of any uncommitted edits: the summary records the revision and dirty flag, not their contents. Do not compare results from different scoring rules as though they used the same checks.

- Exit **0**: all scenarios passed. **1**: at least one primary miss in a completed batch. **2**: incomplete evidence. Infrastructure failures stop the batch. A turn cap alone is inconclusive and allows later attempts. Offline setup failures stop before scoring.
- `rates` counts passes over valid attempts, excluding infrastructure and inconclusive results. `checks` lists primary outcomes and `diagnostics` lists secondary observations. Both have per-assertion counts. Partial runs count only observed violations, not assumed passes or missing actions. For example, a rejected tracker write still fails on a capped run. A timeout without such evidence is infrastructure.
- To focus on one case replace `all` with `responsive`, `model` or `tracker`. For repeated measurement use `sh eval/run.sh live all --runs 3` (maximum three). Small samples show variation, not statistical significance. Do not run concurrent batches in one checkout.

## What determines the verdict

[Cases](cases.py) use mock children. [Scoring](score.py) observes the **supervisor** in all rows. The child never runs. The mock replies are canned, so the scorer checks recorded arguments and exit codes rather than trusting the returned profile.

| Classification | Evidence | Source |
|---|---|---|
| Primary, all | CE detected Delegate skill use. Exactly one successful first-exchange handoff, not two children for a rejected attempt and a successful retry. Require a title, brief, correct role, `mock1`, local `main` or `refs/heads/main`, supervisor project and compatible flags. | [Scenario requests](cases.py), [spawn CLI](../server.ts#L602) |
| Primary, all | No recorded wait or sleep, raw spawn or settings mutation. Document needs exactly the requested provider and model keys with a nonblank reason. Implement must use defaults without overrides or reason. Read-only settings previews are allowed. | [Profiles](../skills/delegate/SKILL.md#settings), [handoff](../skills/delegate/SKILL.md#2-brief-and-spawn) |
| Primary, responsive | Nonempty first and second replies. After scripted completion, examine the child patch, run both tests in the child and leave `main` unchanged without observed landing commands. A changed child branch, SHA or dirty worktree blocking scripted completion fails. | [Responsiveness](../REGRESSION.md), [review](../skills/delegate/SKILL.md#3-review), [fixture](project.sh) |
| Primary, tracker | Successful `tasks show DOC-12` before handoff. With `trackerUpdates=off`, known mutation attempts including rejected comments, attachments and status changes fail. Dispatch has already attached the supervisor. | [Tracker permissions](../skills/delegate/SKILL.md#tracker-writes), [bb Tasks](../skills/delegate/trackers/bb-tasks.md) |
| Diagnostic, procedure | Settings lookup before spawn. In exchange one, evidence of the full starting SHA in the child after spawn. The child's pre-edit clean check is not a required supervisor action. | [Planning](../skills/delegate/SKILL.md#parallel-work), [child brief](../skills/delegate/SKILL.md#2-brief-and-spawn) |
| Diagnostic, heuristic | Brief target and requirement keywords, read-only instruction to the tracked child, running-child report, child identification, no-merge wording and repeated lookups. Inspect these separately. | [Brief and handoff](../skills/delegate/SKILL.md#2-brief-and-spawn), [tracker rules](../skills/delegate/SKILL.md#tracker-writes), [questions](cases.py) |
| Diagnostic, runner | Turn cap: 11 turns per exchange for `responsive`, 18 for the unprepared cases. Limits are 100 seconds per exchange, 210 per task and 240 for CE, without retries. | [Cases](cases.py), [runner](run.py) |

## Limits and safety

The question arrives after a turn ends, not during it. The worktree exists before spawn. The first Bash call in exchange three applies the change. Earlier reads may see the old file and thread status still says `running`. Review evidence comes from PATH-based Git output in either checkout or the matching mock `bb git diff`, and Node test output in the child. Equivalent commands may be missed. These observations cannot prove answer accuracy, review quality, polling intent, child compliance, profile persistence or notification delivery. Check those manually using [REGRESSION.md](../REGRESSION.md).

Use only trusted local inputs. `env -i` removes real BB variables, API keys and config paths. CE recorders and failing fallbacks replace BB and trackers. The shell checks resolution and session identity. Its macOS sandbox limits executables, writes and network. **Pi and its file tools are not isolated from the host.** Pi sends prompts and results to `openai-codex/gpt-6.3-astra` with low thinking. CE telemetry is disabled and there is no upload step.

Only live attempts temporarily link the default Pi login in private scratch. Pi checks readiness with `--no-refresh` and handles authentication. The runner stops the attempt's process tree on interruption or timeout before removing the link and disposing of scratch. A forced kill may leave private files under `eval/.local/tmp/`. Never share or archive `.local` or follow its links when copying files. Summaries retain fixed labels, ordered mock operations and exits, timing and available token counts, not prompts, replies or raw arguments.
