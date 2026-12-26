import { fileScope } from "./markdown-files.ts";
import type { PluginComposerApi } from "@get-bb/plugin-sdk/app";
import {
  PROFILE_KEYS,
  buildDelegateArguments,
  buildDelegateMessage,
  checkDelegateRequest,
  type DelegateRequest,
  type DelegateSettings,
  type Overrides,
  type TaskKind,
  type TaskSource,
} from "./settings.ts";

export function runFields(kind: TaskKind, review: DelegateSettings["review"], source?: TaskSource,
  land: DelegateSettings["land"] = "none") {
  return [
    ...(kind === "auto" || kind === "implement" ? ["implement"] as const : []),
    ...(kind === "auto" || kind === "document" ? ["document"] as const : []),
    ...(kind === "investigate" ? [] : ["review", "land"] as const),
    ...(kind === "investigate" || land === "none" ? [] : ["commitHistory"] as const),
    ...(kind === "investigate" || review === "supervisor" ? [] : ["reviewer"] as const),
    ...(kind === "auto" || kind === "investigate" ? ["investigate"] as const : []),
    "passes", "split", "parallel",
    ...(source === "task" ? ["tracker"] as const : []),
  ] as const;
}

export function runArguments(saved: DelegateSettings, run: Overrides, kind: TaskKind, source?: TaskSource,
  selectedTracker?: "bb-tasks" | "taskmd", team?: string) {
  const fields = runFields(kind, run.review ?? saved.review, source, run.land ?? saved.land);
  const keys = fields.flatMap((field) => {
    if (field === "implement" || field === "document" || field === "investigate" || field === "reviewer") {
      return Object.values(PROFILE_KEYS[field === "reviewer" ? "review" : field]);
    }
    return [field];
  });
  const overrides = Object.fromEntries(keys.map((key) => [key, run[key]]));
  // A selected ID must keep its tracker even if saved settings match now or
  // a new worktree would detect another tracker. Manual input uses normal overrides.
  if (source === "task" && selectedTracker) {
    delete overrides.tracker;
    return buildDelegateArguments(saved, overrides, `tracker=${selectedTracker}`, team);
  }
  return buildDelegateArguments(saved, overrides, "", team);
}

type Composer = Pick<PluginComposerApi,
  "key" | "scope" | "selection" | "draft" | "replace" | "submit" | "isRunning" | "isSubmitting" |
  "isEmpty" | "isSubmittingBlocked" | "submittingBlockedReason"
>;
type Draft = Pick<Composer["draft"], "text" | "mentions">;

export function defaultSource(composer: Pick<Composer, "scope" | "isEmpty">) {
  return composer.scope.kind === "thread" && composer.isEmpty ? "conversation" : "composer";
}

// A failed submission can restore a fresh snapshot of the same draft.
function sameEntries(current: readonly object[], attempted: readonly object[]) {
  return current.length === attempted.length && current.every((entry, index) => {
    const other = attempted[index];
    return Object.keys(entry).length === Object.keys(other).length &&
      Object.entries(entry).every(([key, value]) => Reflect.get(other, key) === value);
  });
}

function matches(current: Draft, attempted: Draft) {
  return current.text === attempted.text && sameEntries(current.mentions, attempted.mentions);
}

// The SDK exposes a message, not a block code or pending upload count.
// Only wait for bb's known empty thread and new-thread messages.
function emptyBlock(composer: Composer) {
  return composer.submittingBlockedReason === "Type a message first." ||
    composer.submittingBlockedReason === "Enter a prompt or attach a file.";
}

function blocked(composer: Composer) {
  return new Error(`${composer.submittingBlockedReason ?? "The composer is not ready."} Please retry when ready.`);
}

const sending = new Set<string>();

export async function sendDelegate(
  composer: Composer,
  request: Omit<DelegateRequest, "draft">,
  settingsCurrent = () => true,
  signal?: AbortSignal,
  eligibility?: { signal: AbortSignal; refresh?: () => Promise<void> },
) {
  signal?.throwIfAborted();
  if (composer.isRunning) throw new Error("Wait for the current turn to finish.");
  if (composer.isSubmitting || sending.has(composer.key)) {
    throw new Error("A message is already being sent.");
  }
  const waitForRender = composer.isEmpty && composer.isSubmittingBlocked && emptyBlock(composer);
  if (composer.isSubmittingBlocked && !waitForRender) throw blocked(composer);
  const { scope } = composer;
  const threadId = scope.kind === "thread" ? scope.threadId : undefined;
  const projectId = scope.kind === "new-thread" ? scope.projectId : undefined;
  const workspace = request.source === "file" || request.source === "task" ? fileScope(composer) : null;
  const draft = composer.draft;
  const problem = checkDelegateRequest({ ...request, draft: draft.text });
  if (problem) throw new Error(problem);
  const command = "/delegate";
  const { text, draftOffset } = buildDelegateMessage(command, { ...request, draft: draft.text });
  const replacement: Draft = {
    text,
    mentions: [
      {
        kind: "command", from: 0, to: command.length, label: "delegate",
        trigger: "/", name: "delegate", source: "skill", origin: "user", argumentHint: null,
      },
      ...(draftOffset === null ? [] : draft.mentions.map((mention) => ({
        ...mention, from: mention.from + draftOffset, to: mention.to + draftOffset,
      }))),
    ],
  };
  function checkThread() {
    if (eligibility?.signal.aborted || composer.scope.kind !== scope.kind ||
      (composer.scope.kind === "thread" && composer.scope.threadId !== threadId)) {
      throw new Error("The thread changed before sending. Check that Delegate is still available.");
    }
  }
  sending.add(composer.key);
  try {
    if (eligibility?.refresh) {
      // Leave the original draft in the editor during the network request.
      await eligibility.refresh();
      signal?.throwIfAborted();
      checkThread();
      const current = composer.draft;
      if (!matches(current, draft) || !sameEntries(current.attachments, draft.attachments)) {
        throw new Error("The draft changed before sending.");
      }
    }
    composer.replace(replacement);
    const attempted = composer.draft;
    if (attempted.text !== text) throw new Error("Could not prepare the delegated task.");
    try {
      // The editor commits synchronously, but an empty composer's send button
      // stays blocked until bb renders. Never hand a blocked draft to submit:
      // it can wait for uploads without letting us recheck the project or draft.
      for (let i = 0; ; i++) {
        signal?.throwIfAborted();
        checkThread();
        if (composer.scope.kind === "new-thread" && composer.scope.projectId !== projectId) {
          throw new Error("The selected project changed before sending.");
        }
        if (workspace !== null && workspace !== fileScope(composer)) {
          throw new Error("The selected workspace changed before sending.");
        }
        const current = composer.draft;
        if (!matches(current, attempted) || !sameEntries(current.attachments, draft.attachments)) {
          throw new Error("The draft changed before sending.");
        }
        if (composer.isRunning) throw new Error("Wait for the current turn to finish.");
        if (composer.isSubmitting) throw new Error("A message is already being sent.");
        if (!composer.isSubmittingBlocked) break;
        if (!waitForRender || !emptyBlock(composer) || i >= 30) throw blocked(composer);
        await new Promise((resolve) => setTimeout(resolve, 16));
      }
      if (!settingsCurrent()) throw new Error("Settings changed or failed to refresh. Check them before sending again.");
      signal?.throwIfAborted();
      await composer.submit({ experimental_mode: "queue-if-active" });
    } catch (cause) {
      composer.replace((current) => matches(current, attempted)
        ? { text: draft.text, mentions: draft.mentions }
        : current);
      throw cause;
    }
  } finally {
    sending.delete(composer.key);
  }
}
