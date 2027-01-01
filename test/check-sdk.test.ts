import assert from "node:assert/strict";
import test from "node:test";
import { isPinMismatch } from "./check-sdk.ts";

// stdout and stderr from bb 0.52.1, with the repeated shim wording shared.
const report = "This plugin uses the npm package @get-bb/plugin-sdk; pin is 0.6.157, host is 0.6.343.\n";
const message = 'Error: Set "@get-bb/plugin-sdk" to 0.6.343 in devDependencies and re-run npm install (`bb plugin types` does it for you).\n';
const shims = [
  'Set "@pierre/diffs" to ~1.7.2',
  'Set "@radix-ui/react-alert-dialog" to ^1.2.2',
  'Set "@radix-ui/react-context-menu" to ^2.4.2',
  'Set "@radix-ui/react-dialog" to ^1.3.2',
  'Set "@radix-ui/react-dropdown-menu" to ^2.2.2',
  'Set "@radix-ui/react-hover-card" to ^1.2.2',
  'Set "@radix-ui/react-menubar" to ^1.2.2',
  'Set "@radix-ui/react-navigation-menu" to ^1.4.2',
  'Set "@radix-ui/react-popover" to ^1.3.2',
  'Set "@radix-ui/react-select" to ^2.4.2',
  'Set "@radix-ui/react-tooltip" to ^1.4.2',
  'Set "sonner" to ^2.0.8',
  'Set "tailwind-merge" to ^3.7.3',
].map(line => line + ' in devDependencies — the version this bb shims at runtime (`bb plugin types` does it for you).\n');
const diagnostics = message + shims.join("");

test("accepts the legacy SDK message and bb 0.52.1 with all, some or no shim recommendations", () => {
  const oldReport = report.replace("343", "216").replace("\n", "\r\n");
  const oldMessage = 'Error: Set "@get-bb/plugin-sdk" to 0.6.216 in devDependencies and re-run npm install.\r\n';
  assert.ok(isPinMismatch(1, oldReport, oldMessage));
  assert.ok(isPinMismatch(1, report, diagnostics));
  assert.ok(isPinMismatch(1, report.replace("\n", "\r\n"), diagnostics.replaceAll("\n", "\r\n")));
  assert.ok(isPinMismatch(1, report, message + shims[0] + shims[11]));
  assert.ok(isPinMismatch(1, report.trimEnd(), message.trimEnd()));
});

test("requires exit 1 and exactly one report with different numeric SDK versions", () => {
  for (const status of [0, 2, null]) assert.equal(isPinMismatch(status, report, diagnostics), false);
  for (const stdout of [
    "", report + report, "unexpected\n" + report, report + "unexpected", report.trimEnd() + " extra",
    report.replace("157", "343"), report.replace("0.6.157", ""), report.replace("0.6.343", ""),
    report.replace("0.6.157", "0.6"), report.replace("157", "0157"), report.replace("157", "157-beta"),
  ]) assert.equal(isPinMismatch(1, stdout, diagnostics), false, stdout);
  assert.equal(isPinMismatch(1, report.replace("343", "343-beta"), message.replace("343", "343-beta")), false);
});

test("rejects other errors anywhere in stderr and incomplete or conflicting SDK advice", () => {
  const error = "Error: invalid manifest\n";
  for (const stderr of [
    "", error, shims.join(""), error + diagnostics, diagnostics + error, message + shims[0] + error + shims[1],
    message.replace("\n", " extra\n"), message.split(" and re-run")[0], message.replace("343", "344"),
    message.replace("devDependencies", "dependencies"), message.replace("does it for you", "updates it"),
    diagnostics + "Error: incompatible engines.bbPluginSdk", message + "Move sonner to devDependencies.",
  ]) assert.equal(isPinMismatch(1, report, stderr), false, stderr);
});

test("requires recognised shim packages, numeric ranges and exact CLI wording", () => {
  for (const line of [
    shims[1].replace("alert-dialog", "unknown"), shims[0].replace("~1.7.2", "1.7.2"),
    shims[0].replace("~", ">="), shims[0].replace("~1.7.2", "~1.7.x"), shims[0].replace("~1.7.2", "~1.7.2-beta"),
    shims[0].replace("devDependencies", "dependencies"), shims[0].replace("—", "-"),
    shims[0].replace("shims", "loads"), shims[0].replace(".\n", "\n"), shims[0].trimEnd() + " extra",
  ]) assert.equal(isPinMismatch(1, report, message + line), false, line);
});
