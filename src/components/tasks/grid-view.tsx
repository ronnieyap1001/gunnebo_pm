"use client";

/**
 * Tasks, Grid view (Microsoft Planner style, the default): one plain table of every shown task, numbered, in the order
 * the tasks were added. A circle completes a task (completed ones stay in place, struck through). Cells are edited
 * where they are: Priority and Task type from a menu, the others in place (Enter saves, Esc cancels). "Add new task"
 * at the bottom adds one. Bucket moves the task (with its subtasks) to another project.
 *
 * Which columns show is the person's choice (the View menu): the Planner set by default, plus any of the Gantt's task
 * fields (Closing note, Status, Percent, Note…), which are the same fields.
 */
import { Fragment, useState } from "react";
import { CheckCircle2, Circle, Maximize2, Plus } from "lucide-react";
import { toast } from "sonner";
import { formatYmd } from "@/domain/dates";
import { effectivePriority, isOverdue, isTaskDone, PRIORITIES, TASK_LIMITS, TASK_STATUS_LABELS, TASK_STATUS_TONE, TASK_TYPES } from "@/domain/gantt";
import type { Task, Ymd } from "@/domain/types";
import type { GanttProjectDTO } from "@/server/queries";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { COLUMN_BY_KEY, type ColKey } from "@/components/gantt/columns";
import { CellEditor } from "@/components/gantt/editors";
import { initials, PRIORITY_DOT, ROLLED_UP_HINT, TASK_TYPE_STYLE } from "./board-model";

type CellKey = "item" | "start" | "closeDate" | "target" | "actionBy" | "status" | "percent" | "progress" | "closingNote" | "note" | "baselineRevision" | "version" | "dateAdded";
/** Cells of a task with subtasks that come from the subtasks (as on the Gantt). */
const ROLLED_UP: ReadonlySet<CellKey> = new Set<CellKey>(["start", "target", "percent"]);

export type GridColKey = Exclude<CellKey, "item"> | "bucket" | "priority" | "taskType" | "lastModified";

export interface GridColDef {
  key: GridColKey;
  label: string;
  width: number;
  title?: string;
  /** Name in the View menu, when it differs from the header. */
  menuLabel?: string;
}

/** Every column the grid can show, in order. Task name is always shown. */
export const GRID_COLUMNS: readonly GridColDef[] = [
  { key: "start", label: "Start", width: 104 },
  { key: "closeDate", label: "Finish", width: 104, title: "Close date: the day the task was completed", menuLabel: "Finish (close date)" },
  { key: "bucket", label: "Bucket", width: 120, title: "The task's project; pick another to move the task" },
  { key: "priority", label: "Priority", width: 116 },
  { key: "taskType", label: "Task type", width: 116 },
  { key: "actionBy", label: "Assigned to", width: 170 },
  { key: "target", label: "Due", width: 104 },
  { key: "status", label: "Status", width: 116 },
  { key: "percent", label: "Percent", width: 76 },
  { key: "progress", label: "Progress", width: 200, title: "Latest progress notes" },
  { key: "closingNote", label: "Closing note", width: 200 },
  { key: "note", label: "Note", width: 200 },
  { key: "baselineRevision", label: "Baseline revision", width: 110 },
  { key: "version", label: "Version", width: 80 },
  { key: "dateAdded", label: "Date added", width: 104 },
  { key: "lastModified", label: "Last modified", width: 120 },
];

/** Shown until the person picks: the Planner columns. */
export const DEFAULT_GRID_COLUMNS: readonly GridColKey[] = ["start", "closeDate", "bucket", "priority", "taskType", "actionBy", "target"];

export function isGridColKey(k: unknown): k is GridColKey {
  return typeof k === "string" && GRID_COLUMNS.some((c) => c.key === k);
}

const LONG_TEXT: ReadonlySet<GridColKey> = new Set<GridColKey>(["progress", "closingNote", "note"]);

export interface TaskGridProps {
  rows: Task[];
  today: Ymd;
  people: string[];
  projectById: Map<string, GanttProjectDTO>;
  liveProjects: GanttProjectDTO[];
  defaultProject: string | null;
  onAdd: (item: string, projectId: string) => string | null;
  onChange: (taskId: string, patch: Record<string, unknown>) => void;
  onOpen: (taskId: string) => void;
  /** Tasks with subtasks: their start and due date are rolled up, not typed. */
  summaryIds: ReadonlySet<string>;
  /** Moves a task (with its subtasks) to another project. */
  onMoveProject: (taskId: string, projectId: string) => void;
  /** Columns shown (Task name always is). */
  shown: readonly GridColKey[];
}

