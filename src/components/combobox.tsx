"use client";

/**
 * Searchable dropdown (combobox).
 *
 * Clicking the trigger opens the list *and focuses the filter field*, so a
 * click is immediately followed by typing — no separate search section. The
 * list is rendered in a portal with fixed positioning so it is never clipped by
 * the scrolling sidebar, and it stays keyboard navigable (↑ ↓ Enter Esc).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CheckIcon, ChevronIcon } from "@/components/icons";
import { useApp } from "@/components/providers";
import { cn } from "@/lib/utils";

export interface ComboOption {
  value: string;
  /** Shown in the list; defaults to `value`. */
  label?: string;
  /** Monospace sub-label (model family, engine author…). */
  hint?: string;
  /** Right aligned status, e.g. "installed" or "81 MB". */
  right?: string;
  rightTone?: "good" | "muted" | "warn";
  /** Optional section header. */
  group?: string;
  disabled?: boolean;
}

interface ComboboxProps {
  value: string;
  options: ComboOption[];
  onChange: (value: string) => void;
  /** Accept a value that is not in the list (model ids, for instance). */
  allowCustom?: boolean;
  placeholder?: string;
  /** Called when the menu opens — used to refresh the model list lazily. */
  onOpen?: () => void;
  ariaLabel?: string;
  className?: string;
  /** Rendered at the bottom of the menu (hints, actions). */
  footer?: React.ReactNode;
  emptyHint?: string;
  /** Cap on rendered rows, keeps 500-model endpoints snappy. */
  limit?: number;
}

/** Case-insensitive subsequence match, so "gpt5m" finds "openai/gpt-5-mini". */
function matches(text: string, query: string): number {
  if (!query) return 1;
  const haystack = text.toLowerCase();
  const needle = query.toLowerCase();
  const index = haystack.indexOf(needle);
  if (index === 0) return 100;
  if (index > 0) return 60 - Math.min(index, 40);
  let cursor = 0;
  for (const char of needle) {
    cursor = haystack.indexOf(char, cursor);
    if (cursor === -1) return 0;
    cursor += 1;
  }
  return 20;
}

