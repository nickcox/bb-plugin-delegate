import assert from "node:assert/strict";
import test from "node:test";
import { isPinMismatch } from "./check-sdk.ts";

test("only the bb SDK pin mismatch is advisory", () => {
  const report = "This plugin uses the npm package @get-bb/plugin-sdk; pin is 0.6.157, host is 0.6.216.\r\n";
  const message = 'Error: Set "@get-bb/plugin-sdk" to 0.6.216 in devDependencies and re-run npm install.\r\n';
  assert.ok(isPinMismatch(1, report, message));
  assert.ok(!isPinMismatch(1, report.replace("157", "216"), message));
  assert.ok(!isPinMismatch(1, report, "Error: invalid manifest"));
  assert.ok(!isPinMismatch(1, report, message + "Error: invalid manifest"));
  assert.ok(!isPinMismatch(2, report, message));
  assert.ok(!isPinMismatch(null, report, message));
});