type GridProps = TaskGridProps & { cols: readonly GridColDef[]; template: string };

export function TaskGrid(props0: TaskGridProps) {
  const [editing, setEditing] = useState<{ id: string; key: CellKey } | null>(null);
  const cols = GRID_COLUMNS.filter((c) => props0.shown.includes(c.key));
  const template = `44px 36px minmax(280px,1fr) ${cols.map((c) => `${c.width}px`).join(" ")}`;
  const minWidth = 44 + 36 + 280 + cols.reduce((a, c) => a + c.width, 0);
  const props: GridProps = { ...props0, cols, template };
  return (
    <div className="min-h-0 flex-1 overflow-auto pb-16" role="region" aria-label="Task grid">
      <div role="table" aria-label="Tasks" aria-rowcount={props.rows.length + 1} style={{ minWidth }} className="text-[13px]">
        <div role="row" className="sticky top-0 z-10 grid h-10 items-center border-b bg-background text-[13px] text-foreground/80" style={{ gridTemplateColumns: props.template }}>
          <span role="columnheader" aria-label="Number" />
          <span role="columnheader" aria-label="Complete" />
          <span role="columnheader" className="px-2">
            Task name
          </span>
          {cols.map((c) => (
            <span key={c.key} role="columnheader" className="truncate px-2" title={c.title}>
              {c.label}
            </span>
          ))}
        </div>
        {props.rows.map((t, i) => (
          <GridRow key={t.id} {...props} task={t} n={i + 1} editing={editing} setEditing={setEditing} />
        ))}
        <AddRow {...props} />
      </div>
    </div>
  );
}

