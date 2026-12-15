import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

// bb uses exit code 1 for both a pin mismatch and command errors.
export function isPinMismatch(status: number | null, stdout: string, stderr: string) {
  const versions = /@get-bb\/plugin-sdk; pin is (\S+), host is (\S+)\./.exec(stdout);
  return status === 1 && !!versions && versions[1] !== versions[2] &&
    stderr.trim().startsWith(`Error: Set "@get-bb/plugin-sdk" to ${versions[2]} in devDependencies`) &&
    !stderr.trim().includes("\n");
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { status, stdout, stderr, error } = spawnSync("bb plugin types --check", {
    encoding: "utf8", shell: true,
  });
  if (error) throw error;
  process.stdout.write(stdout);
  if (isPinMismatch(status, stdout, stderr)) {
    console.warn("Warning: the SDK pin differs from the local bb SDK. No changes made.");
  } else {
    process.stderr.write(stderr);
    process.exitCode = status ?? 1;
  }
}
