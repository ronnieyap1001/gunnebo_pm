"use client";

/**
 * The two logs on a task's card: Latest progress (write, Record progress or Ctrl+Enter, every entry listed) and the
 * changes of its due date (every postponement numbered). Both are read from the task's History; entries made just now
 * show at once.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ArrowRight, CalendarClock, Loader2 } from "lucide-react";
import { daysBetween, formatYmd } from "@/domain/dates";
import { TASK_LIMITS } from "@/domain/gantt";
import { buildTaskLog, type DueEntry, type ProgressEntry, type TaskLog } from "@/domain/taskLog";
import type { Task } from "@/domain/types";
import type { TaskLogDTO } from "@/server/queries";
import { taskLogAction } from "@/app/(app)/gantt/actions";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { isTempId, type GanttApi } from "@/components/gantt/api";
import { shortInstant, useNow } from "@/components/project/format";
import { actorLabel } from "@/components/project/history-row";
import { useQueueIdleTick } from "@/components/project/use-queue";
import { read } from "@/components/project/write";
import { postponedText } from "./postpone";

export interface TaskLogState {
  log: TaskLog;
  /** Not read yet (entries made just now are in `log` already). */
  loading: boolean;
  error: string | null;
  /** Older entries were not read. */
  more: boolean;
  reload: () => void;
}

const NO_ENTRIES: readonly never[] = [];
const EMPTY = {};

/** The log of the task on screen, read again after every save of its project. */
export function useTaskLog(task: Task, api: GanttApi): TaskLogState {
  const taskId = task.id;
  const tick = useQueueIdleTick(task.projectId);
  const recent = useSyncExternalStore(api.subscribeLog, api.recentLog, () => EMPTY as ReturnType<GanttApi["recentLog"]>);
  const [saved, setSaved] = useState<TaskLogDTO | null>(null);
  const [error, setError] = useState<string | null>(null);
  const req = useRef(0);

  const reload = useCallback(async () => {
    if (isTempId(taskId)) return;
    const n = ++req.current;
    const r = await read(() => taskLogAction(taskId));
    if (n !== req.current) return;
    if (r.ok) {
      setSaved(r.data);
      setError(null);
    } else setError(r.error);
  }, [taskId]);

  useEffect(() => {
    void reload();
    return () => {
      req.current++;
    };
  }, [reload, tick]);

  const mine = recent[taskId] ?? NO_ENTRIES;
  const log = useMemo(() => buildTaskLog(saved?.entries ?? NO_ENTRIES, mine), [saved, mine]);
  return { log, loading: !saved && !error, error: saved ? null : error, more: saved?.more ?? false, reload: () => void reload() };
}

interface Look {
  timeZone: string;
  displayName: string;
}

function EntryMeta({ e, now, timeZone, displayName }: { e: ProgressEntry | DueEntry; now: string | null } & Look) {
  return (
    <>
      <time dateTime={e.at}>{shortInstant(e.at, timeZone, now)}</time>
      {e.actor ? <> · {actorLabel(e.actor, displayName)}</> : null}
      {e.pending ? (
        <span className="ml-1 inline-flex items-center gap-1">
          <Loader2 className="size-3 animate-spin" aria-hidden /> Saving…
        </span>
      ) : null}
    </>
  );
}

function LogStatus({ state }: { state: TaskLogState }) {
  if (state.error) {
    return (
      <p className="flex items-center gap-2 text-xs text-destructive">
        Couldn&apos;t load the log. {state.error}
        <Button size="xs" variant="outline" onClick={state.reload}>
          Try again
        </Button>
      </p>
    );
  }
  if (state.loading) {
    return (
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Loader2 className="size-3 animate-spin" aria-hidden /> Loading the log…
      </p>
    );
  }
  return state.more ? <p className="text-xs text-muted-foreground">Older entries are in the task&apos;s History on the Gantt.</p> : null;
}

function ShowAll({ total, shown, onClick }: { total: number; shown: number; onClick: () => void }) {
  return total > shown ? (
    <Button size="xs" variant="ghost" className="text-muted-foreground" onClick={onClick}>
      Show all {total}
    </Button>
  ) : null;
}

// ---------------------------------------------------------------------------
// Progress
// ---------------------------------------------------------------------------

/** Progress typed but not recorded yet, kept for this browser tab (closing the card or reloading does not lose it). */
const draftKey = (taskId: string) => `gpm.tasks.progress.v1:${taskId}`;
function readDraft(taskId: string): string {
  try {
    return window.sessionStorage.getItem(draftKey(taskId)) ?? "";
  } catch {
    return "";
  }
}
function writeDraft(taskId: string, text: string): void {
  try {
    if (text.trim()) window.sessionStorage.setItem(draftKey(taskId), text);
    else window.sessionStorage.removeItem(draftKey(taskId));
  } catch {
    /* private mode */
  }
}

const PROGRESS_SHOWN = 5;