export function Combobox({
  value,
  options,
  onChange,
  allowCustom = false,
  placeholder,
  onOpen,
  ariaLabel,
  className,
  footer,
  emptyHint,
  limit = 200,
}: ComboboxProps) {
  const { t } = useApp();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [panelStyle, setPanelStyle] = useState<React.CSSProperties | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const selected = options.find((option) => option.value === value);

  const filtered = useMemo<ComboOption[]>(() => {
    const scored = options
      .map((option, index) => {
        const label = option.label ?? option.value;
        const score = Math.max(matches(option.value, query), matches(label, query), matches(option.hint ?? "", query));
        return { option, index, score };
      })
      .filter((row) => row.score > 0)
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .slice(0, limit)
      .map((row) => row.option);

    const typed = query.trim();
    if (allowCustom && typed && !scored.some((option) => option.value === typed)) {
      return [{ value: typed, label: typed, hint: t("players.custom") }, ...scored];
    }
    return scored;
  }, [options, query, allowCustom, limit, t]);

  /**
   * Anchor the panel to the trigger and keep it inside the viewport: it flips
   * above the field when there is not enough room below, and its height is
   * capped to the space that is actually available.
   */
  const measure = useCallback(() => {
    const node = triggerRef.current;
    if (!node) return;
    const box = node.getBoundingClientRect();
    const margin = 8;
    const spaceBelow = window.innerHeight - box.bottom - margin;
    const spaceAbove = box.top - margin;
    const preferred = 360;
    const openUp = spaceBelow < Math.min(preferred, 240) && spaceAbove > spaceBelow;
    const maxHeight = Math.max(160, Math.min(preferred, openUp ? spaceAbove : spaceBelow));

    setPanelStyle({
      position: "fixed",
      left: box.left,
      width: Math.max(box.width, 260),
      maxHeight,
      zIndex: 60,
      ...(openUp ? { bottom: window.innerHeight - box.top + 6 } : { top: box.bottom + 6 }),
    });
  }, []);

  const openMenu = useCallback(() => {
    measure();
    setOpen(true);
    setQuery("");
    setActive(0);
    onOpen?.();
  }, [measure, onOpen]);

  const close = useCallback(() => {
    setOpen(false);
    setQuery("");
    triggerRef.current?.focus({ preventScroll: true });
  }, []);

  const choose = useCallback(
    (next: string) => {
      onChange(next);
      close();
    },
    [onChange, close],
  );

  // Keep the menu anchored while the page scrolls or resizes.
  useEffect(() => {
    if (!open) return;
    const onScroll = () => measure();
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onScroll);
    };
  }, [open, measure]);

  // Focus the filter field as soon as the menu exists: click → type, no extra step.
  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 0);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target) || panelRef.current?.contains(target)) return;
      setOpen(false);
      setQuery("");
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        close();
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKey, true);
    };
  }, [open, close]);

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((index) => Math.min(index + 1, filtered.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((index) => Math.max(index - 1, 0));
    } else if (event.key === "Enter") {
      event.preventDefault();
      const pick = filtered[active] ?? filtered[0];
      if (pick) choose(pick.value);
      else if (allowCustom && query.trim()) choose(query.trim());
    } else if (event.key === "Tab") {
      setOpen(false);
    }
  };

  return (
    <div className={cn("relative", className)}>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => (open ? close() : openMenu())}
        className={cn(
          "flex w-full items-center justify-between gap-2 rounded-xl border border-line bg-surface-2 px-3 py-2 text-left transition-colors",
          "hover:border-line-strong focus:outline-none focus-visible:border-accent/50 focus-visible:ring-2 focus-visible:ring-accent/20",
          open && "border-accent/50 bg-surface ring-2 ring-accent/20",
        )}
      >
        <span className="min-w-0 flex-1 truncate">
          {selected || value ? (
            <span className="block truncate font-mono text-[12px] text-ink">
              {selected?.label ?? value}
              {selected?.hint ? <span className="ml-1.5 font-sans text-[10.5px] text-muted">{selected.hint}</span> : null}
            </span>
          ) : (
            <span className="block truncate text-[12px] text-muted/70">{placeholder ?? "…"}</span>
          )}
        </span>
        <ChevronIcon className={cn("h-3.5 w-3.5 shrink-0 text-muted transition-transform", open && "rotate-180")} />
      </button>

      {open && panelStyle
        ? createPortal(
            <div
              ref={panelRef}
              style={panelStyle}
              className="rise flex flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-[var(--shadow-pop)]"
            >
              <div className="shrink-0 border-b border-line p-1.5">
                <input
                  ref={inputRef}
                  value={query}
                  onChange={(event) => {
                    setQuery(event.target.value);
                    setActive(0);
                  }}
                  onKeyDown={onKeyDown}
                  placeholder={t("players.search")}
                  spellCheck={false}
                  autoComplete="off"
                  aria-label={t("players.search")}
                  className="w-full rounded-lg bg-surface-2 px-2.5 py-1.5 text-[12.5px] text-ink placeholder:text-muted/70 focus:outline-none focus:ring-2 focus:ring-accent/30"
                />
              </div>
              <ul role="listbox" className="min-h-0 flex-1 overflow-y-auto p-1">
                {filtered.length === 0 ? (
                  <li className="px-2.5 py-3 text-[12px] text-muted">{emptyHint ?? t("players.noResults")}</li>
                ) : (
                  filtered.map((option, index) => (
                    <li key={`${option.value}-${index}`}>
                      {option.group && (index === 0 || filtered[index - 1].group !== option.group) ? (
                        <p className="px-2 pb-1 pt-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted">
                          {option.group}
                        </p>
                      ) : null}
                      <button
                        type="button"
                        role="option"
                        aria-selected={option.value === value}
                        disabled={option.disabled}
                        onMouseEnter={() => setActive(index)}
                        onClick={() => choose(option.value)}
                        className={cn(
                          "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left transition-colors",
                          index === active ? "bg-accent-soft" : "hover:bg-surface-2",
                          option.disabled && "cursor-not-allowed opacity-40",
                        )}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-mono text-[12px] text-ink">{option.label ?? option.value}</span>
                          {option.hint ? (
                            <span className="block truncate text-[10.5px] text-muted">{option.hint}</span>
                          ) : null}
                        </span>
                        {option.right ? (
                          <span
                            className={cn(
                              "shrink-0 font-mono text-[10px]",
                              option.rightTone === "good"
                                ? "text-good"
                                : option.rightTone === "warn"
                                  ? "text-warn"
                                  : "text-muted",
                            )}
                          >
                            {option.right}
                          </span>
                        ) : null}
                        {option.value === value ? <CheckIcon className="h-3.5 w-3.5 shrink-0 text-accent" /> : null}
                      </button>
                    </li>
                  ))
                )}
              </ul>
              {footer ? <div className="border-t border-line p-2">{footer}</div> : null}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
