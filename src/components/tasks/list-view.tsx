"use client";

/**
 * Tasks, List view (Monday.com style): one table per group (project, progress, task type or person), each with a
 * coloured edge, a collapsible header, column titles and an "Add task" row. Every cell is edited where it is: Status
 * and Task type are coloured pills with a menu, the other cells open an editor in place (Enter saves, Esc cancels).
 */
import { useState } from "react";
import { CheckCircle2, ChevronDown, ChevronRight, Circle, Maximize2, Plus } from "lucide-react";
import { toast } from "sonner";
import { formatYmd } from "@/domain/dates";
import { isOverdue, isTaskDone, TASK_LIMITS, TASK_STATUS_LABELS, TASK_STATUS_TONE, TASK_TYPES } from "@/domain/gantt";
import { TASK_STATUSES, type Task, type TaskStatus, type Ymd } from "@/domain/types";
import type { GanttProjectDTO } from "@/server/queries";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { COLUMN_BY_KEY, type ColKey } from "@/components/gantt/columns";
import { CellEditor } from "@/components/gantt/editors";
import { initials, ROLLED_UP_HINT, STATUS_COLUMNS, type BoardColumn, type GroupBy } from "./board-model";

/** Colours of groups that have none of their own (projects, people), in turn. */
const GROUP_COLORS = ["#2563eb", "#9333ea", "#059669", "#d97706", "#db2777", "#0891b2", "#65a30d", "#dc2626"];
const TYPE_COLORS: Readonly<Record<string, string>> = { "Follow up": "#f59e0b", Action: "#0ea5e9", Info: "#a1a1aa" };
const STATUS_COLOR_VAR: Readonly<Record<TaskStatus, string>> = {
  OPEN: "var(--state-ns-solid)",
  IN_PROGRESS: "var(--state-ip-solid)",
  ON_HOLD: "var(--state-w-solid)",
  CLOSED: "var(--state-d-solid)",
  CANCELLED: "var(--state-na-solid, #9ca3af)",
};

type CellKey = "item" | "actionBy" | "target" | "start" | "percent" | "note";
/** Cells of a task with subtasks that come from the subtasks (as on the Gantt). */
const ROLLED_UP: ReadonlySet<CellKey> = new Set<CellKey>(["start", "target", "percent"]);

/** The table's columns after the task name. */
const COLS: readonly { key: string; label: string; width: number; align?: "center" | "right" }[] = [
  { key: "actionBy", label: "Assigned to", width: 150 },
  { key: "status", label: "Status", width: 130, align: "center" },
  { key: "taskType", label: "Task type", width: 120, align: "center" },
  { key: "target", label: "Due date", width: 112, align: "center" },
  { key: "start", label: "Start", width: 112, align: "center" },
  { key: "percent", label: "Done", width: 120 },
  { key: "project", label: "Project", width: 104 },
  { key: "note", label: "Notes", width: 240 },
];
const TEMPLATE = `6px 36px minmax(260px,1fr) ${COLS.map((c) => `${c.width}px`).join(" ")}`;
const MIN_WIDTH = 6 + 36 + 260 + COLS.reduce((a, c) => a + c.width, 0);

export function groupColor(col: BoardColumn, groupBy: GroupBy, index: number): string {
  if (groupBy === "status") {
    const s = STATUS_COLUMNS.find((x) => x.status === col.key)?.status;
    return s ? STATUS_COLOR_VAR[s] : GROUP_COLORS[0];
  }
  if (groupBy === "taskType") return TYPE_COLORS[col.label] ?? "#a1a1aa";
  if (groupBy === "actionBy" && col.key === "by:") return "#a1a1aa";
  return GROUP_COLORS[index % GROUP_COLORS.length];
}

export interface TaskListProps {
  columns: BoardColumn[];
  groupBy: GroupBy;
  today: Ymd;
  people: string[];
  projectById: Map<string, GanttProjectDTO>;
  liveProjects: GanttProjectDTO[];
  defaultProject: string | null;
  collapsed: readonly string[];
  onToggleGroup: (key: string) => void;
  openDone: readonly string[];
  onToggleDone: (key: string) => void;
  onAdd: (col: BoardColumn, item: string, projectId: string) => string | null;
  onChange: (taskId: string, patch: Record<string, unknown>) => void;
  onOpen: (taskId: string) => void;
  /** Tasks with subtasks: their start, due date and percent are rolled up, not typed. */
  summaryIds: ReadonlySet<string>;
}

