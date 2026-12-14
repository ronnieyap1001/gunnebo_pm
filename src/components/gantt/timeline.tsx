"use client";

/**
 * The chart right of the task sheet. Each task draws a bar from its start to its target date (both days included),
 * filled to its percent and coloured by status; a task with only a date (or of type Milestone) is a diamond; summary
 * tasks and projects draw a bracket over their subtasks. Today is a violet line.
 *
 * Mouse: drag a bar to move it, drag its ends to change the start or the target date; drag across an empty row (a
 * task without dates, the "add a task" row, the new-task row) to draw dates; "+" under a bar adds a subtask.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Plus } from "lucide-react";
import {
  durationText,
  headerTiers,
  isOverdue,
  PX_PER_DAY,
  projectRollupKey,
  TASK_STATUS_LABELS,
  TASK_STATUS_TONE,
  taskShape,
  weekdayOf,
  type GanttScale,
  type HeaderCell,
  type TaskShape,
  type TimelineRange,
} from "@/domain/gantt";
import { addDays, daysBetween, formatYmd } from "@/domain/dates";
import type { Task, Ymd } from "@/domain/types";
import { cn } from "@/lib/utils";
import { isTempId } from "./api";
import type { Active } from "./grid";
import { BOTTOM_PAD, HEADER_H, ROW_H } from "./layout";
import type { Draft, Row, ViewModel } from "./model";

/** Pixels the pointer must travel before a press becomes a drag. */
const DRAG_SLOP = 3;
const HANDLE = 6;

export type DatePatch = { start?: Ymd | null; target?: Ymd | null };

export interface TimelineProps {
  view: ViewModel;
  range: TimelineRange;
  scale: GanttScale;
  first: number;
  last: number;
  today: Ymd;
  active: Active | null;
  draft: Draft | null;
  bodyRef: React.RefObject<HTMLDivElement | null>;
  headerRef: React.RefObject<HTMLDivElement | null>;
  /** A press on a row that did not become a drag. */
  onRowClick: (key: string) => void;
  onOpenDetails: (taskId: string) => void;
  /** A bar was moved or resized. */
  onDates: (taskId: string, patch: DatePatch) => void;
  /** Dates drawn across a row without a bar. */
  onDraw: (row: Row, start: Ymd, end: Ymd) => void;
  onAddSubtask: (taskId: string) => void;
  onAddToProject: (projectId: string) => void;
}

type DragKind = "move" | "start" | "end" | "draw";

interface DragState {
  kind: DragKind;
  rowKey: string;
  taskId: string | null;
  pointerId: number;
  x0: number;
  /** Day under the pointer when pressed (draw). */
  day0: Ymd;
  start: Ymd | null;
  target: Ymd | null;
  /** Days moved so far. */
  delta: number;
  /** Day under the pointer now (draw). */
  day: Ymd;
  moved: boolean;
}

interface Preview {
  rowKey: string;
  start: Ymd;
  end: Ymd;
  kind: DragKind;
}

function previewOf(d: DragState): Preview | null {
  if (!d.moved) return null;
  if (d.kind === "draw") {
    const [a, b] = d.day0 <= d.day ? [d.day0, d.day] : [d.day, d.day0];
    return { rowKey: d.rowKey, start: a, end: b, kind: d.kind };
  }
  const s = d.start;
  const t = d.target;
  if (d.kind === "move") {
    const a = s ? addDays(s, d.delta) : null;
    const b = t ? addDays(t, d.delta) : null;
    return { rowKey: d.rowKey, start: (a ?? b)!, end: (b ?? a)!, kind: d.kind };
  }
  if (d.kind === "start" && s) {
    const a = addDays(s, d.delta);
    const end = t ?? s;
    return { rowKey: d.rowKey, start: a > end ? end : a, end, kind: d.kind };
  }
  if (d.kind === "end") {
    const base = t ?? s;
    if (!base) return null;
    const b = addDays(base, d.delta);
    const start = s ?? base;
    return { rowKey: d.rowKey, start, end: b < start ? start : b, kind: d.kind };
  }
  return null;
}

