"use client";

/**
 * In-cell editors of the task sheet, spreadsheet style: Enter saves and moves down, Tab saves and moves right,
 * Esc cancels, clicking elsewhere saves. Long texts open a larger box (Shift+Enter for a new line); dates take typed
 * input ("12/11", "today", "+2w") or a click in the calendar; Status is a short list.
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { TASK_STATUS_LABELS, TASK_STATUS_TONE } from "@/domain/gantt";
import { formatYmd, fromYmdLocal, isValidYmd, parseDateInput, toYmdLocal } from "@/domain/dates";
import { TASK_STATUSES, type TaskStatus, type Ymd } from "@/domain/types";
import { cn } from "@/lib/utils";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import type { ColDef } from "./columns";

export type Move = "down" | "up" | "right" | "left" | null;

export interface CellEditorProps {
  col: ColDef;
  value: unknown;
  /** The key typed to start editing (replaces short values; appended to long texts). */
  seed?: string;
  today: Ymd;
  suggestions?: readonly string[];
  /** `byKey`: Enter / Tab / a pick (the sheet takes the focus back); otherwise the editor lost the focus. */
  onCommit: (value: unknown, move: Move, byKey: boolean) => void;
  onCancel: (byKey: boolean) => void;
}

const inputClass =
  "h-full w-full min-w-0 rounded-none border-0 bg-background px-2 text-[13px] outline-none ring-2 ring-primary ring-inset placeholder:text-muted-foreground";

function moveOf(e: React.KeyboardEvent): Move {
  if (e.key === "Tab") return e.shiftKey ? "left" : "right";
  if (e.key === "Enter") return e.shiftKey ? "up" : "down";
  return null;
}

/** Keeps a commit from running twice (Enter, then the blur of the removed input). */
function useOnce() {
  const done = useRef(false);
  return (fn: () => void) => {
    if (done.current) return;
    done.current = true;
    fn();
  };
}

export function CellEditor(props: CellEditorProps) {
  const { col } = props;
  return (
    // Keys typed in an editor (or its portalled calendar / list) never reach the sheet's navigation.
    <div className="absolute inset-0 z-20" onKeyDown={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}>
      {col.editor === "longText" ? (
        <LongTextEditor {...props} />
      ) : col.editor === "date" ? (
        <DateCellEditor {...props} />
      ) : col.editor === "status" ? (
        <StatusEditor {...props} />
      ) : col.editor === "choice" ? (
        <ChoiceEditor {...props} />
      ) : col.editor === "suggest" ? (
        <SuggestCellEditor {...props} />
      ) : (
        <TextCellEditor {...props} />
      )}
    </div>
  );
}

function initialText(props: CellEditorProps): string {
  if (props.seed !== undefined) return props.seed;
  const v = props.value;
  if (v === null || v === undefined) return "";
  if (props.col.editor === "date") return isValidYmd(String(v)) ? formatYmd(String(v)) : "";
  return String(v);
}

function TextCellEditor(props: CellEditorProps) {
  const [text, setText] = useState(() => initialText(props));
  const once = useOnce();
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    const end = el.value.length;
    el.setSelectionRange(props.seed !== undefined ? end : 0, end);
    // Focus once on mount; the seed only matters then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const commit = (move: Move, byKey: boolean) =>
    once(() => props.onCommit(props.col.editor === "percent" ? text.trim() || "0" : text, move, byKey));
  return (
    <input
      ref={ref}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => commit(null, false)}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          once(() => props.onCancel(true));
        } else if (e.key === "Enter" || e.key === "Tab") {
          e.preventDefault();
          commit(moveOf(e), true);
        }
      }}
      inputMode={props.col.editor === "percent" ? "decimal" : undefined}
      aria-label={props.col.label}
      className={cn(inputClass, props.col.align === "right" && "text-right")}
    />
  );
}

