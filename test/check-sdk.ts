import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const runtimeShims = new Set([
  "@pierre/diffs",
  "@radix-ui/react-alert-dialog",
  "@radix-ui/react-context-menu",
  "@radix-ui/react-dialog",
  "@radix-ui/react-dropdown-menu",
  "@radix-ui/react-hover-card",
  "@radix-ui/react-menubar",
  "@radix-ui/react-navigation-menu",
  "@radix-ui/react-popover",
  "@radix-ui/react-select",
  "@radix-ui/react-tooltip",
  "sonner",
  "tailwind-merge",
]);

const version = String.raw`(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){2}`;
const report = new RegExp(String.raw`^This plugin uses the npm package @get-bb/plugin-sdk; pin is (${version}), host is (${version})\.(?:\r?\n)?$`);
const hint = ' (`bb plugin types` does it for you)';
const shim = new RegExp(String.raw`^Set "([^"]+)" to [~^]${version} (.*)$`);

function isShimRecommendation(line: string) {
  const match = shim.exec(line);
  return !!match && runtimeShims.has(match[1]) &&
    match[2] === `in devDependencies — the version this bb shims at runtime${hint}.`;
}

// bb uses exit code 1 for both a pin mismatch and command errors.
export function isPinMismatch(status: number | null, stdout: string, stderr: string) {
  const versions = report.exec(stdout);
  if (status !== 1 || !versions || versions[1] === versions[2]) return false;

  const [message, ...recommendations] = stderr.replace(/\r?\n$/, "").split(/\r?\n/);
  const expected = `Error: Set "@get-bb/plugin-sdk" to ${versions[2]} in devDependencies and re-run npm install`;
  return (message === `${expected}.` || message === `${expected}${hint}.`) &&
    recommendations.every(isShimRecommendation);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { status, stdout, stderr, error } = spawnSync("bb plugin types --check", {
    encoding: "utf8", shell: true,
  });
  if (error) throw error;
  process.stdout.write(stdout);
  if (isPinMismatch(status, stdout, stderr)) {
    console.warn("Warning: the SDK pin differs from the local bb SDK. No changes made.");
    for (const line of stderr.trimEnd().split(/\r?\n/).slice(1)) {
      console.warn(`Warning: ${line}`);
    }
  } else {
    process.stderr.write(stderr);
    process.exitCode = status ?? 1;
  }
}
