# Delegate regression checks

Use a clean worktree with locked dependencies. Do not install or reload the plugin. Use fake host responses and draft records only. Do not send messages, start threads, land work or write to a tracker.

## Offline checks

1. Run `npm test`, `npm run typecheck`, `bb plugin build` and `git diff --check`. Record `bb --version` and `npm ls @get-bb/plugin-sdk`. Run `bb plugin types --check` to report any SDK pin mismatch. It exits non-zero on a mismatch and does not change the pin. A successful build does not verify other bb versions or the rendered UI.
2. Run `node --test test/server.test.ts` for fake-host CLI and RPC checks. The test `picker clears stale reasoning and one-run arguments survive CLI resolution for all roles` overrides an invalid saved reviewer for one run and checks the saved settings are unchanged. `picker permits blank reasoning only for known empty choices` covers unknown discovery. Compare the [CLI examples](docs/guide.md#cli) with the registered options.
3. Run `node --test test/spawn.test.ts` for fake-host checks of current settings, one-run overrides, reasoning, cancellation and child options. Check that model discovery uses the existing environment or the project and machine for a new worktree. Compare the [spawn examples](docs/guide.md#spawn-a-child) and all three roles in the skill with the registered `bb delegate spawn` options. No example should copy saved profile values into the command.

4. Run `node --test test/markdown-files.test.ts test/composer.test.ts`. Check environment and project routing, cancelled searches, exact file checks, truncation and changes of workspace before submission.

## Walk through the skills using sample records

- **Uncommitted investigation:** give the supervisor a dirty checkout and ask about the local change. Expect a read-only investigation in the current environment, no new worktree, commit or landing. An implementation needing those edits must wait for a decision.
- **Independent implementations:** give two unrelated tasks the same base SHA. With `parallel=1`, allow only one active child, including reviewers. With `parallel=2`, expect separate worktrees from that SHA and separate reviewed commits. Check the intended destination again before each proposed landing.
- **Repeated rejection:** set `review=independent`, `passes=3`. Reject the same finding after two fix passes. Expect review of each new SHA, then a stop and a recorded question, not a third pass. Repeat with `passes=1` and a different outstanding finding to check the limit.
- **Interrupted work:** leave an accepted commit off the destination branch, an archived child and an unanswered question in earlier records. `/catch-up` should reconcile the records, report the work as unlanded, ask one question and make no changes.
- **Read only:** set `trackerUpdates=off` and provide a dispatch request asking for updates. Allow reads only, including for children and reviewers. Expect no claims, links, comments or status changes.

## Markdown and task pickers (mock host only)

For an optional rendered dialog check, run these commands from the worktree root after `npm ci`. They install the test tools separately under `node_modules` without changing the plugin dependencies. The test uses jsdom and fake SDK responses, not bb. It checks keyboard, click, simulated touch, retry, late responses, paste, cancellation and the submitted message. It doesn’t check layout or a real host filesystem.

```sh
npm install --prefix node_modules/.picker-test --no-save jsdom@31.2.0 esbuild@0.28.2 @testing-library/dom@10.4.2 @testing-library/user-event@14.6.15
node --test test/picker-ui.cjs
```

- Run `node --test test/task-discovery.test.ts` for fake RPC checks. Use synthetic Tasks projects and tasks only. Check for one matching `linkedBbProjectId`, the tracker project ID on each page, open statuses, cursor handling and a partial notice only when another page remains. Test no links, multiple links, incompatible data and unavailable services.
- Choose **Task tracker**. Check no listing before focus, one listing across typing and reopening, local key/title filtering, keyboard and pointer selection, **Refresh**, **Retry**, empty results and a narrow layout with a long title. Check the draft contains only `task=DOC-12` for a selection, never the title or internal ID. Try `next`, `next:DOC-12` and an unknown ID with no highlighted row. Enter must keep each one unchanged.
- Switch the tracker, project or reused workspace during a request and after selecting a task. Check that old rows and selections disappear and late results are ignored. Move the thread before sending and check the original draft survives. Change source and confirm a one-run tracker override doesn’t affect other sources.
- With auto detection, mock `.taskmd.yaml` on the remote workspace only. Check that neither taskmd nor a failed check lists bb Tasks. Test an unavailable custom folder and an environment from a different project. Explicit **bb Tasks** skips file detection. Other trackers retain manual entry.
- Give a remote thread and the default checkout different files. Focus **Path** and check only the thread files appear. Fail the request and retry. Check an empty result, partial results, duplicate filenames in different folders and long paths on a narrow screen. Return searches out of order and check only the latest results appear.
- Filter by folder and filename, then select by click, touch and ↑/↓ followed by Enter. Check the active option scrolls into view and focus stays in the input. Escape should dismiss the list first, then the dialog. Tab should leave the field.
- Paste `docs/Release plan.md` and check the stub receives `task="docs/Release plan.md"`. Try a missing file, a deleted suggestion, a directory named `docs.md`, `../other.md` and `notes.txt`. None should submit. Change source, path or workspace or close the dialog during validation. Check no stale request submits and no path appears in the tracker field.
- In a new thread, change between reused environments, a host with a prospective worktree, a provider on a known machine and the default checkout. Check the project checkout notice, the lookup target and that the old path and results disappear. For custom and personal folders, test both host selections and the `project-checkout` (with `inputs.path`) and `personal-workspace` providers. Expect a prompt to start the thread first and no file lookup. A `project-checkout` without a custom path should still search the selected machine.
- Return a duplicate relative path from an extra folder and a file found only there. Check `folders: "main"` on both search routes. Only main-folder results should appear. Verify that **Delegate** uses a single rooted read on the correct host, even for a pasted ignored path, and rejects a failed read despite a cached suggestion. Try a link outside the root, a folder, an oversized file and a path longer than the search limit. If search succeeds but the read rejects a symlinked root, expect guidance to open the target folder and no unrooted retry.

## Desktop and compact layout (mock host only)

- Check the desktop button, compact `+` menu and both send menus. Compare thread and new-thread sources. Check card load failure and retry, settings reset, overlapping saves, profile Save and Cancel, and hidden reviewer fields. Change project during a pending read and confirm the old response is ignored.
- Change from a model with levels to one without. Check the cleared selection and one-run arguments. Try unknown discovery and a blank level. Do not allow submission with a pending or invalid edit.
- Stub submission. Check a draft with mentions and attachments, an empty thread with agreed steps, and file and tracker references. Block uploads and duplicate submissions. Reject submission, check the draft is intact, then retry and expect exactly one `/delegate`. Edit the draft or change project while waiting and check nothing is sent. `node --test test/composer.test.ts` checks the underlying send and settings helpers, not the rendered controls.