/** Suggestions for a typed text: those containing it (starting with it first), at most `max`. */
export function filterSuggestions(all: readonly string[], text: string, max = 8): string[] {
  const q = text.trim().toLowerCase();
  if (!q) return all.slice(0, max);
  const starts: string[] = [];
  const contains: string[] = [];
  for (const s of all) {
    const l = s.toLowerCase();
    if (l === q) continue;
    if (l.startsWith(q)) starts.push(s);
    else if (l.includes(q)) contains.push(s);
  }
  return [...starts, ...contains].slice(0, max);
}

/** The suggestion with the same text (other letter case), so "ronnie" is saved as the "Ronnie" already in use. */
export function canonical(all: readonly string[], text: string): string {
  const t = text.trim();
  return all.find((s) => s.toLowerCase() === t.toLowerCase()) ?? t;
}

/**
 * A text box with a list of suggestions under it (names in use, issue types). Arrow keys pick one, Enter takes the
 * picked one or the typed text.
 */
export function SuggestInput({
  value,
  seed,
  suggestions,
  onCommit,
  onCancel,
  label,
  className,
  autoFocus = true,
  placeholder,
  pinLast,
  max,
}: {
  value: string;
  seed?: string;
  suggestions: readonly string[];
  onCommit: (text: string, move: Move, byKey: boolean) => void;
  onCancel?: (byKey: boolean) => void;
  label: string;
  className?: string;
  autoFocus?: boolean;
  placeholder?: string;
  /** Suggestions listed last, below a divider. */
  pinLast?: (s: string) => boolean;
  /** How many suggestions are listed at most (default 8). */
  max?: number;
}) {
  const [text, setText] = useState(seed ?? value);
  const [open, setOpen] = useState(autoFocus);
  const [hi, setHi] = useState(-1);
  const listId = useId();
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  const { list, divider } = useMemo(() => {
    const found = filterSuggestions(suggestions, text, max);
    if (!pinLast) return { list: found, divider: -1 };
    const top = found.filter((s) => !pinLast(s));
    const bottom = found.filter((s) => pinLast(s));
    return { list: [...top, ...bottom], divider: top.length && bottom.length ? top.length : -1 };
  }, [suggestions, text, max, pinLast]);

  useEffect(() => {
    if (!autoFocus) return;
    const el = ref.current;
    if (!el) return;
    el.focus();
    const end = el.value.length;
    el.setSelectionRange(seed !== undefined ? end : 0, end);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => setHi(-1), [text]);
  // A standalone field (the details panel) follows its value when it isn't being edited.
  useEffect(() => {
    if (!autoFocus && document.activeElement !== ref.current) setText(value);
  }, [value, autoFocus]);

  function commit(t: string, move: Move, byKey: boolean) {
    if (autoFocus) {
      if (done.current) return;
      done.current = true;
    }
    setOpen(false);
    onCommit(canonical(suggestions, t), move, byKey);
  }

  return (
    <div className={cn("relative", className)}>
      <input
        ref={ref}
        value={text}
        role="combobox"
        aria-expanded={open && list.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={hi >= 0 ? `${listId}-${hi}` : undefined}
        aria-label={label}
        placeholder={placeholder}
        onChange={(e) => {
          setText(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => {
          if (autoFocus) commit(text, null, false);
          else {
            setOpen(false);
            if (text.trim() !== value.trim()) onCommit(canonical(suggestions, text), null, false);
          }
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && list.length) {
            e.preventDefault();
            setOpen(true);
            setHi((h) => (h + 1) % list.length);
          } else if (e.key === "ArrowUp" && list.length) {
            e.preventDefault();
            setHi((h) => (h <= 0 ? list.length - 1 : h - 1));
          } else if (e.key === "Escape") {
            e.preventDefault();
            if (open && hi >= 0) {
              setHi(-1);
              setOpen(false);
              return;
            }
            if (onCancel) {
              done.current = true;
              onCancel(true);
            } else {
              setText(value);
              ref.current?.blur();
            }
          } else if (e.key === "Enter" || e.key === "Tab") {
            if (e.key === "Enter" || autoFocus) e.preventDefault();
            const picked = open && hi >= 0 ? list[hi] : undefined;
            if (autoFocus) commit(picked ?? text, moveOf(e), true);
            else {
              const t = picked ?? text;
              setText(canonical(suggestions, t));
              setOpen(false);
              if (t.trim() !== value.trim()) onCommit(canonical(suggestions, t), null, true);
            }
          }
        }}
        className={cn(
          autoFocus
            ? inputClass
            : "h-8 w-full rounded-md border border-input bg-transparent px-2.5 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50",
        )}
      />
      {open && list.length > 0 ? (
        <ul
          id={listId}
          role="listbox"
          aria-label={`${label} suggestions`}
          className="absolute top-full left-0 z-30 mt-0.5 max-h-80 min-w-full overflow-y-auto rounded-md border bg-popover py-1 text-[13px] text-popover-foreground shadow-md"
        >
          {list.map((s, i) => [
            i === divider ? <li key="~divider" role="separator" aria-hidden className="my-1 h-px bg-border" /> : null,
            <li
              key={s}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === hi}
              // Pick before the input's blur saves the typed text.
              onPointerDown={(e) => {
                e.preventDefault();
                if (autoFocus) commit(s, null, true);
                else {
                  setText(s);
                  setOpen(false);
                  if (s !== value) onCommit(s, null, true);
                }
              }}
              onPointerEnter={() => setHi(i)}
              className={cn("cursor-pointer truncate px-2 py-1", i === hi && "bg-accent text-accent-foreground")}
            >
              {s}
            </li>,
          ])}
        </ul>
      ) : null}
    </div>
  );
}

function SuggestCellEditor(props: CellEditorProps) {
  return (
    <SuggestInput
      value={String(props.value ?? "")}
      seed={props.seed}
      suggestions={props.suggestions ?? []}
      onCommit={(t, move, byKey) => props.onCommit(t, move, byKey)}
      onCancel={props.onCancel}
      label={props.col.label}
      className="h-full w-full"
      pinLast={props.col.pinLast}
      max={props.col.maxSuggestions}
    />
  );
}

function LongTextEditor(props: CellEditorProps) {
  const [text, setText] = useState(() => {
    const v = String(props.value ?? "");
    return props.seed !== undefined ? v + props.seed : v;
  });
  const once = useOnce();
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  return (
    <div className="absolute top-0 left-0 w-[max(100%,380px)] rounded-md bg-background shadow-lg ring-2 ring-primary">
      <textarea
        ref={ref}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => once(() => props.onCommit(text, null, false))}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            once(() => props.onCancel(true));
          } else if ((e.key === "Enter" && !e.shiftKey && !e.altKey) || e.key === "Tab") {
            e.preventDefault();
            once(() => props.onCommit(text, e.key === "Tab" ? (e.shiftKey ? "left" : "right") : "down", true));
          } else if (e.key === "Enter" && e.altKey) {
            // Alt+Enter adds a line break, as in Excel.
            e.preventDefault();
            const el = e.currentTarget;
            const { selectionStart: a, selectionEnd: b } = el;
            const next = `${text.slice(0, a)}\n${text.slice(b)}`;
            setText(next);
            requestAnimationFrame(() => el.setSelectionRange(a + 1, a + 1));
          }
        }}
        aria-label={props.col.label}
        rows={6}
        className="block w-full resize-y rounded-md bg-transparent px-2 py-1.5 text-[13px] leading-snug outline-none"
      />
      <div className="border-t px-2 py-1 text-[10px] text-muted-foreground">Enter saves · Shift+Enter new line · Esc cancels</div>
    </div>
  );
}

