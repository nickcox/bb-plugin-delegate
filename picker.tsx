import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { controlClass } from "./fields.tsx";
import { cn } from "@/lib/utils";

type PickerProps<T> = {
  label: string;
  listLabel: string;
  placeholder: string;
  hint?: string;
  value: string;
  onChange: (value: string) => void;
  onChoose: (item: T) => void;
  onOpen: () => void;
  onDismiss?: () => void;
  items: T[];
  itemKey: (item: T) => string;
  render: (item: T) => ReactNode;
  chooseSingle?: boolean;
  normalise?: (value: string) => string;
  busy: boolean;
  status: string;
  partial?: boolean;
  action?: { label: string; run: () => void };
};

export function Picker<T>({ label, listLabel, placeholder, hint, value, onChange, onChoose,
  onOpen, onDismiss, items, itemKey, render, chooseSingle, normalise, busy, status, partial, action }: PickerProps<T>) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  useEffect(() => {
    list.current?.children[active]?.scrollIntoView({ block: "nearest" });
  }, [active]);

  function show() {
    if (!open) onOpen();
    setOpen(true);
  }
  function dismiss() {
    setOpen(false);
    setActive(-1);
    onDismiss?.();
  }
  function choose(item: T) {
    onChoose(item);
    input.current?.focus();
    dismiss();
  }

  return (
    <div
      className="relative w-64 min-w-0 max-w-full"
      data-picker-open={open || undefined}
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
        aria-label={label}
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-activedescendant={open && items[active] ? `${id}-${active}` : undefined}
        aria-describedby={hint ? `${id}-hint` : undefined}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        className={cn(controlClass, "w-full")}
        placeholder={placeholder}
        value={value}
        onClick={show}
        onFocus={show}
        onChange={event => {
          if (!normalise || normalise(event.target.value) !== normalise(value)) setActive(-1);
          onChange(event.target.value);
          show();
        }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            show();
            if (items.length) setActive(event.key === "ArrowDown"
              ? (active + 1) % items.length : active <= 0 ? items.length - 1 : active - 1);
          } else if (open && event.key === "Enter") {
            event.preventDefault();
            if (items[active]) choose(items[active]);
            else if (chooseSingle && items.length === 1) choose(items[0]);
            else dismiss();
          }
        }}
      />
      {hint && <p id={`${id}-hint`} className="mt-1 text-xs text-muted-foreground">{hint}</p>}
      {open && (
        <div className="absolute inset-x-0 top-full z-20 mt-1 rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md">
          <div ref={list} id={id} role="listbox" aria-label={listLabel} aria-busy={busy}
            className="max-h-[min(14rem,30vh)] overflow-y-auto overscroll-contain"
            onMouseDown={event => event.preventDefault()}>
            {items.map((item, index) => (
              <div key={itemKey(item)} id={`${id}-${index}`} role="option" aria-selected={active === index}
                className="cursor-pointer rounded-sm px-2 py-2 whitespace-pre-wrap [overflow-wrap:anywhere] hover:bg-accent aria-selected:bg-accent aria-selected:text-accent-foreground"
                onClick={() => choose(item)}>
                {render(item)}
              </div>
            ))}
          </div>
          <p role="status" className={cn("px-2 py-1 text-xs text-muted-foreground [overflow-wrap:anywhere]",
            items.length > 0 && !partial && "sr-only")}>{status}</p>
          {action && (
            <button type="button" className="rounded-sm px-2 py-1 text-sm hover:bg-accent"
              onMouseDown={event => event.preventDefault()}
              onClick={() => { input.current?.focus(); setActive(-1); action.run(); }}>
              {action.label}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