function GridRow(
  props: GridProps & {
    task: Task;
    n: number;
    editing: { id: string; key: CellKey } | null;
    setEditing: (e: { id: string; key: CellKey } | null) => void;
  },
) {
  const t = props.task;
  const done = isTaskDone(t.status);
  const late = isOverdue(t, props.today);
  const project = props.projectById.get(t.projectId);
  const summary = props.summaryIds.has(t.id);
  const priority = effectivePriority(t.priority);
  const isEditing = (k: CellKey) => props.editing?.id === t.id && props.editing.key === k;
  const commit = (k: CellKey, value: unknown) => {
    props.setEditing(null);
    const cur = (t as unknown as Record<string, unknown>)[k];
    const same = typeof cur === "string" && typeof value === "string" ? cur.trim() === value.trim() : String(cur ?? "") === String(value ?? "");
    if (!same) props.onChange(t.id, { [k]: value });
  };

  /** A cell edited in place with the Gantt's cell editors. */
  const editable = (k: CellKey, content: React.ReactNode, opts: { suggestions?: readonly string[]; label: string }) =>
    summary && ROLLED_UP.has(k) ? (
      <div role="cell" aria-readonly title={ROLLED_UP_HINT} className="flex h-full min-w-0 cursor-default items-center px-2 text-muted-foreground italic">
        {content}
      </div>
    ) : (
      <div
        role="cell"
        tabIndex={0}
        aria-label={`${opts.label} of "${t.item}"`}
        onClick={() => props.setEditing({ id: t.id, key: k })}
        onKeyDown={(e) => {
          if ((e.key === "Enter" || e.key === "F2") && !isEditing(k)) {
            e.preventDefault();
            props.setEditing({ id: t.id, key: k });
          }
        }}
        className={cn(
          "relative flex h-full min-w-0 cursor-text items-center px-2 outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-inset",
          isEditing(k) && "overflow-visible",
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

  const date = (d: Ymd | null, cls?: string) => (d ? <span className={cn("tabular-nums", cls)}>{formatYmd(d)}</span> : null);

  const text = (v: string) => (v ? <span className="truncate" title={v}>{v.split("\n")[0]}</span> : null);

  /** A column's cell (a plain call, not a component, so an open editor survives re-renders). */
  function cell(col: GridColDef): React.ReactNode {
    switch (col.key) {
      case "bucket":
        return (
          <MenuCell
            label={`Bucket of "${t.item}"`}
            title={project ? `${project.code} · ${project.name}` : undefined}
            trigger={<span className="truncate">{project?.code}</span>}
            options={(props.liveProjects.some((p) => p.id === t.projectId) || !project ? props.liveProjects : [project, ...props.liveProjects]).map((p) => ({
              value: p.id,
              node: (
                <span className="truncate">
                  <span className="font-medium">{p.code}</span> · {p.name}
                </span>
              ),
            }))}
            value={t.projectId}
            wide
            onPick={(v) => v !== t.projectId && props.onMoveProject(t.id, v)}
          />
        );
      case "priority":
        return (
          <MenuCell
            label={`Priority of "${t.item}"`}
            trigger={
              <span className="flex items-center gap-2">
                <PriorityDot p={priority} />
                {priority}
              </span>
            }
            options={PRIORITIES.map((p) => ({ value: p as string, node: <span className="flex items-center gap-2"><PriorityDot p={p} />{p}</span> }))}
            value={priority}
            onPick={(v) => v !== priority && props.onChange(t.id, { priority: v })}
          />
        );
      case "taskType":
        return (
          <MenuCell
            label={`Task type of "${t.item}"`}
            trigger={t.taskType ? <TypeLabel type={t.taskType} /> : null}
            options={[
              ...TASK_TYPES.map((tt) => ({ value: tt as string, node: <TypeLabel type={tt} /> })),
              { value: "", node: <span className="text-muted-foreground">(none)</span> },
            ]}
            value={t.taskType}
            onPick={(v) => v !== t.taskType && props.onChange(t.id, { taskType: v })}
          />
        );
      case "status":
        return (
          <MenuCell
            label={`Status of "${t.item}"`}
            trigger={<StatusPill s={t.status} />}
            options={TASK_STATUS_ORDER.map((s) => ({ value: s as string, node: <StatusPill s={s} /> }))}
            value={t.status}
            onPick={(v) => v !== t.status && props.onChange(t.id, { status: v })}
          />
        );
      case "lastModified":
        return (
          <div role="cell" className="flex min-w-0 items-center px-2 text-muted-foreground tabular-nums">
            {t.lastModified ? formatYmd(t.lastModified.slice(0, 10)) : null}
          </div>
        );
      case "actionBy":
        return editable(
          "actionBy",
          t.actionBy ? (
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[10px] font-semibold text-primary">{initials(t.actionBy)}</span>
              <span className="truncate">{t.actionBy}</span>
            </span>
          ) : null,
          { suggestions: props.people, label: col.label },
        );
      case "target":
        return editable("target", date(t.target, late ? "font-medium text-[var(--state-b-fg)]" : undefined), { label: col.label });
      case "start":
      case "closeDate":
      case "dateAdded":
        return editable(col.key, date(t[col.key]), { label: col.label });
      case "percent":
        return editable("percent", <span className={cn("tabular-nums", t.percent === 0 && "text-muted-foreground")}>{t.percent}%</span>, { label: col.label });
      default:
        return editable(col.key, LONG_TEXT.has(col.key) ? text(t[col.key]) : <span className="truncate">{t[col.key]}</span>, { label: col.label });
    }
  }

  return (
    <div role="row" aria-label={t.item} className="group grid h-11 items-stretch border-b hover:bg-muted/30" style={{ gridTemplateColumns: props.template }}>
      <div role="cell" className="flex items-center pl-3 text-muted-foreground tabular-nums">
        {props.n}
      </div>
      <div role="cell" className="flex items-center justify-center">
        <button
          type="button"
          aria-label={done ? `Mark "${t.item}" not complete` : `Complete "${t.item}"`}
          title={done ? "Mark not complete" : "Complete"}
          onClick={() => props.onChange(t.id, { status: done ? "OPEN" : "CLOSED" })}
          className="rounded-full text-muted-foreground hover:text-primary"
        >
          {done ? <CheckCircle2 className="size-[18px] fill-primary text-primary-foreground" /> : <Circle className="size-[18px]" />}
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
            className="ml-1 hidden shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground group-hover:inline-flex group-focus-within:inline-flex hover:bg-background hover:text-foreground"
          >
            <Maximize2 className="size-3" aria-hidden /> Open
          </button>
        </>,
        { label: "Task name" },
      )}
      {props.cols.map((c) => (
        <Fragment key={c.key}>{cell(c)}</Fragment>
      ))}
    </div>
  );
}

function PriorityDot({ p }: { p: string }) {
  const bang = p === "Urgent" || p === "Important";
  return bang ? (
    <span className={cn("inline-flex size-3.5 items-center justify-center rounded-full text-[9px] leading-none font-bold text-white", PRIORITY_DOT[p])} aria-hidden>
      !
    </span>
  ) : (
    <span className={cn("inline-block size-1.5 rounded-full", PRIORITY_DOT[p])} style={{ margin: "0 4px" }} aria-hidden />
  );
}

const TASK_STATUS_ORDER = Object.keys(TASK_STATUS_LABELS) as (keyof typeof TASK_STATUS_LABELS)[];

function StatusPill({ s }: { s: keyof typeof TASK_STATUS_LABELS }) {
  return (
    <span
      className={cn("inline-flex max-w-full items-center truncate rounded-full border px-1.5 text-[11px] leading-[18px]", `state-${TASK_STATUS_TONE[s]}`)}
      style={{ background: "var(--s-bg)", borderColor: "var(--s-border)", color: "var(--s-fg)" }}
    >
      {TASK_STATUS_LABELS[s]}
    </span>
  );
}

function TypeLabel({ type }: { type: string }) {
  return <span className={cn("inline-block truncate rounded px-1.5 py-0.5 text-[11px] font-medium", TASK_TYPE_STYLE[type]?.chip ?? "bg-muted")}>{type}</span>;
}

/** A cell whose value is picked from a short menu. */
function MenuCell(props: {
  label: string;
  title?: string;
  /** A wider menu that scrolls (long lists such as projects). */
  wide?: boolean;
  trigger: React.ReactNode;
  options: { value: string; node: React.ReactNode }[];
  value: string;
  onPick: (v: string) => void;
}) {
  return (
    <div role="cell" className="flex min-w-0 items-stretch">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            aria-label={props.label}
            title={props.title}
            className="flex h-full w-full min-w-0 items-center px-2 text-left outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-inset"
          >
            {props.trigger}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className={props.wide ? "max-h-80 w-72 overflow-y-auto" : "w-40"}>
          {props.options.map((o) => (
            <DropdownMenuItem key={o.value || "~none"} onSelect={() => props.onPick(o.value)} className={cn("text-[13px]", o.value === props.value && "bg-accent/60")}>
              {o.node}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function AddRow(props: GridProps) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [projectId, setProjectId] = useState<string>(() => {
    if (props.defaultProject && props.liveProjects.some((p) => p.id === props.defaultProject)) return props.defaultProject;
    return props.liveProjects[0]?.id ?? "";
  });
  const submit = () => {
    const item = text.trim();
    if (!item) return;
    if (!projectId) {
      toast.error("Choose the bucket (project) the task belongs to.");
      return;
    }
    if (props.onAdd(item, projectId)) setText("");
  };
  const bucketShown = props.cols.some((c) => c.key === "bucket");
  const bucket = (
    <Select value={projectId} onValueChange={setProjectId}>
      <SelectTrigger size="sm" className="h-7 w-full border-0 text-xs shadow-none" aria-label="Bucket (project) of the new task">
        <SelectValue placeholder="Bucket" />
      </SelectTrigger>
      <SelectContent>
        {props.liveProjects.map((p) => (
          <SelectItem key={p.id} value={p.id}>
            {p.code} · {p.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
  if (!open) {
    return (
      <div role="row" className="grid h-11 items-center border-b" style={{ gridTemplateColumns: props.template }}>
        <span />
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="col-span-2 flex items-center gap-3 justify-self-start rounded px-1 text-[13px] text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Plus className="size-4" aria-hidden /> Add new task
        </button>
      </div>
    );
  }
  return (
    <div role="row" className="grid h-11 items-stretch border-b" style={{ gridTemplateColumns: props.template }}>
      <span />
      <span className="flex items-center justify-center text-muted-foreground">
        <Circle className="size-[18px]" aria-hidden />
      </span>
      <div className="flex min-w-0 items-stretch">
        <Input
          autoFocus
          value={text}
          maxLength={TASK_LIMITS.item}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              submit();
            } else if (e.key === "Escape") {
              setText("");
              setOpen(false);
            }
          }}
          onBlur={() => {
            if (!text.trim()) setOpen(false);
          }}
          placeholder="Task name, then Enter"
          aria-label="Name of the new task"
          className="h-full min-w-0 flex-1 rounded-none border-0 bg-transparent px-2 text-[13px] shadow-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-inset"
        />
        {bucketShown ? null : <div className="flex w-32 shrink-0 items-center px-1">{bucket}</div>}
      </div>
      {props.cols.map((c) =>
        c.key === "bucket" ? (
          <div key={c.key} className="flex items-center px-1">
            {bucket}
          </div>
        ) : (
          <span key={c.key} />
        ),
      )}
    </div>
  );
}
