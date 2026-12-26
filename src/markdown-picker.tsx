import { useLayoutEffect, useState } from "react";
import { useSdk } from "@get-bb/plugin-sdk/app";
import { Picker } from "./picker.tsx";
import { markdownFiles, normalisePath, SEARCH_LIMIT, type Workspace } from "./markdown-files.ts";

type Results = Awaited<ReturnType<typeof markdownFiles>>;

export function MarkdownPicker({ workspace, value, onChange }: {
  workspace: Workspace;
  value: string;
  onChange: (path: string) => void;
}) {
  const sdk = useSdk();
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<Results | Error | null>(null);
  const [retry, setRetry] = useState(0);
  const query = normalisePath(value);

  useLayoutEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const files = await markdownFiles(sdk, workspace, query, controller.signal);
        if (!controller.signal.aborted) setResult(files);
      } catch (cause) {
        if (!controller.signal.aborted) setResult(cause instanceof Error ? cause : new Error("Search failed."));
      }
    }, query ? 150 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [sdk, workspace, open, query, retry]);

  const files = result instanceof Error ? null : result;
  const paths = files?.paths ?? [];
  const status = !result ? "Searching workspace…" : result instanceof Error ? result.message
    : result.truncated ? "Partial results. Type more of the path to narrow the search."
    : paths.length === 0 ? "No matching Markdown files."
    : paths.length === 1 ? "1 Markdown file" : `${paths.length} Markdown files`;
  return (
    <Picker label="File path" listLabel="Markdown files" placeholder="Search files or paste a path"
      hint={workspace.hint} value={value} onChoose={onChange} normalise={normalisePath} chooseSingle={!query.includes("/")}
      onOpen={() => setOpen(true)} onDismiss={() => { setOpen(false); setResult(null); }}
      onChange={path => {
        if (normalisePath(path) !== query) setResult(null);
        onChange(path);
      }}
      items={paths} itemKey={path => path} render={path => {
        const start = path.lastIndexOf("/") + 1;
        return <><span className="text-muted-foreground">{path.slice(0, start)}</span><span className="font-medium">{path.slice(start)}</span></>;
      }}
      busy={!result} status={status} partial={files?.truncated}
      action={result instanceof Error && query.length <= SEARCH_LIMIT ? {
        label: "Retry", run: () => { setResult(null); setRetry(n => n + 1); },
      } : undefined}
    />
  );
}
