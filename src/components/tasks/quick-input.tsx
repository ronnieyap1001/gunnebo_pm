"use client";

/**
 * The box a task's name is typed in, Todoist style: dates, times, #project/section, @category, p1–p4, "follow up"
 * and "info" are recognised while typing, highlighted in the text and listed as chips. A click on a chip turns it back
 * into plain text. Typing # or @ lists what can follow (arrows, Enter or Tab pick). What is recognised, and how: src/domain/quickAdd.ts.
 */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, CalendarRange, Flag, FolderClosed, Layers, Plus, Shapes, Tag, X } from "lucide-react";
import { timeIn } from "@/domain/dates";
import { TASK_LIMITS } from "@/domain/gantt";
import { parseQuickTask, type QuickKind, type QuickMatch } from "@/domain/quickAdd";
import type { Ymd } from "@/domain/types";
import type { GanttProjectDTO } from "@/server/queries";
import { cn } from "@/lib/utils";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { applyPick, quickPicks, type QuickPick } from "./quick-picks";

/** What names are matched with. */
export interface QuickSource {
  today: Ymd;
  timeZone: string;
  projects: readonly GanttProjectDTO[];
  /** Categories in use, and sections in use per project id. */
  categories: readonly string[];
  sections: Readonly<Record<string, readonly string[]>>;
}

export type QuickTaskState = ReturnType<typeof useQuickTask>;

/**
 * The text being typed and the task read from it. `original`: the name being edited, whose words stay as they are.
 * `dates: false`: dates are not read (a task with subtasks).
 */
export function useQuickTask(src: QuickSource, opts: { original?: string; dates?: boolean } = {}) {
  const { original = "", dates = true } = opts;
  const [text, setText] = useState(original);
  const [ignore, setIgnore] = useState<ReadonlySet<string>>(new Set());
  const { today, timeZone, projects, categories, sections } = src;
  const task = useMemo(
    () => parseQuickTask(text, { today, now: timeIn(timeZone, new Date()), projects, categories, sections }, { ignore, original, dates }),
    [text, ignore, original, dates, today, timeZone, projects, categories, sections],
  );
  return {
    text,
    setText,
    task,
    src,
    /** Back to plain text. */
    dismiss: (m: QuickMatch) => setIgnore((s) => new Set([...s, ...m.atoms])),
    /** A pick from the list is meant, also when the same text was turned into plain text before. */
    allow: (atom: string) => setIgnore((s) => new Set([...s].filter((x) => x !== atom.toLowerCase()))),
    reset: (to = "") => {
      setText(to);
      setIgnore(new Set());
    },
  };
}

const ICON: Readonly<Record<QuickKind, typeof Tag>> = {
  due: CalendarDays,
  start: CalendarDays,
  range: CalendarRange,
  project: FolderClosed,
  category: Tag,
  priority: Flag,
  type: Shapes,
};

const FIELD: Readonly<Record<QuickKind, string>> = {
  due: "Due",
  start: "Start",
  range: "Start and due",
  project: "Bucket",
  category: "Category",
  priority: "Priority",
  type: "Task type",
};

/** What was recognised. The text of a chip that is clicked becomes plain text again. */
function Chips({ q, className }: { q: QuickTaskState; className?: string }) {
  const { matches, item } = q.task;
  if (!matches.length) return null;
  return (
    <div className={cn("flex flex-wrap items-center gap-1", className)} role="group" aria-label="Recognised in the name">
      {matches.map((m) => {
        const Icon = ICON[m.kind];
        const raw = q.text.slice(m.from, m.to).trim();
        return (
          <button
            key={`${m.kind}:${m.from}`}
            type="button"
            // The text box keeps the focus.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => q.dismiss(m)}
            title={`${FIELD[m.kind]}. Click to keep “${raw}” as plain text`}
            aria-label={`${FIELD[m.kind]}: ${m.says}. Keep "${raw}" as plain text`}
            className="group/chip inline-flex max-w-full items-center gap-1 rounded-full border bg-background py-0.5 pr-1 pl-2 text-xs hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <Icon className="size-3 shrink-0 text-primary" aria-hidden />
            <span className="truncate">{m.says}</span>
            <X className="size-3 shrink-0 text-muted-foreground group-hover/chip:text-foreground" aria-hidden />
          </button>
        );
      })}
      {item ? null : <span className="px-1 text-xs text-muted-foreground">Type the task&apos;s name too.</span>}
    </div>
  );
}

