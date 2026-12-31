"use client";

/**
 * Tasks, Grid view (Microsoft Planner style, the default): one plain table of every shown task, numbered, in the order
 * the tasks were added. A circle completes a task (completed ones stay in place, struck through). Cells are edited
 * where they are: Priority and Task type from a menu, the others in place (Enter saves, Esc cancels). "Add new task"
 * at the bottom adds one. Bucket moves the task (with its subtasks) to another project.
 *
 * Which columns show is the person's choice (the Columns menu): the Planner set by default, plus any of the Gantt's task
 * fields (Closing note, Status, Percent, Note…), which are the same fields. A column's header sorts by it, filters it
 * or hides it, as in Notion. Due has a Postpone button, and shows how many times the task was postponed.
 */
import { Fragment, useRef, useState } from "react";
import { ArrowDown, ArrowUp, CheckCircle2, Circle, EyeOff, ListFilter, Maximize2, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { formatYmd } from "@/domain/dates";
import { effectivePriority, isOverdue, isTaskDone, PRIORITIES, TASK_LIMITS, TASK_STATUS_LABELS, TASK_STATUS_TONE, TASK_TYPES } from "@/domain/gantt";
import type { Task, Ymd } from "@/domain/types";
import type { GanttProjectDTO } from "@/server/queries";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { COLUMN_BY_KEY, type ColKey } from "@/components/gantt/columns";
import { CellEditor } from "@/components/gantt/editors";
import { ProjectPicker } from "./project-picker";
import { initials, PRIORITY_DOT, ROLLED_UP_HINT, TASK_TYPE_STYLE } from "./board-model";
import { PostponeButton } from "./postpone";
import { GRID_COLUMNS, isActive, modifiedDay, sortHint, type FieldKey, type GridColDef, type GridColKey, type SortDir, type TaskFilter, type TaskSort } from "./task-fields";
import { PostponedBadge } from "./task-log";

type CellKey = "item" | Exclude<GridColKey, "bucket" | "priority" | "taskType" | "postponed" | "lastModified">;
/** Cells of a task with subtasks that come from the subtasks (as on the Gantt). */
const ROLLED_UP: ReadonlySet<CellKey> = new Set<CellKey>(["start", "target", "percent"]);

const LONG_TEXT: ReadonlySet<GridColKey> = new Set<GridColKey>(["progress", "closingNote", "note"]);

export interface TaskGridProps {
  rows: Task[];
  today: Ymd;
  people: string[];
  projectById: Map<string, GanttProjectDTO>;
  bucketProjects: GanttProjectDTO[];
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
  timeZone: string;
  sorts: readonly TaskSort[];
  filters: readonly TaskFilter[];
  /** Sort by this field only; null stops sorting by it. */
  onSort: (field: FieldKey, dir: SortDir | null) => void;
  /** Opens the filter of a field (added when there is none). */
  onFilter: (field: FieldKey) => void;
  onHide: (key: GridColKey) => void;
  onPostpone: (taskId: string, target: Ymd, reason: string) => void;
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
        <div role="row" className="sticky top-0 z-10 grid h-10 items-stretch border-b bg-background text-[13px] text-foreground/80" style={{ gridTemplateColumns: props.template }}>
          <span role="columnheader" aria-label="Number" />
          <span role="columnheader" aria-label="Complete" />
          <HeaderCell {...props} field="item" label="Task name" />
          {cols.map((c) => (
            <HeaderCell key={c.key} {...props} field={c.key} label={c.label} title={c.title} hide={() => props.onHide(c.key)} />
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

/** A column's header: its name opens a menu to sort by it, filter it or hide it; arrows and a funnel show what is on. */
function HeaderCell({
  field,
  label,
  title,
  hide,
  sorts,
  filters,
  onSort,
  onFilter,
}: Pick<TaskGridProps, "sorts" | "filters" | "onSort" | "onFilter"> & { field: FieldKey; label: string; title?: string; hide?: () => void }) {
  // Opening the filter's form next: focus must not come back here first (that would close it).
  const toFilter = useRef(false);
  const at = sorts.findIndex((s) => s.field === field);
  const dir = at >= 0 ? sorts[at].dir : null;
  const filtered = filters.some((f) => f.field === field && isActive(f));
  const Arrow = dir === "desc" ? ArrowDown : ArrowUp;
  return (
    <div role="columnheader" aria-sort={dir === "asc" ? "ascending" : dir === "desc" ? "descending" : undefined} className="flex h-full min-w-0 items-stretch">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            title={title}
            className="flex w-full min-w-0 items-center gap-1 px-2 text-left outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-inset data-[state=open]:bg-muted/60"
          >
            <span className={cn("truncate", (dir || filtered) && "font-medium text-foreground")}>{label}</span>
            {dir ? (
              <span className="inline-flex shrink-0 items-center text-[10px] text-muted-foreground tabular-nums">
                <Arrow className="size-3" aria-hidden />
                {sorts.length > 1 ? at + 1 : null}
              </span>
            ) : null}
            {filtered ? <ListFilter className="size-3 shrink-0 text-muted-foreground" aria-label="Filtered" /> : null}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className="w-64"
          onCloseAutoFocus={(e) => {
            if (toFilter.current) e.preventDefault();
            toFilter.current = false;
          }}
        >
          <DropdownMenuItem onSelect={() => onSort(field, "asc")} className="text-[13px]">
            <ArrowUp aria-hidden /> Sort ascending
            <span className="ml-auto text-[11px] text-muted-foreground">{sortHint(field, "asc")}</span>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => onSort(field, "desc")} className="text-[13px]">
            <ArrowDown aria-hidden /> Sort descending
            <span className="ml-auto text-[11px] text-muted-foreground">{sortHint(field, "desc")}</span>
          </DropdownMenuItem>
          {dir ? (
            <DropdownMenuItem onSelect={() => onSort(field, null)} className="text-[13px]">
              <X aria-hidden /> Remove sort
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={() => {
              toFilter.current = true;
              onFilter(field);
            }}
            className="text-[13px]"
          >
            <ListFilter aria-hidden /> Filter
          </DropdownMenuItem>
          {hide ? (
            <DropdownMenuItem onSelect={hide} className="text-[13px]">
              <EyeOff aria-hidden /> Hide column
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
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
          // Keys on a button in the cell (Open, Postpone) are for that button.
          if (e.target !== e.currentTarget) return;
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

  const date = (d: Ymd | null, cls?: string) => (d ? <span className={cn("whitespace-nowrap tabular-nums", cls)}>{formatYmd(d)}</span> : null);

  const text = (v: string) => (v ? <span className="truncate" title={v}>{v.split("\n")[0]}</span> : null);

  /** A column's cell (a plain call, not a component, so an open editor survives re-renders). */
  function cell(col: GridColDef): React.ReactNode {
    switch (col.key) {
      case "bucket":
        return (
          <div role="cell" className="flex min-w-0 items-stretch">
            <ProjectPicker projects={props.bucketProjects} value={t.projectId} onPick={(v) => props.onMoveProject(t.id, v)} label={`Bucket of "${t.item}"`}>
              {project?.code}
            </ProjectPicker>
          </div>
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
            {date(modifiedDay(t, props.timeZone))}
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
        return editable(
          "target",
          <>
            {date(t.target, late ? "font-medium text-[var(--state-b-fg)]" : undefined)}
            <span className="ml-auto flex shrink-0 items-center pl-1">
              {t.target && !done && !summary ? (
                <PostponeButton
                  task={t}
                  today={props.today}
                  summary={summary}
                  onPostpone={(target, reason) => props.onPostpone(t.id, target, reason)}
                  variant="icon"
                  className="hidden group-focus-within:inline-flex group-hover:inline-flex data-[state=open]:inline-flex"
                />
              ) : null}
              <PostponedBadge n={t.postponed} inGrid />
            </span>
          </>,
          { label: col.label },
        );
      case "postponed":
        return (
          <div role="cell" className={cn("flex min-w-0 items-center px-2 tabular-nums", t.postponed === 0 && "text-muted-foreground")}>
            {t.postponed}
          </div>
        );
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
        <DropdownMenuContent align="start" className="w-40">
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
  const startProject = () =>
    props.defaultProject && props.bucketProjects.some((p) => p.id === props.defaultProject) ? props.defaultProject : (props.bucketProjects[0]?.id ?? "");
  const [projectId, setProjectId] = useState<string>(startProject);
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
    <ProjectPicker projects={props.bucketProjects} value={projectId || null} onPick={setProjectId} label="Bucket (project) of the new task" field className="h-7 border-0 px-2 text-xs shadow-none">
      {props.bucketProjects.find((p) => p.id === projectId)?.code}
    </ProjectPicker>
  );
  if (!open) {
    return (
      <div role="row" className="grid h-11 items-center border-b" style={{ gridTemplateColumns: props.template }}>
        <span />
        <button
          type="button"
          onClick={() => {
            // The filters (and so the bucket new tasks go to) may have changed since.
            setProjectId(startProject());
            setOpen(true);
          }}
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
