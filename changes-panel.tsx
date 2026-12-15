import { useEffect, useState } from "react";
import {
  experimental_Diff as Diff,
  experimental_useAppPanel,
  useRpc,
  useSdk,
  type ExperimentalThreadActionTabProps,
  type PluginMessageDirectiveProps,
} from "@get-bb/plugin-sdk/app";
import { reviewSchema, type Changes } from "./changes.ts";
import type { rpcContract } from "./server.ts";

export const changesTab = { id: "delegate-changes", context: { kind: "thread" }, availability: "action" } as const;

export function ViewChanges({ attributes, message }: PluginMessageDirectiveProps) {
  const sdk = useSdk();
  const panel = experimental_useAppPanel();
  const [failed, setFailed] = useState(false);
  const review = reviewSchema.safeParse(attributes);
  if (!review.success) return <span>Invalid Delegate comparison.</span>;
  const params = review.data;
  const open = async () => {
    const child = await sdk.threads.get({ threadId: params.child }).catch(() => null);
    const name = child && child.parentThreadId === message.threadId && child.projectId === message.projectId
      ? child.title?.trim().replace(/^Implement:\s*/i, "") : null;
    const title = name ? `Changes: ${name}` : "Delegate changes";
    setFailed(!panel.openTab({ tab: changesTab, params, title }));
  };
  return <>
    <button type="button" className="rounded-md border px-3 py-1 text-sm hover:bg-muted" onClick={open}>
      View changes
    </button>
    {failed && <span> Could not open this panel. Use the child thread link instead.</span>}
  </>;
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