export function ProgressLog({ task, state, onRecord, ...look }: { task: Task; state: TaskLogState; onRecord: (text: string) => boolean } & Look) {
  const now = useNow();
  const [text, setText] = useState(() => readDraft(task.id));
  const [all, setAll] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);
  const change = (v: string) => {
    setText(v);
    writeDraft(task.id, v);
  };
  const record = () => {
    if (text.trim() && onRecord(text)) change("");
    box.current?.focus();
  };
  const entries = state.log.progress;
  const latest = task.progress.trim();
  // Written in Notion itself, or before History kept the text: shown, without a date.
  const undated = !state.loading && !state.error && latest && !entries.some((e) => e.text === latest) ? latest : null;
  const shown = all ? entries : entries.slice(0, PROGRESS_SHOWN);
  return (
    <section aria-label="Latest progress" className="space-y-2">
      <div className="text-xs text-muted-foreground">
        Latest progress{entries.length ? <span className="tabular-nums"> · {entries.length} recorded</span> : null}
      </div>
      <Textarea
        ref={box}
        value={text}
        maxLength={TASK_LIMITS.progress}
        onChange={(e) => change(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) {
            e.preventDefault();
            record();
          }
        }}
        aria-label="New progress"
        placeholder="What happened, next steps…"
        className="min-h-16 text-sm"
      />
      <div className="flex items-center gap-2">
        <Button size="sm" className="h-7 text-xs" onClick={record} disabled={!text.trim()}>
          Record progress
        </Button>
        <span className="text-xs text-muted-foreground">
          <kbd className="rounded border bg-muted px-1 font-sans text-[10px]">Ctrl</kbd> + <kbd className="rounded border bg-muted px-1 font-sans text-[10px]">Enter</kbd>
        </span>
        {text.trim() ? <span className="ml-auto text-xs text-muted-foreground">Not recorded yet</span> : null}
      </div>
      {undated || shown.length ? (
        <ol aria-label="Progress log" className="max-h-72 space-y-3 overflow-y-auto border-l pl-3">
          {undated ? (
            <li className="text-sm">
              <div className="text-xs text-muted-foreground">Latest · no date recorded</div>
              <p className="break-words whitespace-pre-wrap">{undated}</p>
            </li>
          ) : null}
          {shown.map((e, i) => (
            <li key={e.id} className="text-sm">
              <div className="text-xs text-muted-foreground">
                {i === 0 && !undated && e.text === latest ? <span className="font-medium text-foreground">Latest · </span> : null}
                <EntryMeta e={e} now={now} {...look} />
              </div>
              <p className={cn("break-words whitespace-pre-wrap", (i > 0 || undated) && "text-foreground/80")}>{e.text}</p>
            </li>
          ))}
        </ol>
      ) : null}
      <ShowAll total={entries.length} shown={shown.length} onClick={() => setAll(true)} />
      <LogStatus state={state} />
    </section>
  );
}

// ---------------------------------------------------------------------------
// Due date
// ---------------------------------------------------------------------------

const DUE_SHOWN = 4;

function DateChange({ e }: { e: DueEntry }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1 tabular-nums">
      <span className="text-muted-foreground">{e.from ? formatYmd(e.from) : "No date"}</span>
      <ArrowRight className="size-3 text-muted-foreground" aria-label="to" />
      <span>{e.to ? formatYmd(e.to) : "No date"}</span>
    </span>
  );
}

function days(n: number): string {
  return `+${n} ${n === 1 ? "day" : "days"}`;
}

/** How often and when the due date was postponed. Due dates typed over are listed too (not counted), so the dates join up. */
export function DueLog({ task, state, children, ...look }: { task: Task; state: TaskLogState; children: React.ReactNode } & Look) {
  const now = useNow();
  const [all, setAll] = useState(false);
  // Before the first postponement there is nothing to explain.
  const entries = task.postponed > 0 || state.log.due.some((e) => e.kind === "postponed") ? state.log.due : [];
  const shown = all ? entries : entries.slice(0, DUE_SHOWN);
  const newest = Math.max(task.postponed, entries.filter((e) => e.kind === "postponed").length);
  const numbers = new Map(entries.filter((e) => e.kind === "postponed").map((e, i) => [e.id, newest - i]));
  return (
    <section aria-label="Postponements" className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {children}
        <span className={cn("text-xs", task.postponed ? "font-medium" : "text-muted-foreground")}>{task.postponed ? postponedText(task.postponed) : "Not postponed so far"}</span>
      </div>
      {shown.length ? (
        <ol aria-label="Due date log" className="space-y-1.5 border-l pl-3">
          {shown.map((e) => (
            <li key={`${e.id}:${e.kind}`} className={cn("text-xs", e.kind === "dueChanged" && "text-muted-foreground")}>
              <div className="flex flex-wrap items-center gap-x-2">
                <span className="font-medium tabular-nums">{e.kind === "postponed" ? `#${numbers.get(e.id)}` : "Edited"}</span>
                <DateChange e={e} />
                {e.kind === "postponed" && e.from && e.to ? <span className="text-muted-foreground tabular-nums">{days(daysBetween(e.from, e.to))}</span> : null}
              </div>
              {e.reason ? <div className="break-words">{e.reason}</div> : null}
              <div className="text-muted-foreground">
                <EntryMeta e={e} now={now} {...look} />
              </div>
            </li>
          ))}
        </ol>
      ) : null}
      <ShowAll total={entries.length} shown={shown.length} onClick={() => setAll(true)} />
    </section>
  );
}

/** "2×" beside a due date that was postponed. `inGrid`: no icon while the row shows its Postpone button (same icon). */
export function PostponedBadge({ n, inGrid }: { n: number; inGrid?: boolean }) {
  if (n <= 0) return null;
  return (
    <span
      title={postponedText(n)}
      className="inline-flex shrink-0 items-center gap-0.5 rounded bg-amber-100 px-1 text-[11px] leading-[18px] font-medium text-amber-900 tabular-nums dark:bg-amber-900/50 dark:text-amber-100"
    >
      <CalendarClock className={cn("size-3", inGrid && "group-focus-within:hidden group-hover:hidden")} aria-hidden />
      <span aria-hidden>{n}×</span>
      <span className="sr-only">{postponedText(n)}</span>
    </span>
  );
}
