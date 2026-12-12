import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { useSdk } from "@get-bb/plugin-sdk/app";
import { controlClass } from "./fields.tsx";
import { cn } from "@/lib/utils";
import { markdownFiles, normalisePath, SEARCH_LIMIT, type Workspace } from "./markdown-files.ts";

type Results = Awaited<ReturnType<typeof markdownFiles>>;

export function MarkdownPicker({ workspace, value, onChange }: {
  workspace: Workspace;
  value: string;
  onChange: (path: string) => void;
}) {
  const sdk = useSdk();
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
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

  useEffect(() => {
    list.current?.children[active]?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const files = result instanceof Error ? null : result;
  const paths = files?.paths ?? [];
  const status = !result ? "Searching workspace…" : result instanceof Error ? result.message
    : result.truncated ? "Partial results. Type more of the path to narrow the search."
    : paths.length === 0 ? "No matching Markdown files."
    : paths.length === 1 ? "1 Markdown file" : `${paths.length} Markdown files`;
  function reset() {
    setActive(-1);
    setResult(null);
  }
  function dismiss() {
    setOpen(false);
    reset();
  }
  function choose(path: string) {
    onChange(path);
    input.current?.focus();
    dismiss();
  }

  return (
    <div
      className="relative w-64 min-w-0 max-w-full"
      data-markdown-open={open || undefined}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) dismiss(); }}
      onKeyDown={event => {
        if (open && event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          input.current?.focus();
          dismiss();
        }
      }}
    >
      <input
        ref={input}
        role="combobox"
        aria-label="File path"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-activedescendant={paths[active] ? `${id}-${active}` : undefined}
        aria-describedby={workspace.hint ? `${id}-hint` : undefined}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        className={cn(controlClass, "w-full")}
        placeholder="Search files or paste a path"
        value={value}
        onClick={() => setOpen(true)}
        onFocus={() => setOpen(true)}
        onChange={event => {
          if (normalisePath(event.target.value) !== query) reset();
          onChange(event.target.value);
          setOpen(true);
        }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setOpen(true);
            if (paths.length) setActive(event.key === "ArrowDown"
              ? (active + 1) % paths.length : active <= 0 ? paths.length - 1 : active - 1);
          } else if (open && event.key === "Enter") {
            event.preventDefault();
            if (paths[active]) choose(paths[active]);
            else if (paths.length === 1 && !query.includes("/")) choose(paths[0]);
            else dismiss();
          }
        }}
      />
      {workspace.hint && <p id={`${id}-hint`} className="mt-1 text-xs text-muted-foreground">{workspace.hint}</p>}
      {open && (
        <div className="absolute inset-x-0 top-full z-20 mt-1 rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md">
          <div ref={list} id={id} role="listbox" aria-label="Markdown files" aria-busy={!result}
            className="max-h-[min(14rem,30vh)] overflow-y-auto overscroll-contain"
            onMouseDown={event => event.preventDefault()}>
            {paths.map((path, index) => {
              const start = path.lastIndexOf("/") + 1;
              return (
                <div key={path} id={`${id}-${index}`} role="option" aria-selected={active === index}
                  className="cursor-pointer rounded-sm px-2 py-2 whitespace-pre-wrap [overflow-wrap:anywhere] hover:bg-accent aria-selected:bg-accent aria-selected:text-accent-foreground"
                  onClick={() => choose(path)}>
                  <span className="text-muted-foreground">{path.slice(0, start)}</span><span className="font-medium">{path.slice(start)}</span>
                </div>
              );
            })}
          </div>
          <p role="status" className={cn("px-2 py-1 text-xs text-muted-foreground [overflow-wrap:anywhere]",
            paths.length > 0 && !files?.truncated && "sr-only")}>{status}</p>
          {result instanceof Error && query.length <= SEARCH_LIMIT && (
            <button type="button" className="rounded-sm px-2 py-1 text-sm hover:bg-accent"
              onMouseDown={event => event.preventDefault()}
              onClick={() => { input.current?.focus(); reset(); setRetry(n => n + 1); }}>
              Retry
            </button>
          )}
        </div>
      )}
    </div>
  );
}