function DateCellEditor(props: CellEditorProps) {
  const current = typeof props.value === "string" && isValidYmd(props.value) ? props.value : null;
  const [text, setText] = useState(() => initialText(props));
  const once = useOnce();
  const ref = useRef<HTMLInputElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const parsed = text.trim() ? parseDateInput(text, props.today) : null;
  const invalid = Boolean(text.trim()) && !parsed;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    const end = el.value.length;
    el.setSelectionRange(props.seed !== undefined ? end : 0, end);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function commitText(move: Move, byKey: boolean): boolean {
    if (invalid) return false;
    once(() => props.onCommit(parsed ?? null, move, byKey));
    return true;
  }

  const shown = parsed ?? current;
  return (
    <Popover open>
      <PopoverAnchor asChild>
        <input
          ref={ref}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={(e) => {
            if (content.current?.contains(e.relatedTarget as Node | null)) return;
            if (!commitText(null, false)) once(() => props.onCancel(false));
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              once(() => props.onCancel(true));
            } else if (e.key === "Enter" || e.key === "Tab") {
              e.preventDefault();
              commitText(moveOf(e), true);
            }
          }}
          placeholder="e.g. 12 Nov, +2w"
          aria-label={props.col.label}
          aria-invalid={invalid || undefined}
          className={cn(inputClass, invalid && "ring-destructive")}
        />
      </PopoverAnchor>
      <PopoverContent
        ref={content}
        align="start"
        className="w-auto p-0"
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
        onEscapeKeyDown={() => once(() => props.onCancel(true))}
        onInteractOutside={(e) => {
          // A click on the input itself keeps the calendar; anywhere else the input's blur saves.
          if (e.target === ref.current) e.preventDefault();
        }}
      >
        <Calendar
          mode="single"
          weekStartsOn={1}
          today={fromYmdLocal(props.today)}
          selected={shown ? fromYmdLocal(shown) : undefined}
          defaultMonth={shown ? fromYmdLocal(shown) : fromYmdLocal(props.today)}
          onSelect={(d) => once(() => props.onCommit(d ? toYmdLocal(d) : null, null, true))}
        />
        <div className="flex items-center gap-2 border-t px-3 py-1.5 text-[11px] text-muted-foreground">
          {invalid ? (
            <span className="text-destructive">Not a date. Try 12 Nov, 12/11/2026 or +2w.</span>
          ) : parsed && formatYmd(parsed) !== text.trim() ? (
            <span>Saves as {formatYmd(parsed)}</span>
          ) : (
            <span>Type a date or pick one · empty clears</span>
          )}
          <button
            type="button"
            className="ml-auto rounded px-1.5 py-0.5 hover:bg-accent hover:text-foreground"
            onClick={() => once(() => props.onCommit(props.today, null, true))}
          >
            Today
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

const STATUS_KEYS: Readonly<Record<string, TaskStatus>> = { o: "OPEN", i: "IN_PROGRESS", h: "ON_HOLD", c: "CLOSED", x: "CANCELLED" };

function StatusEditor(props: CellEditorProps) {
  const current = TASK_STATUSES.indexOf(props.value as TaskStatus);
  const [hi, setHi] = useState(current >= 0 ? current : 0);
  const once = useOnce();
  const ref = useRef<HTMLUListElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <ul
      ref={ref}
      role="listbox"
      tabIndex={-1}
      aria-label="Status"
      aria-activedescendant={`status-opt-${hi}`}
      onBlur={() => once(() => props.onCancel(false))}
      onKeyDown={(e) => {
        const k = e.key.toLowerCase();
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setHi((h) => Math.min(TASK_STATUSES.length - 1, h + 1));
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          setHi((h) => Math.max(0, h - 1));
        } else if (e.key === "Enter" || e.key === "Tab" || e.key === " ") {
          e.preventDefault();
          once(() => props.onCommit(TASK_STATUSES[hi], e.key === " " ? null : moveOf(e), true));
        } else if (e.key === "Escape") {
          e.preventDefault();
          once(() => props.onCancel(true));
        } else if (STATUS_KEYS[k]) {
          e.preventDefault();
          once(() => props.onCommit(STATUS_KEYS[k], null, true));
        }
      }}
      className="absolute top-0 left-0 z-30 w-40 rounded-md border bg-popover py-1 text-[13px] text-popover-foreground shadow-lg outline-none"
    >
      {TASK_STATUSES.map((s, i) => (
        <li
          key={s}
          id={`status-opt-${i}`}
          role="option"
          aria-selected={i === hi}
          onPointerDown={(e) => {
            e.preventDefault();
            once(() => props.onCommit(s, null, true));
          }}
          onPointerEnter={() => setHi(i)}
          className={cn("flex cursor-pointer items-center gap-2 px-2 py-1", i === hi && "bg-accent text-accent-foreground")}
        >
          <span className={cn("size-2 rounded-full", `state-${TASK_STATUS_TONE[s]}`)} style={{ background: "var(--s-solid)" }} aria-hidden />
          {TASK_STATUS_LABELS[s]}
          <span className="ml-auto text-[10px] text-muted-foreground uppercase">{Object.keys(STATUS_KEYS).find((k) => STATUS_KEYS[k] === s)}</span>
        </li>
      ))}
    </ul>
  );
}

