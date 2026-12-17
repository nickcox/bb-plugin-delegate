import { useCallback, useEffect, useState } from "react";
import {
  experimental_Diff as Diff,
  experimental_useAppPanel,
  useBbNavigate,
  useRpc,
  useSdk,
  type ExperimentalThreadActionTabProps,
  type PluginMessageDirectiveProps,
} from "@get-bb/plugin-sdk/app";
import { reviewSchema, type Changes } from "./changes.ts";
import type { rpcContract } from "./server.ts";

export const changesTab = { id: "delegate-changes", context: { kind: "thread" }, availability: "action" } as const;

export function ViewChanges({ attributes, message }: PluginMessageDirectiveProps) {
  const review = reviewSchema.safeParse(attributes);
  if (!review.success) return <span>Invalid Delegate comparison.</span>;
  return <ReviewRow key={`${message.threadId}:${review.data.child}`} supervisor={message.threadId} params={review.data} />;
}

function ReviewRow({ supervisor, params }: { supervisor: string; params: ReturnType<typeof reviewSchema.parse> }) {
  const sdk = useSdk();
  const navigate = useBbNavigate();
  const panel = experimental_useAppPanel();
  const [failed, setFailed] = useState(false);
  const [label, setLabel] = useState<string | null>(null);
  const childId = params.child;
  const readChild = useCallback(async () => {
    const child = await sdk.threads.get({ threadId: childId }).catch(() => null);
    if (child?.id !== childId || child.parentThreadId !== supervisor) return null;
    return child.title?.trim().replace(/^(?:Implement|Document):\s*/i, "") || "";
  }, [sdk, childId, supervisor]);
  useEffect(() => {
    let current = true;
    readChild().then(name => { if (current) setLabel(name); });
    return () => { current = false; };
  }, [readChild]);

  const open = async () => {
    const name = await readChild();
    setLabel(name);
    const title = name ? `Changes: ${name}` : "Delegate changes";
    setFailed(!panel.openTab({ tab: changesTab, params, title }));
  };
  const control = "cursor-pointer rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current";
  return <div className="text-sm text-foreground" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px 12px", paddingBlock: 12 }}>
    {label === null ? <span style={{ overflowWrap: "anywhere" }}>{childId}</span> :
      <button type="button" className={`${control} text-left underline underline-offset-2`}
        style={{ minWidth: 0, overflowWrap: "anywhere", whiteSpace: "normal" }}
        onClick={() => navigate.toThread(childId)}>{label || childId}</button>}
    <span className="font-mono text-muted-foreground" style={{ fontSize: "0.85em" }} title={params.head}>{params.head.slice(0, 10)}</span>
    <button type="button" className={`${control} inline-flex items-center gap-1.5 border px-2 py-0.5 font-normal`}
      style={{ fontSize: "0.85em", backgroundColor: "color-mix(in srgb, #528aff 19%, transparent)", borderColor: "color-mix(in srgb, #528aff 45%, transparent)" }} onClick={open}>
      <svg aria-hidden="true" width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6">
        <path d="M4 5h8M8 1v8M4 14h8" strokeLinecap="round" />
      </svg>
      View changes
    </button>
    {failed && <span role="alert">Could not open this panel. Check the child thread instead.</span>}
  </div>;
}

export function ChangesPanel({ params, threadId }: ExperimentalThreadActionTabProps) {
  if (params === null) return <p>Choose View changes in a Delegate implementation report.</p>;
  const review = reviewSchema.safeParse(params);
  if (!review.success) return <p>Invalid Delegate comparison.</p>;
  const { child, base, head } = review.data;
  return <Comparison key={`${threadId}:${child}:${base}:${head}`} supervisor={threadId} {...review.data} />;
}

function Comparison({ supervisor, child, base, head }: {
  supervisor: string; child: string; base: string; head: string;
}) {
  const rpc = useRpc<typeof rpcContract>();
  const [result, setResult] = useState<Changes | null>(null);
  useEffect(() => {
    let current = true;
    rpc.call("changes", { supervisor, child, base, head }).then(
      value => { if (current) setResult(value); },
      () => { if (current) setResult({ error: "Could not load changes. Close the tab, then choose View changes again." }); },
    );
    return () => { current = false; };
  }, [rpc, supervisor, child, base, head]);

  return <div className="h-full overflow-auto p-3 text-sm">
    <p className="mb-3 break-all">{child} · {base.slice(0, 10)}…{head.slice(0, 10)} (committed)</p>
    {!result ? "Loading changes…" : "error" in result ? result.error :
      !result.files.length ? "No committed changes." : result.files.map(({ path, patch }) =>
        <section key={path} className="mb-4">
          <h3 className="break-all font-medium">{path}</h3>
          {patch ? <Diff path={path} patch={patch} /> :
            <p>No text preview: binary, metadata-only or over the file size limit. Check the child worktree.</p>}
        </section>)}
  </div>;
}
