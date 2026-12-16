# Contributing to Delegate

For ordinary use, [install a tagged release from GitHub](README.md#install). bb supplies npm for Git installs. To develop from a checkout, use Git, bb 0.50 or later with the `bb` CLI, and Node.js with npm (we recommend Node.js 24.15 or later in the 24.x series for jsdom). You’ll need access to GitHub and the npm registry.

## Build and test

```sh
git clone https://github.com/nickcox/bb-plugin-delegate.git
cd bb-plugin-delegate
npm ci
npm run verify
```

`npm ci` installs the locked dependencies, including the development-only UI tools. `npm run verify` runs the core tests (`npm test`), both mock UI suites (`npm run test:ui`), typecheck, the plugin build, Git whitespace checks and the [SDK comparison](#sdk-compatibility). A different local SDK version produces a warning, not a failure. The build writes the server, host and app bundles to `dist/`.

Verification uses a fake bb host and doesn’t install or reload the plugin. See the [regression checklist](REGRESSION.md) for manual checks.

## Try a local build

A local install runs the checkout with full trust. Review the code first. In a bb setup without another copy of Delegate installed, run this from the repository root:

```sh
bb plugin install .
```

After changes, rebuild and reload the local plugin:

```sh
bb plugin build
bb plugin reload delegate
```

## Project structure

| Files | Responsibility |
| --- | --- |
| [package.json](package.json) | Plugin metadata, entry points, skill directory, SDK pin and scripts |
| [settings.ts](settings.ts) | Shared defaults, validation, precedence, profiles, policy instructions and request text |
| [server.ts](server.ts) | Storage, model checks, RPC methods, CLI commands and instructions for top-level threads |
| [task-discovery.ts](task-discovery.ts), [host.ts](host.ts), [taskmd.ts](taskmd.ts) | Resolve the tracker and workspace on the server, then check the folder and list taskmd tasks on the selected machine |
| [app.tsx](app.tsx) | Registration of the settings page, thread context row, overlays and composer controls |
| [settings-surfaces.tsx](settings-surfaces.tsx), [run-dialog.tsx](run-dialog.tsx) | Saved settings and one-run composer dialog respectively |
| [fields.tsx](fields.tsx), [use-delegate-settings.ts](use-delegate-settings.ts), [latest-result.ts](latest-result.ts) | Shared fields, RPC updates and handling of overlapping requests |
| [composer.ts](composer.ts) | Task source, applicable fields, draft handling and submission checks |
| [delegate](skills/delegate/SKILL.md), [tracker adapters](skills/delegate/trackers/), [catch-up](skills/catch-up/SKILL.md) | Instructions for the supervisor, tracker operations and recovery after interruptions |
| [test/](test/) | Settings, composer and fake-host server tests |

Keep the [user guide](docs/guide.md) and [bb listing](PLUGIN_OVERVIEW.md) consistent with the commands and settings.

## Storage

| Level | Where bb stores the values |
| --- | --- |
| All projects | Plugin key-value storage under `global` |
| One project | Plugin key-value storage under `project:<project-id>` |
| One thread | Thread plugin metadata in the `delegate` namespace under `settings` |

The supervisor keeps its task records under `$BB_THREAD_STORAGE/delegate/<task>/`. These files are separate from saved settings and tracker data.

## SDK compatibility

bb bundles the plugin SDK. Delegate requires SDK 0.6.157 or later and pins 0.6.157 for development in [package.json](package.json). The context card row, app overlays, live sidebar thread list and provider picker use experimental APIs that may change after a bb update.

The composer API reports a block message but no reason code or upload count. [composer.ts](composer.ts) waits briefly only for bb’s two recognised empty-editor messages. Delegate can’t detect an upload independently if bb doesn’t report a block.

Compare the pinned SDK with your local bb version:

```sh
bb --version
npm ls @get-bb/plugin-sdk
bb plugin types --check
```

`--check` reports a mismatch with a non-zero exit status and changes nothing. Inspect the pinned declarations and build before deciding whether to update. Running `bb plugin types` without `--check` changes the pin.
