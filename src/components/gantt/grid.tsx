"use client";

import { PROJECT_STATUS_LABEL } from "@/domain/types";
/**
 * The task sheet left of the chart: one row per project (bold band with its roll-up), task (indented by outline
 * level) and "add a task" row. Rows are virtualised (only those on screen are drawn); the chart scrolls them
 * vertically, the sheet scrolls its own columns horizontally.
 */
import { useEffect, useRef } from "react";
import { ChevronDown, ChevronRight, Diamond, Plus } from "lucide-react";
import { isMilestoneType, isOverdue, projectRollupKey, TASK_STATUS_LABELS, TASK_STATUS_TONE } from "@/domain/gantt";
import { formatYmd } from "@/domain/dates";
import type { ProjectStatus, Task, Ymd } from "@/domain/types";
import { cn } from "@/lib/utils";
import { shortInstant } from "@/components/project/format";
import { isTempId } from "./api";
import { ROLLED_UP, type ColDef, type ColKey } from "./columns";
import { CellEditor, type Move } from "./editors";
import { BOTTOM_PAD, HEADER_H, ROW_H } from "./layout";
import type { Draft, Row, ViewModel } from "./model";

/** Buttons inside the sheet don't take the focus: it stays on the grid, so the keyboard keeps working after a click. */
const INLINE_BUTTON = {
  tabIndex: -1,
  onPointerDown: (e: React.PointerEvent) => e.stopPropagation(),
  onMouseDown: (e: React.MouseEvent) => e.preventDefault(),
} as const;

export interface Active {
  key: string;
  col: ColKey;
}

export interface Editing {
  key: string;
  col: ColKey;
  seed?: string;
}

export type SizedCol = ColDef & { w: number };

const PROJECT_STATUS_LABELS: Readonly<Record<ProjectStatus, string>> = PROJECT_STATUS_LABEL;
const INDENT = 16;

export function cellId(rowIndex: number, col: ColKey): string {
  return `gantt-cell-${rowIndex}-${col}`;
}

export interface GridProps {
  view: ViewModel;
  columns: readonly SizedCol[];
  totalWidth: number;
  first: number;
  last: number;
  active: Active | null;
  editing: Editing | null;
  draft: Draft | null;
  /** What was typed in the new-task row (kept here so scrolling the row away and back keeps it). */
  draftText: string;
  collapsed: ReadonlySet<string>;
  today: Ymd;
  timeZone: string;
  now: string | null;
  suggestions: (col: ColKey) => readonly string[] | undefined;
  bodyRef: React.RefObject<HTMLDivElement | null>;
  headerRef: React.RefObject<HTMLDivElement | null>;
  onResizeColumn: (key: ColKey, width: number, done: boolean) => void;
  onCellDown: (rowIndex: number, col: ColKey, e: React.PointerEvent) => void;
  onCellDoubleClick: (rowIndex: number, col: ColKey) => void;
  onToggle: (key: string) => void;
  onAddToProject: (projectId: string) => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => void;
  onCommit: (value: unknown, move: Move, byKey: boolean) => void;
  onCancel: (byKey: boolean) => void;
  onDraftChange: (text: string) => void;
  onDraftCommit: (text: string, byKey: boolean, move: Move) => void;
  onDraftCancel: (byKey: boolean) => void;
}

export function GanttGrid(props: GridProps) {
  const { view, columns, totalWidth, first, last, active, bodyRef, headerRef } = props;
  const activeIndex = active ? view.index.get(active.key) : undefined;
  const activeRendered = activeIndex !== undefined && activeIndex >= first && activeIndex <= last;

  return (
    <div className="flex h-full min-w-0 flex-col">
      <GridHeader columns={columns} totalWidth={totalWidth} headerRef={headerRef} onResize={props.onResizeColumn} />
      <div
        ref={bodyRef}
        role="grid"
        tabIndex={0}
        aria-label="Tasks"
        aria-rowcount={view.rows.length + 1}
        aria-colcount={columns.length}
        aria-activedescendant={active && activeRendered ? cellId(activeIndex, active.col) : undefined}
        aria-multiselectable={false}
        onKeyDown={props.onKeyDown}
        className="relative min-h-0 flex-1 overflow-x-scroll overflow-y-hidden outline-none focus-visible:ring-0"
        data-gantt-grid=""
      >
        <div className="relative" style={{ width: totalWidth, height: view.rows.length * ROW_H + BOTTOM_PAD }}>
          {view.rows.slice(first, last + 1).map((row, k) => (
            <GridRow key={row.key} row={row} index={first + k} {...props} />
          ))}
        </div>
      </div>
    </div>
  );
}