export function TaskList(props: TaskListProps) {
  const [editing, setEditing] = useState<{ id: string; key: CellKey } | null>(null);
  return (
    <div className="min-h-0 flex-1 overflow-auto px-4 pt-3 pb-16" role="region" aria-label="Task list">
      <div style={{ minWidth: MIN_WIDTH }} className="space-y-6">
        {props.columns.map((col, i) => (
          <Group key={col.key} col={col} color={groupColor(col, props.groupBy, i)} editing={editing} setEditing={setEditing} {...props} />
        ))}
      </div>
    </div>
  );
}

function Group(
  props: TaskListProps & {
    col: BoardColumn;
    color: string;
    editing: { id: string; key: CellKey } | null;
    setEditing: (e: { id: string; key: CellKey } | null) => void;
  },
) {
  const { col, color } = props;
  const collapsed = props.collapsed.includes(col.key);
  const showDone = props.openDone.includes(col.key);
  const count = col.tasks.length + col.done.length;
  const row = (t: Task) => <TaskRow key={t.id} {...props} task={t} />;
  return (
    <section aria-label={col.label}>
      <h2 className="mb-1 flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => props.onToggleGroup(col.key)}
          aria-expanded={!collapsed}
          className="inline-flex items-center gap-1.5 rounded px-1 text-[15px] font-semibold hover:bg-muted"
          style={{ color }}
        >
          {collapsed ? <ChevronRight className="size-4" /> : <ChevronDown className="size-4" />}
          {col.label}
        </button>
        <span className="text-xs font-normal text-muted-foreground tabular-nums">
          {count} {count === 1 ? "task" : "tasks"}
        </span>
      </h2>
      {collapsed ? (
        <div className="h-9 rounded-md border-l-[6px] bg-muted/40" style={{ borderLeftColor: color }} aria-hidden />
      ) : (
        <div role="table" aria-label={col.label} className="overflow-hidden rounded-md border text-[13px]">
          <div role="row" className="grid h-8 items-center border-b bg-muted/40 text-xs text-muted-foreground" style={{ gridTemplateColumns: TEMPLATE }}>
            <span className="h-full" style={{ background: color }} aria-hidden />
            <span role="columnheader" aria-label="Done" />
            <span role="columnheader" className="px-2">
              Task
            </span>
            {COLS.map((c) => (
              <span key={c.key} role="columnheader" className={cn("border-l px-2", c.align === "center" && "text-center")}>
                {c.label}
              </span>
            ))}
          </div>
          {col.tasks.map(row)}
          {col.done.length ? (
            <>
              <div role="row" className="grid h-8 items-center border-b" style={{ gridTemplateColumns: TEMPLATE }}>
                <span className="h-full" style={{ background: color, opacity: 0.4 }} aria-hidden />
                <span />
                <button
                  type="button"
                  onClick={() => props.onToggleDone(col.key)}
                  aria-expanded={showDone}
                  className="flex items-center gap-1 px-2 text-left text-xs font-medium text-muted-foreground hover:text-foreground"
                >
                  {showDone ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
                  Completed tasks {col.done.length}
                </button>
              </div>
              {showDone ? col.done.map(row) : null}
            </>
          ) : null}
          <AddRow {...props} />
        </div>
      )}
    </section>
  );
}

function TaskRow(
  props: TaskListProps & {
    task: Task;
    color: string;
    editing: { id: string; key: CellKey } | null;
    setEditing: (e: { id: string; key: CellKey } | null) => void;
  },
) {
  const t = props.task;
  const done = isTaskDone(t.status);
  const late = isOverdue(t, props.today);
  const project = props.projectById.get(t.projectId);
  const isEditing = (k: CellKey) => props.editing?.id === t.id && props.editing.key === k;
  const summary = props.summaryIds.has(t.id);
  const commit = (k: CellKey, value: unknown) => {
    props.setEditing(null);
    const cur = (t as unknown as Record<string, unknown>)[k];
    const same = typeof cur === "string" && typeof value === "string" ? cur.trim() === value.trim() : String(cur ?? "") === String(value ?? "");
    if (!same) props.onChange(t.id, { [k]: value });
  };

  /** A cell edited in place with the Gantt's cell editors. */
  const editable = (k: CellKey, content: React.ReactNode, opts: { className?: string; suggestions?: readonly string[] } = {}) =>
    summary && ROLLED_UP.has(k) ? (
      <div role="cell" aria-readonly title={ROLLED_UP_HINT} className="flex h-full min-w-0 cursor-default items-center border-l bg-muted/30 px-2 font-medium">
        {content}
      </div>
    ) : (
    <div
      role="cell"
      tabIndex={0}
      onClick={() => props.setEditing({ id: t.id, key: k })}
      onKeyDown={(e) => {
        if ((e.key === "Enter" || e.key === "F2") && !isEditing(k)) {
          e.preventDefault();
          props.setEditing({ id: t.id, key: k });
        }
      }}
      className={cn(
        "relative flex h-full min-w-0 cursor-text items-center border-l px-2 outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-inset",
        isEditing(k) && "overflow-visible",
        opts.className,
      )}
    >
      {isEditing(k) ? (
        <CellEditor
          col={COLUMN_BY_KEY[k as ColKey]}
          value={(t as unknown as Record<string, unknown>)[k]}
          today={props.today}
          suggestions={opts.suggestions}
          onCommit={(v) => commit(k, v)}
          onCancel={() => props.setEditing(null)}
        />
      ) : (
        content
      )}
    </div>
    );

  return (
    <div role="row" aria-label={t.item} className="group grid h-9 items-stretch border-b bg-background last:border-b-0" style={{ gridTemplateColumns: TEMPLATE }}>
      <span style={{ background: props.color }} aria-hidden />
      <div role="cell" className="flex items-center justify-center">
        <button
          type="button"
          aria-label={done ? `Mark "${t.item}" not complete` : `Complete "${t.item}"`}
          title={done ? "Mark not complete" : "Complete"}
          onClick={() => props.onChange(t.id, { status: done ? "OPEN" : "CLOSED" })}
          className="rounded-full text-muted-foreground hover:text-[var(--state-d-solid)]"
        >
          {done ? <CheckCircle2 className="size-4 text-[var(--state-d-solid)]" /> : <Circle className="size-4" />}
        </button>
      </div>
      {editable(
        "item",
        <>
          <span className={cn("min-w-0 flex-1 truncate", done && "text-muted-foreground line-through")} title={t.item}>
            {t.item}
          </span>
          <button
            type="button"
            aria-label={`Open "${t.item}"`}
            title="Open the task"
            onClick={(e) => {
              e.stopPropagation();
              props.onOpen(t.id);
            }}
            className="ml-1 hidden shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] text-muted-foreground group-hover:inline-flex hover:bg-background hover:text-foreground"
          >
            <Maximize2 className="size-3" aria-hidden /> Open
          </button>
        </>,
      )}
      {editable(
        "actionBy",
        t.actionBy ? (
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[10px] font-semibold text-primary">{initials(t.actionBy)}</span>
            <span className="truncate">{t.actionBy}</span>
          </span>
        ) : (
          <span className="inline-flex size-6 rounded-full border border-dashed" title="Unassigned" />
        ),
        { suggestions: props.people },
      )}
      <PillCell
        label="Status"
        value={t.status}
        text={TASK_STATUS_LABELS[t.status]}
        color={STATUS_COLOR_VAR[t.status]}
        options={TASK_STATUSES.map((s) => ({ value: s, label: TASK_STATUS_LABELS[s], color: STATUS_COLOR_VAR[s], tone: TASK_STATUS_TONE[s] }))}
        onPick={(v) => v !== t.status && props.onChange(t.id, { status: v })}
      />
      <PillCell
        label="Task type"
        value={t.taskType}
        text={t.taskType}
        color={t.taskType ? TYPE_COLORS[t.taskType] : undefined}
        options={[...TASK_TYPES.map((tt) => ({ value: tt as string, label: tt as string, color: TYPE_COLORS[tt] })), { value: "", label: "(none)", color: undefined }]}
        onPick={(v) => v !== t.taskType && props.onChange(t.id, { taskType: v })}
      />
      {editable(
        "target",
        t.target ? (
          <span className={cn("w-full text-center tabular-nums", late && "font-medium text-[var(--state-b-fg)]")} title={late ? "Late" : undefined}>
            {formatYmd(t.target)}
          </span>
        ) : null,
      )}
      {editable("start", t.start ? <span className="w-full text-center text-muted-foreground tabular-nums">{formatYmd(t.start)}</span> : null)}
      {editable(
        "percent",
        <span className="flex w-full items-center gap-2" title={`${t.percent} % done`}>
          <span className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
            <span className="block h-full rounded-full" style={{ width: `${t.percent}%`, background: t.percent >= 100 ? "var(--state-d-solid)" : "var(--state-ip-solid)" }} />
          </span>
          <span className="w-8 text-right text-xs tabular-nums">{t.percent}%</span>
        </span>,
      )}
      <div role="cell" className="flex min-w-0 items-center border-l px-2 text-muted-foreground" title={project ? `${project.code} · ${project.name}` : undefined}>
        <span className="truncate">{project?.code}</span>
      </div>
      {editable("note", t.note ? <span className="truncate text-muted-foreground" title={t.note}>{t.note.split("\n")[0]}</span> : null)}
    </div>
  );
}

/** A Monday-style status cell: the whole cell is the coloured pill; a click opens the choices. */
function PillCell(props: {
  label: string;
  value: string;
  text: string;
  color: string | undefined;
  options: { value: string; label: string; color: string | undefined; tone?: string }[];
  onPick: (v: string) => void;
}) {
  return (
    <div role="cell" className="border-l p-1">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={`${props.label}: ${props.text || "none"}`}
            className={cn(
              "h-full w-full truncate rounded-sm px-2 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
              props.color ? "text-white hover:brightness-95" : "text-muted-foreground hover:bg-muted",
            )}
            style={props.color ? { background: props.color } : undefined}
          >
            {props.text}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="center" className="w-44 p-1.5">
          {props.options.map((o) => (
            <DropdownMenuItem
              key={o.value || "~none"}
              onSelect={() => props.onPick(o.value)}
              className={cn("mb-1 justify-center rounded-sm py-1.5 text-xs font-medium last:mb-0", o.color ? "text-white focus:text-white" : "border border-dashed text-muted-foreground")}
              style={o.color ? { background: o.color } : undefined}
            >
              {o.label}
              {o.value === props.value ? " ✓" : ""}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function AddRow(props: TaskListProps & { col: BoardColumn; color: string }) {
  const { col } = props;
  const fixed = col.projectId ? props.projectById.get(col.projectId) : undefined;
  const [text, setText] = useState("");
  const [projectId, setProjectId] = useState<string>(() => {
    if (fixed) return fixed.id;
    if (props.defaultProject && props.liveProjects.some((p) => p.id === props.defaultProject)) return props.defaultProject;
    return props.liveProjects[0]?.id ?? "";
  });
  const submit = () => {
    const item = text.trim();
    if (!item) return;
    if (!projectId) {
      toast.error("Choose the project the task belongs to.");
      return;
    }
    if (props.onAdd(col, item, projectId)) setText("");
  };
  return (
    <div role="row" className="grid h-9 items-stretch bg-background" style={{ gridTemplateColumns: TEMPLATE }}>
      <span style={{ background: props.color, opacity: 0.4 }} aria-hidden />
      <span className="flex items-center justify-center text-muted-foreground">
        <Plus className="size-4" aria-hidden />
      </span>
      <Input
        value={text}
        maxLength={TASK_LIMITS.item}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            submit();
          } else if (e.key === "Escape") setText("");
        }}
        placeholder="+ Add task"
        aria-label={`Add a task to ${col.label}`}
        className="h-full rounded-none border-0 bg-transparent px-2 text-[13px] shadow-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-inset"
      />
      {fixed ? null : (
        <div className="flex items-center border-l px-1" style={{ gridColumn: "span 2" }}>
          <Select value={projectId} onValueChange={setProjectId}>
            <SelectTrigger size="sm" className="h-7 w-full border-0 text-xs shadow-none" aria-label="Project of the new task">
              <SelectValue placeholder="Project" />
            </SelectTrigger>
            <SelectContent>
              {props.liveProjects.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.code} · {p.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      )}
    </div>
  );
}
