import { defineRpcContract } from "@get-bb/plugin-sdk";
import { z } from "zod";

// Allow the zero-width joiner in compound emoji, but not bidi controls or line breaks.
const label = (max: number) => z.string().max(max)
  .refine(value => !/(?!\u200d)[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value)).optional();
export const taskmdRow = z.object({
  id: z.string().max(128).regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/).refine(value => !/^(next|conversation)$/i.test(value)),
  title: label(512), status: label(64), priority: label(64),
});
export const taskLimit = 2000;
export const failures = {
  worktree: "Could not verify whether this workspace is a worktree. Check isWorktree in bb environment show before choosing a tracker.",
  workspace: "Could not check the workspace or .taskmd.yaml on this machine. Check the folder and permissions.",
  missing: "Install a native taskmd executable in a supported location on this Mac or Linux machine, or enter an ID manually.",
  failed: "Could not list tasks. Check taskmd list and the project configuration on this machine.",
  invalid: "Invalid taskmd JSON or unsupported task IDs. Check open task IDs and the installed version.",
  timeout: "taskmd took longer than 10 seconds. Enter an ID manually or retry.",
  overflow: "taskmd output exceeded 4 MiB. Enter an ID manually.",
  cancelled: "Task lookup cancelled.",
};
const result = z.union([
  z.strictObject({ error: z.enum(Object.keys(failures) as (keyof typeof failures)[]) }),
  z.strictObject({ tracker: z.literal("bb-tasks") }),
  z.strictObject({ tracker: z.literal("taskmd"), root: z.string().min(1),
    mainCheckout: z.boolean().optional(), tasks: z.array(taskmdRow).max(taskLimit), truncated: z.boolean() }),
]);
export type TaskmdResult = z.infer<typeof result>;

// Private server-to-host contract. Only the server resolves the workspace path.
export const hostContract = defineRpcContract({
  taskmd: {
    input: z.strictObject({ root: z.string().min(1), checkoutRoot: z.string().nullable().optional(),
      auto: z.boolean(), checkOnly: z.boolean() }),
    output: result,
  },
});