function GridHeader({
  columns,
  totalWidth,
  headerRef,
  onResize,
}: {
  columns: readonly SizedCol[];
  totalWidth: number;
  headerRef: React.RefObject<HTMLDivElement | null>;
  onResize: (key: ColKey, width: number, done: boolean) => void;
}) {
  return (
    <div ref={headerRef} className="shrink-0 overflow-hidden border-b bg-muted/40" style={{ height: HEADER_H }} role="presentation">
      <div role="row" aria-rowindex={1} className="flex h-full" style={{ width: totalWidth + 40 }}>
        {columns.map((c) => (
          <div
            key={c.key}
            role="columnheader"
            title={c.hint ?? c.label}
            className={cn(
              "relative flex h-full shrink-0 items-end border-r px-2 pb-1.5 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase",
              c.align === "right" && "justify-end",
            )}
            style={{ width: c.w }}
          >
            <span className="truncate">{c.label}</span>
            <ResizeHandle col={c} onResize={onResize} />
          </div>
        ))}
      </div>
    </div>
  );
}

function ResizeHandle({ col, onResize }: { col: SizedCol; onResize: (key: ColKey, width: number, done: boolean) => void }) {
  const start = useRef<{ x: number; w: number } | null>(null);
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={`Resize ${col.label}`}
      className="absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize hover:bg-primary/20"
      onPointerDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        start.current = { x: e.clientX, w: col.w };
      }}
      onPointerMove={(e) => {
        if (!start.current) return;
        onResize(col.key, Math.max(col.min, start.current.w + e.clientX - start.current.x), false);
      }}
      onPointerUp={(e) => {
        if (!start.current) return;
        onResize(col.key, Math.max(col.min, start.current.w + e.clientX - start.current.x), true);
        start.current = null;
      }}
      onDoubleClick={() => onResize(col.key, col.width, true)}
    />
  );
}

function GridRow(props: GridProps & { row: Row; index: number }) {
  const { row, index, columns, totalWidth, active, view } = props;
  const selected = active?.key === row.key;
  const task = row.kind === "task" ? row.node.task : null;
  return (
    <div
      role="row"
      aria-rowindex={index + 2}
      aria-selected={selected}
      data-row-key={row.key}
      className={cn(
        "absolute left-0 flex",
        row.kind === "project" ? "border-b bg-muted/70 font-semibold" : "border-b border-border/50",
        row.kind === "add" && "text-muted-foreground",
        row.kind === "draft" && "bg-[var(--state-ip-bg)]",
        selected && row.kind !== "project" && "bg-accent/70",
        selected && row.kind === "project" && "bg-accent",
        task && isTempId(task.id) && "text-muted-foreground",
      )}
      style={{ top: index * ROW_H, height: ROW_H, width: totalWidth }}
    >
      {columns.map((c) => (
        <GridCell key={c.key} {...props} col={c} task={task} view={view} />
      ))}
    </div>
  );
}

function GridCell(props: GridProps & { row: Row; index: number; col: SizedCol; task: Task | null }) {
  const { row, index, col, active, editing } = props;
  const isActive = active?.key === row.key && active.col === col.key;
  const isEditing = editing?.key === row.key && editing.col === col.key && row.kind === "task";
  return (
    <div
      id={cellId(index, col.key)}
      role="gridcell"
      aria-readonly={!col.editor || row.kind !== "task" || undefined}
      className={cn(
        "relative flex h-full shrink-0 items-center overflow-hidden border-r border-border/40 px-2 text-[13px]",
        col.align === "right" && "justify-end",
        isActive && "outline-2 -outline-offset-2 outline-primary",
        isEditing && "overflow-visible",
      )}
      style={{ width: col.w }}
      onPointerDown={(e) => props.onCellDown(index, col.key, e)}
      onDoubleClick={() => props.onCellDoubleClick(index, col.key)}
    >
      {isEditing && props.task ? (
        <CellEditor
          col={col}
          value={valueOf(props.task, col.key)}
          seed={editing?.seed}
          today={props.today}
          suggestions={props.suggestions(col.key)}
          onCommit={props.onCommit}
          onCancel={props.onCancel}
        />
      ) : (
        <CellContent {...props} />
      )}
    </div>
  );
}

/** A task's own value of a column (what the editor starts from). */
export function valueOf(t: Task, col: ColKey): unknown {
  switch (col) {
    case "wbs":
    case "project":
      return null;
    default:
      return (t as unknown as Record<string, unknown>)[col] ?? null;
  }
}