/** The text behind the box with the recognised parts marked: same font, same place, invisible letters. */
function Marks({ q, scroll, className }: { q: QuickTaskState; scroll: number; className?: string }) {
  const parts: React.ReactNode[] = [];
  let at = 0;
  for (const m of q.task.matches) {
    parts.push(q.text.slice(at, m.from));
    parts.push(
      <mark key={m.from} className="rounded-[3px] bg-primary/15 text-transparent ring-1 ring-primary/25 dark:bg-primary/30">
        {q.text.slice(m.from, m.to)}
      </mark>,
    );
    at = m.to;
  }
  return (
    <div aria-hidden className={cn("pointer-events-none absolute inset-0 flex items-center overflow-hidden whitespace-pre text-transparent select-none", className)}>
      <span className="min-w-0 flex-1 overflow-hidden">
        <span className="inline-block" style={{ transform: `translateX(${-scroll}px)` }}>
          {parts}
        </span>
      </span>
    </div>
  );
}

export function QuickInput({
  q,
  label,
  placeholder,
  onEnter,
  onEscape,
  onTab,
  onBlur,
  onFocus,
  autoFocus,
  selectAll,
  inline,
  className,
  textClassName = "px-2 text-[13px]",
  boxClassName,
  inputRef,
}: {
  q: QuickTaskState;
  label: string;
  placeholder?: string;
  onEnter: () => void;
  onEscape?: () => void;
  /** Tab, when it isn't picking from the list (default: moves on as usual). */
  onTab?: () => void;
  onBlur?: () => void;
  onFocus?: () => void;
  autoFocus?: boolean;
  /** Focused with the whole text selected (an edited cell). */
  selectAll?: boolean;
  /** Chips under the box instead of floating below it. */
  inline?: boolean;
  className?: string;
  /** Padding and font, the same for the text and its highlights. */
  textClassName?: string;
  boxClassName?: string;
  inputRef?: React.RefObject<HTMLInputElement | null>;
}) {
  const own = useRef<HTMLInputElement>(null);
  const ref = inputRef ?? own;
  const listId = useId();
  const [caret, setCaret] = useState(0);
  const [focused, setFocused] = useState(false);
  const [scroll, setScroll] = useState(0);
  /** The list was closed with Esc for this # or @. */
  const [closed, setClosed] = useState<number | null>(null);
  const [hi, setHi] = useState<number | null>(null);
  const moveTo = useRef<number | null>(null);

  const list = useMemo(() => (focused ? quickPicks(q.text, caret, q.src) : null), [focused, q.text, q.src, caret]);
  const menu = list && closed !== list.from ? list : null;
  const at = menu ? Math.min(hi ?? menu.first, menu.picks.length - 1) : -1;

  useEffect(() => {
    const el = ref.current;
    if (!el || !(autoFocus || selectAll)) return;
    el.focus();
    el.setSelectionRange(selectAll ? 0 : el.value.length, el.value.length);
    // Once, when it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (moveTo.current !== null) {
      el.setSelectionRange(moveTo.current, moveTo.current);
      setCaret(moveTo.current);
      moveTo.current = null;
    }
    setScroll(el.scrollLeft);
  }, [q.text, ref]);

  function pick(p: QuickPick) {
    if (!menu) return;
    const next = applyPick(q.text, caret, menu, p);
    if (next.text.length > TASK_LIMITS.item) return;
    moveTo.current = next.caret;
    q.allow(`${menu.sign}${p.insert}`);
    q.setText(next.text);
    setHi(null);
    ref.current?.focus();
  }

  const floating = focused && (menu !== null || (!inline && q.task.matches.length > 0));
  return (
    <div className={className}>
      <Popover open={floating}>
        <PopoverAnchor asChild>
          <div className={cn("relative", boxClassName)}>
            <Marks q={q} scroll={scroll} className={textClassName} />
            <input
              ref={ref}
              value={q.text}
              maxLength={TASK_LIMITS.item}
              placeholder={placeholder}
              aria-label={label}
              role="combobox"
              aria-autocomplete="list"
              aria-expanded={menu !== null}
              aria-controls={listId}
              aria-activedescendant={at >= 0 ? `${listId}-${at}` : undefined}
              autoComplete="off"
              onChange={(e) => {
                q.setText(e.target.value);
                setCaret(e.target.selectionStart ?? e.target.value.length);
                setHi(null);
                if (!/[#@]/.test(e.target.value)) setClosed(null);
              }}
              onSelect={(e) => {
                setCaret(e.currentTarget.selectionStart ?? 0);
                setScroll(e.currentTarget.scrollLeft);
              }}
              onScroll={(e) => setScroll(e.currentTarget.scrollLeft)}
              onFocus={() => {
                setFocused(true);
                onFocus?.();
              }}
              onBlur={() => {
                setFocused(false);
                onBlur?.();
              }}
              onKeyDown={(e) => {
                // Enter and the arrows belong to the input method while Chinese is being typed.
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                if (menu && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
                  e.preventDefault();
                  const n = menu.picks.length;
                  setHi(e.key === "ArrowDown" ? (at + 1) % n : at <= 0 ? n - 1 : at - 1);
                } else if (menu && at >= 0 && (e.key === "Enter" || (e.key === "Tab" && !e.shiftKey))) {
                  e.preventDefault();
                  pick(menu.picks[at]);
                } else if (e.key === "Enter") {
                  e.preventDefault();
                  onEnter();
                } else if (e.key === "Tab" && onTab) {
                  e.preventDefault();
                  onTab();
                } else if (e.key === "Escape") {
                  if (menu) {
                    e.preventDefault();
                    e.stopPropagation();
                    setClosed(menu.from);
                  } else if (onEscape) {
                    e.preventDefault();
                    onEscape();
                  }
                }
              }}
              className={cn("relative h-full w-full min-w-0 border-0 bg-transparent outline-none placeholder:text-muted-foreground", textClassName)}
            />
          </div>
        </PopoverAnchor>
        <PopoverContent
          role="group"
          aria-label={menu ? "Suggestions" : "Recognised"}
          align="start"
          className={cn("max-w-[calc(100vw-2rem)] gap-0", menu ? "w-80 p-1" : "w-auto p-1.5")}
          // The text box keeps the focus, and decides when this is open.
          onOpenAutoFocus={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => e.preventDefault()}
          onMouseDown={(e) => e.preventDefault()}
        >
          {menu ? (
            <ul id={listId} role="listbox" aria-label={menu.picks[0].group === "Bucket" ? "Buckets (projects)" : menu.picks[0].group === "Section" ? "Sections" : "Categories"} className="max-h-72 overflow-y-auto text-[13px]">
              {menu.picks.map((p, i) => (
                <PickRow key={`${p.group}:${p.insert}:${p.isNew ?? ""}`} id={`${listId}-${i}`} pick={p} heading={menu.picks[i - 1]?.group !== p.group} on={i === at} onHover={() => setHi(i)} onPick={() => pick(p)} />
              ))}
            </ul>
          ) : null}
          {inline ? null : <Chips q={q} className={menu ? "mt-1 border-t px-1 pt-1.5 pb-0.5" : undefined} />}
        </PopoverContent>
      </Popover>
      {inline ? <Chips q={q} className="mt-1.5" /> : null}
    </div>
  );
}

const GROUP_ICON = { Bucket: FolderClosed, Section: Layers, Category: Tag } as const;

function PickRow({ id, pick: p, heading, on, onHover, onPick }: { id: string; pick: QuickPick; heading: boolean; on: boolean; onHover: () => void; onPick: () => void }) {
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (on) ref.current?.scrollIntoView({ block: "nearest" });
  }, [on]);
  const Icon = p.isNew ? Plus : GROUP_ICON[p.group];
  return (
    <>
      {heading ? (
        <li role="presentation" className="px-2 pt-1.5 pb-0.5 text-[11px] font-medium text-muted-foreground">
          {p.group}
        </li>
      ) : null}
      <li
        ref={ref}
        id={id}
        role="option"
        aria-selected={on}
        onPointerMove={onHover}
        onClick={onPick}
        className={cn("flex cursor-pointer items-center gap-2 rounded-md px-2 py-1", on && "bg-accent text-accent-foreground")}
      >
        <Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <span className="shrink-0 truncate">{p.isNew ? `New ${p.group.toLowerCase()} “${p.label ?? p.insert}”` : (p.label ?? p.insert)}</span>
        {p.hint ? <span className="min-w-0 truncate text-muted-foreground">{p.hint}</span> : null}
      </li>
    </>
  );
}