/** A short fixed list (Task type): arrows and Enter, a click, or the first letter of a choice. */
function ChoiceEditor(props: CellEditorProps) {
  const choices = props.col.choices ?? [];
  const current = choices.findIndex((c) => c.value === String(props.value ?? ""));
  const [hi, setHi] = useState(current >= 0 ? current : 0);
  const once = useOnce();
  const ref = useRef<HTMLUListElement>(null);
  const id = useId();
  useEffect(() => ref.current?.focus(), []);
  return (
    <ul
      ref={ref}
      role="listbox"
      tabIndex={-1}
      aria-label={props.col.label}
      aria-activedescendant={`${id}-${hi}`}
      onBlur={() => once(() => props.onCancel(false))}
      onKeyDown={(e) => {
        const k = e.key.toLowerCase();
        if (e.key === "ArrowDown") {
          e.preventDefault();
          setHi((h) => Math.min(choices.length - 1, h + 1));
        } else if (e.key === "ArrowUp") {
          e.preventDefault();
          setHi((h) => Math.max(0, h - 1));
        } else if (e.key === "Enter" || e.key === "Tab" || e.key === " ") {
          e.preventDefault();
          if (choices[hi]) once(() => props.onCommit(choices[hi].value, e.key === " " ? null : moveOf(e), true));
        } else if (e.key === "Escape") {
          e.preventDefault();
          once(() => props.onCancel(true));
        } else if (e.key === "Backspace" || e.key === "Delete") {
          e.preventDefault();
          once(() => props.onCommit("", null, true));
        } else if (k.length === 1) {
          const c = choices.find((x) => x.value && x.value.toLowerCase().startsWith(k));
          if (c) {
            e.preventDefault();
            once(() => props.onCommit(c.value, null, true));
          }
        }
      }}
      className="absolute top-0 left-0 z-30 w-40 rounded-md border bg-popover py-1 text-[13px] text-popover-foreground shadow-lg outline-none"
    >
      {choices.map((c, i) => (
        <li
          key={c.value || "~none"}
          id={`${id}-${i}`}
          role="option"
          aria-selected={i === hi}
          onPointerDown={(e) => {
            e.preventDefault();
            once(() => props.onCommit(c.value, null, true));
          }}
          onPointerEnter={() => setHi(i)}
          className={cn("flex cursor-pointer items-center gap-2 px-2 py-1", i === hi && "bg-accent text-accent-foreground", !c.value && "text-muted-foreground")}
        >
          {c.label}
          {c.value ? <span className="ml-auto text-[10px] text-muted-foreground uppercase">{c.value[0]}</span> : null}
        </li>
      ))}
    </ul>
  );
}