/** Colours of the task types (Tasks page). */
const TASK_TYPE_TONE: Readonly<Record<string, string>> = {
  "To do": "border-purple-300 bg-purple-50 text-purple-800 dark:border-purple-800 dark:bg-purple-950 dark:text-purple-200",
  "Follow up": "border-amber-300 bg-amber-50 text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200",
  Action: "border-sky-300 bg-sky-50 text-sky-800 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-200",
  Info: "border-border bg-muted text-muted-foreground",
};

function dateText(ymd: Ymd | null | undefined): string {
  return ymd ? formatYmd(ymd) : "";
}

function CellContent(props: GridProps & { row: Row; index: number; col: SizedCol; task: Task | null }) {
  const { row, col, view } = props;

  if (row.kind === "project") {
    const p = view.projectById.get(row.projectId);
    const roll = view.rollups.get(projectRollupKey(row.projectId));
    const collapsed = props.collapsed.has(row.key);
    switch (col.key) {
      case "item":
        return (
          <div className="flex min-w-0 flex-1 items-center gap-1">
            <button
              type="button"
              aria-label={collapsed ? `Expand ${p?.code ?? "project"}` : `Collapse ${p?.code ?? "project"}`}
              aria-expanded={!collapsed}
              className="-ml-1 rounded p-0.5 text-muted-foreground hover:bg-background hover:text-foreground"
              {...INLINE_BUTTON}
              onClick={() => props.onToggle(row.key)}
            >
              {collapsed ? <ChevronRight className="size-3.5" /> : <ChevronDown className="size-3.5" />}
            </button>
            <span className="shrink-0 tabular-nums">{p?.code}</span>
            <span className="min-w-0 truncate font-medium text-foreground/80" title={p ? `${p.code} · ${p.name}${p.customer ? ` · ${p.customer}` : ""}` : undefined}>
              {p?.name}
              {p?.customer ? <span className="font-normal text-muted-foreground"> · {p.customer}</span> : null}
            </span>
            <button
              type="button"
              title={`Add a task to ${p?.code ?? "this project"}`}
              aria-label={`Add a task to ${p?.code ?? "this project"}`}
              className="ml-auto shrink-0 rounded p-0.5 text-muted-foreground hover:bg-background hover:text-foreground"
              {...INLINE_BUTTON}
              onClick={() => props.onAddToProject(row.projectId)}
            >
              <Plus className="size-3.5" />
            </button>
          </div>
        );
      case "start":
        return <span className="truncate font-normal">{dateText(roll?.start)}</span>;
      case "target":
        return <span className="truncate font-normal">{dateText(roll?.target)}</span>;
      case "percent":
        return roll && roll.weighted > 0 ? <span className="font-normal tabular-nums">{roll.percent}%</span> : null;
      case "status":
        return p ? <span className="truncate text-xs font-normal text-muted-foreground">{PROJECT_STATUS_LABELS[p.status]}</span> : null;
      case "project":
        return <span className="truncate font-normal">{p?.code}</span>;
      default:
        return null;
    }
  }

  if (row.kind === "add") {
    if (col.key !== "item") return null;
    return (
      <button
        type="button"
        className="-ml-1 inline-flex items-center gap-1 rounded px-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
        {...INLINE_BUTTON}
        onClick={() => props.onAddToProject(row.projectId)}
      >
        <Plus className="size-3.5" aria-hidden /> Add task
      </button>
    );
  }

  if (row.kind === "draft") {
    if (col.key === "item") {
      return (
        <div className="absolute inset-0 z-10" style={{ paddingLeft: 6 + row.depth * INDENT + 18 }}>
          <DraftInput key={props.draft?.seq} {...props} />
        </div>
      );
    }
    if (col.key === "start") return <span className="text-muted-foreground">{dateText(props.draft?.start ?? props.today)}</span>;
    if (col.key === "target") return <span className="text-muted-foreground">{dateText(props.draft?.target)}</span>;
    if (col.key === "status") return <span className="text-xs text-muted-foreground">Open</span>;
    return null;
  }

  const node = row.node;
  const t = node.task;
  const summary = node.children.length > 0;
  const roll = summary ? view.rollups.get(t.id) : undefined;
  const rolled = summary && ROLLED_UP.has(col.key);
  switch (col.key) {
    case "wbs":
      return <span className="truncate text-xs text-muted-foreground tabular-nums">{node.wbs}</span>;
    case "item": {
      const collapsed = props.collapsed.has(t.id);
      return (
        <div className="flex min-w-0 flex-1 items-center gap-1" style={{ paddingLeft: node.depth * INDENT }}>
          {summary ? (
            <button
              type="button"
              aria-label={collapsed ? "Expand" : "Collapse"}
              aria-expanded={!collapsed}
              className="-ml-1 shrink-0 rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
              {...INLINE_BUTTON}
              onClick={() => props.onToggle(t.id)}
            >
              {collapsed ? <ChevronRight className="size-3.5" /> : <ChevronDown className="size-3.5" />}
            </button>
          ) : (
            <span className="w-3.5 shrink-0" aria-hidden />
          )}
          {isMilestoneType(t.issueType) ? <Diamond className="size-3 shrink-0 fill-current text-muted-foreground" aria-label="Milestone" /> : null}
          <span className={cn("truncate", summary && "font-semibold", t.status === "CANCELLED" && "line-through decoration-muted-foreground/60")} title={t.item}>
            {t.item}
          </span>
        </div>
      );
    }
    case "issueType":
      return <span className="truncate">{t.issueType}</span>;
    case "taskType":
      return t.taskType ? (
        <span className={cn("inline-flex max-w-full items-center truncate rounded-full border px-1.5 text-[11px] leading-[18px]", TASK_TYPE_TONE[t.taskType] ?? "")}>
          {t.taskType}
        </span>
      ) : null;
    case "baselineRevision":
    case "version":
      return <span className="truncate">{t[col.key]}</span>;
    case "progress":
    case "closingNote":
    case "note": {
      const text = t[col.key];
      return (
        <span className="truncate" title={text || undefined}>
          {text.split("\n")[0]}
        </span>
      );
    }
    case "start":
      return (
        <span className={cn("truncate", rolled && "font-medium")} title={rolled ? "Rolled up from subtasks" : undefined}>
          {dateText(rolled ? roll?.start : t.start)}
        </span>
      );
    case "target": {
      const late = !summary && isOverdue(t, props.today);
      return (
        <span
          className={cn("truncate", rolled && "font-medium", late && "font-medium text-[var(--state-b-fg)]")}
          title={rolled ? "Rolled up from subtasks" : late ? "Overdue" : undefined}
        >
          {dateText(rolled ? roll?.target : t.target)}
        </span>
      );
    }
    case "actionBy":
      return <span className="truncate">{t.actionBy}</span>;
    case "percent": {
      const pct = rolled ? (roll?.percent ?? 0) : t.percent;
      return (
        <span className={cn("tabular-nums", rolled && "font-medium", pct === 0 && "text-muted-foreground")} title={rolled ? "Rolled up from subtasks" : undefined}>
          {pct}%
        </span>
      );
    }
    case "status": {
      const tone = TASK_STATUS_TONE[t.status];
      return (
        <span
          className={cn("inline-flex max-w-full items-center truncate rounded-full border px-1.5 text-[11px] leading-[18px]", `state-${tone}`)}
          style={{ background: "var(--s-bg)", borderColor: "var(--s-border)", color: "var(--s-fg)" }}
        >
          {TASK_STATUS_LABELS[t.status]}
        </span>
      );
    }
    case "closeDate":
      return <span className="truncate">{dateText(t.closeDate)}</span>;
    case "dateAdded":
      return <span className="truncate text-muted-foreground">{dateText(t.dateAdded)}</span>;
    case "lastModified":
      return (
        <span className="truncate text-xs text-muted-foreground tabular-nums" title={t.lastModified}>
          {t.lastModified ? shortInstant(t.lastModified, props.timeZone, props.now) : ""}
        </span>
      );
    case "project":
      return <span className="truncate text-muted-foreground">{view.projectById.get(t.projectId)?.code}</span>;
    default:
      return null;
  }
}

function DraftInput(props: GridProps) {
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  const text = props.draftText;
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return (
    <input
      ref={ref}
      value={text}
      placeholder="Type the new task, Enter to add"
      aria-label="New task"
      onChange={(e) => props.onDraftChange(e.target.value)}
      onPointerDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter" || e.key === "Tab") {
          e.preventDefault();
          done.current = true;
          props.onDraftCommit(text, true, e.key === "Tab" ? "right" : "down");
        } else if (e.key === "Escape") {
          e.preventDefault();
          done.current = true;
          props.onDraftCancel(true);
        }
      }}
      onBlur={() => {
        if (done.current) {
          done.current = false;
          return;
        }
        if (text.trim()) props.onDraftCommit(text, false, null);
        else props.onDraftCancel(false);
      }}
      className="h-full w-full bg-transparent text-[13px] outline-none ring-2 ring-[var(--state-ip-solid)] ring-inset placeholder:text-muted-foreground"
    />
  );
}