/** The change a finished drag makes. */
function patchOf(d: DragState, p: Preview): DatePatch {
  switch (d.kind) {
    case "move":
      return { ...(d.start ? { start: p.start } : {}), ...(d.target ? { target: p.end } : {}) };
    case "start":
      return { start: p.start };
    case "end":
      return { target: p.end };
    default:
      return { start: p.start, target: p.end };
  }
}

export function GanttTimeline(props: TimelineProps) {
  const { view, range, scale, first, last, bodyRef, headerRef } = props;
  const px = PX_PER_DAY[scale];
  const width = range.days * px;
  const tiers = useMemo(() => headerTiers(range, scale), [range, scale]);
  const x = (ymd: Ymd) => daysBetween(range.start, ymd) * px;
  const contentRef = useRef<HTMLDivElement>(null);
  const drag = useRef<DragState | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);

  const dayAt = (clientX: number): Ymd => {
    const rect = contentRef.current?.getBoundingClientRect();
    const offset = rect ? clientX - rect.left : 0;
    const n = Math.max(0, Math.min(range.days - 1, Math.floor(offset / px)));
    return addDays(range.start, n);
  };

  // Esc while dragging puts the bar back.
  useEffect(() => {
    if (!preview) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      drag.current = null;
      setPreview(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [preview]);

  function begin(e: React.PointerEvent, kind: DragKind, row: Row, task: Task | null) {
    if (e.button !== 0) return;
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const day = dayAt(e.clientX);
    drag.current = {
      kind,
      rowKey: row.key,
      taskId: task?.id ?? null,
      pointerId: e.pointerId,
      x0: e.clientX,
      day0: day,
      day,
      start: task?.start ?? null,
      target: task?.target ?? null,
      delta: 0,
      moved: false,
    };
  }

  function move(e: React.PointerEvent) {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const dx = e.clientX - d.x0;
    if (!d.moved && Math.abs(dx) < DRAG_SLOP) return;
    d.moved = true;
    d.delta = Math.round(dx / px);
    d.day = dayAt(e.clientX);
    const p = previewOf(d);
    setPreview((cur) => (cur && p && cur.start === p.start && cur.end === p.end && cur.rowKey === p.rowKey ? cur : p));
  }

  function end(e: React.PointerEvent, row: Row) {
    const d = drag.current;
    if (!d || d.pointerId !== e.pointerId) return;
    drag.current = null;
    const p = previewOf(d);
    setPreview(null);
    if (!d.moved || !p) {
      props.onRowClick(row.key);
      return;
    }
    if (d.kind === "draw") props.onDraw(row, p.start, p.end);
    else if (d.taskId) props.onDates(d.taskId, patchOf(d, p));
  }

  const handlers = (row: Row, kind: DragKind, task: Task | null) => ({
    onPointerDown: (e: React.PointerEvent) => begin(e, kind, row, task),
    onPointerMove: move,
    onPointerUp: (e: React.PointerEvent) => end(e, row),
    onPointerCancel: () => {
      drag.current = null;
      setPreview(null);
    },
  });

  const todayX = props.today >= range.start && props.today < range.end ? x(props.today) + px / 2 : null;
  const height = view.rows.length * ROW_H + BOTTOM_PAD;

  return (
    <div className="flex h-full min-w-0 flex-col">
      <div ref={headerRef} className="shrink-0 overflow-hidden border-b bg-muted/40 select-none" style={{ height: HEADER_H }} aria-hidden>
        <div className="relative h-full" style={{ width: width + 40 }}>
          {tiers.top.map((c) => (
            <div
              key={`t${c.start}`}
              title={c.title}
              className="absolute top-0 flex h-6 items-center border-r border-b px-1.5 text-[11px] font-semibold text-muted-foreground"
              style={{ left: x(c.start), width: c.days * px }}
            >
              {/* No overflow clip on the cell: the label sticks to the header's left edge while its month or year is in view. */}
              <span className="sticky left-1.5 min-w-0 truncate">{c.label}</span>
            </div>
          ))}
          {tiers.bottom.map((c) => {
            const weekend = scale === "day" && weekdayOf(c.start) >= 5;
            return (
              <div
                key={`b${c.start}`}
                title={c.title}
                className={cn(
                  "absolute top-6 flex h-6 items-center justify-center overflow-hidden border-r border-border/70 text-[10px] text-muted-foreground tabular-nums",
                  weekend && "bg-muted/80",
                  c.start === props.today && "font-bold text-foreground",
                )}
                style={{ left: x(c.start), width: c.days * px }}
              >
                {c.days * px >= 18 ? c.label : ""}
              </div>
            );
          })}
          {todayX !== null ? (
            <div className="absolute bottom-0 h-2 w-0.5 bg-[var(--current-ring)]" style={{ left: todayX - 1 }} title={`Today, ${formatYmd(props.today)}`} />
          ) : null}
        </div>
      </div>
      <div ref={bodyRef} className="relative min-h-0 flex-1 overflow-scroll" data-gantt-chart="">
        {/* Pressing on the chart doesn't move the focus: the sheet (or the new task's input) keeps it. */}
        <div ref={contentRef} className="relative select-none" style={{ width, height }} onMouseDown={(e) => e.preventDefault()}>
          <Background
            scale={scale}
            px={px}
            width={width}
            height={height}
            tops={tiers.top.map((c) => x(c.start))}
            bottoms={scale === "month" || scale === "quarter" ? tiers.bottom.map((c: HeaderCell) => x(c.start)) : []}
          />
          {view.rows.slice(first, last + 1).map((row, k) => (
            <TimelineRow
              key={row.key}
              row={row}
              index={first + k}
              props={props}
              x={x}
              px={px}
              preview={preview?.rowKey === row.key ? preview : null}
              handlers={handlers}
            />
          ))}
          {todayX !== null ? (
            <div className="pointer-events-none absolute top-0 z-[5] w-0.5 bg-[var(--current-ring)] opacity-70" style={{ left: todayX - 1, height }} />
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** Column lines (every day / week / month / quarter, stronger between months or years) and weekends. */
function Background({
  scale,
  px,
  width,
  height,
  tops,
  bottoms,
}: {
  scale: GanttScale;
  px: number;
  width: number;
  height: number;
  tops: number[];
  bottoms: number[];
}) {
  const style: React.CSSProperties = { width, height };
  const line = "color-mix(in oklab, var(--border) 70%, transparent)";
  const shade = "color-mix(in oklab, var(--muted) 85%, transparent)";
  if (scale === "day" || scale === "week") {
    // The range starts on a Monday: weekends are days 5–6 of every 7, lines every day (day zoom) or week.
    const week = 7 * px;
    const weekends = `linear-gradient(to right, transparent ${5 * px}px, ${shade} ${5 * px}px, ${shade} ${week}px)`;
    const lines =
      scale === "day"
        ? `repeating-linear-gradient(to right, transparent 0, transparent ${px - 1}px, ${line} ${px - 1}px, ${line} ${px}px)`
        : `repeating-linear-gradient(to right, transparent 0, transparent ${week - 1}px, ${line} ${week - 1}px, ${line} ${week}px)`;
    style.backgroundImage = `${lines}, ${weekends}`;
    style.backgroundSize = `auto, ${week}px 100%`;
    style.backgroundRepeat = "repeat, repeat-x";
  }
  // Rows: a faint line under each.
  const rowLines = `repeating-linear-gradient(to bottom, transparent 0, transparent ${ROW_H - 1}px, color-mix(in oklab, var(--border) 45%, transparent) ${ROW_H - 1}px, color-mix(in oklab, var(--border) 45%, transparent) ${ROW_H}px)`;
  return (
    <div className="pointer-events-none absolute inset-0" aria-hidden>
      <div className="absolute inset-0" style={style} />
      <div className="absolute inset-0" style={{ backgroundImage: rowLines }} />
      {bottoms.map((l) => (
        <div key={l} className="absolute top-0 w-px bg-border/70" style={{ left: l - 1, height }} />
      ))}
      {tops.map((l) => (
        <div key={`top${l}`} className="absolute top-0 w-px bg-border" style={{ left: l - 1, height }} />
      ))}
    </div>
  );
}

function tooltip(t: Task, wbs: string, today: Ymd): string {
  const lines = [`${wbs} ${t.item}`];
  const shape = taskShape(t);
  if (t.start) lines.push(`Start: ${formatYmd(t.start)}`);
  if (t.target) lines.push(`Target: ${formatYmd(t.target)}${isOverdue(t, today) ? " (overdue)" : ""}`);
  if (shape && shape.kind === "bar") lines.push(durationText(shape.start, shape.end));
  lines.push(`${TASK_STATUS_LABELS[t.status]} · ${t.percent} %`);
  if (t.actionBy) lines.push(`Action by: ${t.actionBy}`);
  if (t.issueType) lines.push(`Issue type: ${t.issueType}`);
  if (t.taskType) lines.push(`Task type: ${t.taskType}`);
  return lines.join("\n");
}

function TimelineRow({
  row,
  index,
  props,
  x,
  px,
  preview,
  handlers,
}: {
  row: Row;
  index: number;
  props: TimelineProps;
  x: (ymd: Ymd) => number;
  px: number;
  preview: Preview | null;
  handlers: (row: Row, kind: DragKind, task: Task | null) => Record<string, (e: React.PointerEvent) => void>;
}) {
  const { view, active, today } = props;
  const selected = active?.key === row.key;
  const top = index * ROW_H;
  const w = (a: Ymd, b: Ymd) => Math.max(4, (daysBetween(a, b) + 1) * px);

  let body: React.ReactNode = null;
  let drawable = false;
  let drawTask: Task | null = null;

  if (row.kind === "project") {
    const roll = view.rollups.get(projectRollupKey(row.projectId));
    const p = view.projectById.get(row.projectId);
    if (roll?.start && roll.target) {
      const left = x(roll.start);
      const width = w(roll.start, roll.target);
      body = (
        <>
          <Bracket left={left} width={width} percent={roll.weighted ? roll.percent : 0} heavy title={`${p?.code ?? ""} ${p?.name ?? ""}\n${formatYmd(roll.start)} – ${formatYmd(roll.target)}\n${roll.percent} % complete`} />
          <span className="pointer-events-none absolute top-1/2 -translate-y-1/2 truncate text-[11px] font-semibold text-foreground/80" style={{ left: left + width + 6, maxWidth: 260 }}>
            {p?.code}
            {roll.weighted ? <span className="font-normal text-muted-foreground"> · {roll.percent}%</span> : null}
          </span>
          <AddButton left={left} title={`Add a task to ${p?.code ?? "this project"}`} onClick={() => props.onAddToProject(row.projectId)} />
        </>
      );
    } else {
      body = (
        <AddButton
          left={x(today < props.range.start ? props.range.start : today)}
          title={`Add a task to ${p?.code ?? "this project"}`}
          onClick={() => props.onAddToProject(row.projectId)}
        />
      );
    }
  } else if (row.kind === "task") {
    const node = row.node;
    const t = node.task;
    const summary = node.children.length > 0;
    if (summary) {
      const roll = view.rollups.get(t.id);
      if (roll?.start && roll.target) {
        const left = x(roll.start);
        const width = w(roll.start, roll.target);
        body = (
          <>
            <Bracket left={left} width={width} percent={roll.percent} title={`${node.wbs} ${t.item}\n${formatYmd(roll.start)} – ${formatYmd(roll.target)} (from its subtasks)\n${roll.percent} % complete`} onDoubleClick={() => props.onOpenDetails(t.id)} />
            <Label left={left + width + 6} text={t.item} sub={t.actionBy} strong />
            <AddButton left={left} title="Add a subtask under this task" onClick={() => props.onAddSubtask(t.id)} />
          </>
        );
      }
    } else {
      const shape = taskShape(t);
      const s: TaskShape | null = preview
        ? { kind: shape?.kind === "milestone" && preview.start === preview.end ? "milestone" : "bar", start: preview.start, end: preview.end }
        : shape;
      if (s) {
        const tone = TASK_STATUS_TONE[t.status];
        const late = isOverdue(t, today);
        const title = tooltip(t, node.wbs, today);
        const temp = isTempId(t.id);
        if (s.kind === "milestone") {
          const cx = x(s.start) + px / 2;
          body = (
            <>
              <div
                role="img"
                aria-label={`Milestone ${t.item}, ${formatYmd(s.start)}`}
                title={title}
                className={cn("absolute top-1/2 z-[2] size-3 -translate-x-1/2 -translate-y-1/2 rotate-45 cursor-grab border", `state-${tone}`, late && "ring-2 ring-[var(--state-b-solid)]")}
                style={{ left: cx, background: "var(--s-solid)", borderColor: "var(--s-solid)" }}
                onDoubleClick={() => props.onOpenDetails(t.id)}
                {...(temp ? {} : handlers(row, "move", t))}
              />
              <Label left={cx + 10} text={t.item} sub={preview ? formatYmd(s.start) : t.actionBy} />
              <AddButton left={cx - 8} title="Add a subtask under this task" onClick={() => props.onAddSubtask(t.id)} />
            </>
          );
        } else {
          const left = x(s.start);
          const width = s.kind === "stub" && !preview ? Math.max(px, 10) : w(s.start, s.end);
          const pct = Math.max(0, Math.min(100, t.percent));
          body = (
            <>
              <div
                role="img"
                aria-label={`${t.item}: ${formatYmd(s.start)} to ${formatYmd(s.end)}, ${TASK_STATUS_LABELS[t.status]}, ${pct} %`}
                title={preview ? undefined : title}
                className={cn(
                  "group/bar absolute top-[7px] z-[2] h-4 cursor-grab overflow-hidden rounded-[3px] border active:cursor-grabbing",
                  `state-${tone}`,
                  s.kind === "stub" && !preview && "border-dashed",
                  t.status === "CANCELLED" && "opacity-60",
                  preview && "ring-2 ring-primary/50",
                )}
                style={{
                  left,
                  width,
                  background: "var(--s-bg)",
                  borderColor: late ? "var(--state-b-solid)" : "var(--s-border)",
                }}
                onDoubleClick={() => props.onOpenDetails(t.id)}
                {...(temp ? {} : handlers(row, "move", t))}
              >
                <div className="h-full" style={{ width: `${pct}%`, background: "var(--s-solid)", opacity: 0.85 }} />
                {temp ? null : (
                  <>
                    <div className="absolute inset-y-0 left-0 cursor-ew-resize" style={{ width: HANDLE }} {...handlers(row, "start", t)} />
                    <div className="absolute inset-y-0 right-0 cursor-ew-resize" style={{ width: HANDLE }} {...handlers(row, "end", t)} />
                  </>
                )}
              </div>
              {preview ? (
                <DragLabel left={left} width={width} start={s.start} end={s.end} />
              ) : (
                <Label left={left + width + 6} text={t.item} sub={t.actionBy} late={late} />
              )}
              <AddButton left={left} title="Add a subtask under this task" onClick={() => props.onAddSubtask(t.id)} />
            </>
          );
        }
      } else {
        drawable = !isTempId(t.id);
        drawTask = t;
      }
    }
  } else if (row.kind === "add") {
    drawable = true;
  } else if (row.kind === "draft") {
    drawable = true;
    const d = props.draft;
    const a = d?.start ?? null;
    const b = d?.target ?? null;
    if (a && b && !preview) {
      body = <div className="absolute top-[7px] h-4 rounded-[3px] border border-dashed border-[var(--state-ip-solid)] bg-[var(--state-ip-bg)]" style={{ left: x(a), width: w(a, b) }} />;
    }
  }

  if (drawable && preview) {
    body = (
      <>
        <div className="absolute top-[7px] h-4 rounded-[3px] border border-dashed border-[var(--state-ip-solid)] bg-[var(--state-ip-bg)]" style={{ left: x(preview.start), width: w(preview.start, preview.end) }} />
        <DragLabel left={x(preview.start)} width={w(preview.start, preview.end)} start={preview.start} end={preview.end} />
      </>
    );
  }

  return (
    <div
      data-row-key={row.key}
      className={cn(
        "group absolute left-0 w-full hover:z-[3]",
        row.kind === "project" && "bg-muted/45",
        row.kind === "draft" && "bg-[var(--state-ip-bg)]/60",
        selected && "bg-accent/60",
        drawable && "cursor-crosshair",
      )}
      style={{ top, height: ROW_H }}
      title={drawable && !preview ? (row.kind === "add" ? "Drag across the dates to add a task" : drawTask ? "Drag across the dates to schedule this task" : undefined) : undefined}
      {...(drawable ? handlers(row, "draw", drawTask) : clickOnly(row, props))}
    >
      {body}
      {row.kind === "add" && !preview ? (
        <span className="pointer-events-none absolute top-1/2 hidden -translate-y-1/2 text-[11px] text-muted-foreground group-hover:inline" style={{ left: x(today < props.range.start ? props.range.start : today) + 8 }}>
          Drag here to add a task with dates
        </span>
      ) : null}
    </div>
  );
}

function clickOnly(row: Row, props: TimelineProps) {
  return {
    onPointerDown: (e: React.PointerEvent) => {
      if (e.button === 0) props.onRowClick(row.key);
    },
  };
}

function Bracket({
  left,
  width,
  percent,
  heavy,
  title,
  onDoubleClick,
}: {
  left: number;
  width: number;
  percent: number;
  heavy?: boolean;
  title: string;
  onDoubleClick?: () => void;
}) {
  const h = heavy ? 10 : 8;
  // A bar with a downward point at each end (MS Project's summary bar).
  const clip = `polygon(0 0, 100% 0, 100% 100%, calc(100% - ${h * 0.7}px) 55%, ${h * 0.7}px 55%, 0 100%)`;
  return (
    <div
      role="img"
      aria-label={title.replace(/\n/g, ", ")}
      title={title}
      className="absolute top-1/2 z-[2] -translate-y-1/2"
      style={{ left, width: Math.max(width, h * 1.6), height: h + 2, clipPath: clip, background: heavy ? "var(--primary)" : "color-mix(in oklab, var(--foreground) 55%, transparent)" }}
      onDoubleClick={onDoubleClick}
    >
      <div className="h-[55%]" style={{ width: `${Math.max(0, Math.min(100, percent))}%`, background: heavy ? "var(--state-d-solid)" : "var(--foreground)" }} />
    </div>
  );
}

function Label({ left, text, sub, strong, late }: { left: number; text: string; sub?: string; strong?: boolean; late?: boolean }) {
  return (
    <span
      className={cn("pointer-events-none absolute top-1/2 z-[2] -translate-y-1/2 truncate text-[11px]", strong ? "font-semibold text-foreground/85" : "text-foreground/75", late && "text-[var(--state-b-fg)]")}
      style={{ left, maxWidth: 280 }}
    >
      {text}
      {sub ? <span className="text-muted-foreground"> · {sub}</span> : null}
    </span>
  );
}

function DragLabel({ left, width, start, end }: { left: number; width: number; start: Ymd; end: Ymd }) {
  const days = daysBetween(start, end) + 1;
  return (
    <span
      className="pointer-events-none absolute -top-0.5 z-[4] rounded bg-foreground px-1.5 py-0.5 text-[10px] whitespace-nowrap text-background tabular-nums shadow"
      style={{ left: left + width + 6 }}
    >
      {start === end ? formatYmd(start) : `${formatYmd(start)} – ${formatYmd(end)} · ${days} days`}
    </span>
  );
}

function AddButton({ left, title, onClick }: { left: number; title: string; onClick: () => void }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      tabIndex={-1}
      className="absolute -bottom-2 z-[6] hidden size-4 items-center justify-center rounded-full border bg-background text-muted-foreground shadow-sm group-hover:flex hover:bg-primary hover:text-primary-foreground"
      style={{ left: Math.max(0, left - 2) }}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
    >
      <Plus className="size-3" />
    </button>
  );
}
