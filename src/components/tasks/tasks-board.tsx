"use client";

/**
 * Tasks: the tasks (issue type Task) of every project, as a Grid (Microsoft Planner style, the default: see grid-view.tsx) or as a
 * Board (Microsoft Planner style). On the board, columns are the progress
 * (Not started, In progress, On hold, Completed), the task type, the person or the project; drag a card to another
 * column to change it, tick its circle to complete it, click it for the details. Tasks are the same rows as on the
 * Gantt (Notion database Tasks), so a change here shows there too.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useStore } from "zustand";
import { DndContext, DragOverlay, PointerSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent, type DragStartEvent } from "@dnd-kit/core";
import { toast } from "sonner";
import { Calendar, CheckCircle2, ChevronDown, ChevronRight, Circle, Columns3, FileText, Grid3x3, Kanban, Loader2, Plus, RefreshCw, Search, Trash2, X } from "lucide-react";
import { formatYmd } from "@/domain/dates";
import { quickFields, type QuickTask } from "@/domain/quickAdd";
import { buildTaskForest, DEFAULT_TASK_TYPE, effectivePriority, isOverdue, PRIORITIES, isTaskDone, rollupForest, TASK_ISSUE_TYPE, TASK_LIMITS, TASK_STATUS_LABELS, TASK_STATUS_TONE, TASK_TYPES } from "@/domain/gantt";
import { TASK_STATUSES, type Task, type TaskStatus, type Ymd } from "@/domain/types";
import type { GanttData, GanttProjectDTO } from "@/server/queries";
import { cn } from "@/lib/utils";
import { useHotkeys } from "@/lib/hotkeys";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { DateField } from "@/components/fields/value-editor";
import { EmptyState } from "@/components/common/empty-state";
import { PageHeader } from "@/components/shell/page-header";
import { createGanttApi, type GanttApi } from "@/components/gantt/api";
import { SuggestInput } from "@/components/gantt/editors";
import { createGanttStore } from "@/components/gantt/store";
import { newOpId } from "@/lib/write-queue";
import {
  boardTasks,
  buildColumns,
  dropPatch,
  GROUP_BY_LABELS,
  GROUP_BYS,
  initials,
  NO_FILTERS,
  gridRows,
  PRIORITY_DOT,
  ROLLED_UP_HINT,
  TASK_TYPE_STYLE,
  type BoardColumn,
  type BoardFilters,
  type GroupBy,
} from "./board-model";
import { FilterBar, SortButton } from "./filter-bar";
import { CategoryLabel, QUICK_PLACEHOLDER, submitQuick, TaskGrid } from "./grid-view";
import { postponedText, PostponeButton } from "./postpone";
import { ProjectPicker } from "./project-picker";
import { QuickInput, useQuickTask, type QuickSource } from "./quick-input";
import {
  DEFAULT_GRID_COLUMNS,
  distinct,
  GRID_COLUMNS,
  isActive,
  isGridColKey,
  newFilter,
  newTaskDefaults,
  optionsOf,
  readFilters,
  readSorts,
  taskComparator,
  type FieldKey,
  type GridColKey,
  type TaskSort,
} from "./task-fields";
import { DueLog, PostponedBadge, ProgressLog, useTaskLog } from "./task-log";

const PREFS_KEY = "gpm.tasks.board.v1";

const STALE_MS = 60_000;

export type TasksView = "grid" | "board";

interface BoardPrefs {
  /** Board columns. */
  groupBy: GroupBy;
  filters: BoardFilters;
  /** In order, the first one first ([] = the view's own order). */
  sorts: TaskSort[];
  /** Columns whose completed tasks are shown. */
  openDone: string[];
  /** Project of the last task added (the default for the next one). */
  lastProject: string | null;
  /** Grid columns shown, in any order (Task name always is). */
  gridColumns: GridColKey[];
  /** False in preferences saved before tasks had a category: that column is then shown once. */
  categoryKnown: boolean;
}

const DEFAULT_BOARD_PREFS: BoardPrefs = {
  groupBy: "status",
  filters: NO_FILTERS,
  sorts: [],
  openDone: [],
  lastProject: null,
  gridColumns: [...DEFAULT_GRID_COLUMNS],
  categoryKnown: true,
};

function readPrefs(): BoardPrefs {
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_BOARD_PREFS;
    const v = JSON.parse(raw) as Partial<BoardPrefs>;
    const strings = (x: unknown) => (Array.isArray(x) ? x.filter((s): s is string => typeof s === "string").slice(0, 500) : []);
    const f = (v.filters ?? {}) as Partial<BoardFilters>;
    return {
      groupBy: (GROUP_BYS as readonly unknown[]).includes(v.groupBy) ? (v.groupBy as GroupBy) : "status",
      filters: {
        search: "",
        rules: readFilters(f),
        match: f.match === "any" ? "any" : "all",
        lateOnly: f.lateOnly === true,
      },
      sorts: readSorts(v.sorts),
      openDone: strings(v.openDone),
      lastProject: typeof v.lastProject === "string" ? v.lastProject : null,
      gridColumns: Array.isArray(v.gridColumns)
        ? [...new Set([...v.gridColumns.filter(isGridColKey), ...(v.categoryKnown === true ? [] : (["category"] as const))])]
        : [...DEFAULT_GRID_COLUMNS],
      categoryKnown: true,
    };
  } catch {
    return DEFAULT_BOARD_PREFS;
  }
}

function dueText(ymd: Ymd, time: string, today: Ymd): string {
  const day = ymd === today ? "Today" : formatYmd(ymd).replace(/ \d{4}$/, ymd.slice(0, 4) === today.slice(0, 4) ? "" : ` ${ymd.slice(0, 4)}`);
  return time ? `${day} ${time}` : day;
}

export function TasksBoard({ data, displayName, initialView = "grid" }: { data: GanttData; displayName: string; initialView?: TasksView }) {
  const [view, setView] = useState<TasksView>(initialView);
  const [store] = useState(() => createGanttStore(data.tasks, data.readAt));
  const tasks = useStore(store, (s) => s.tasks);
  const [meta, setMeta] = useState(() => ({ projects: data.projects, people: data.people, today: data.today }));
  const todayRef = useRef(meta.today);
  todayRef.current = meta.today;
  const [api] = useState(() => createGanttApi({ store, today: () => todayRef.current, actor: displayName }));
  const saving = useSyncExternalStore(api.subscribePending, api.pending, () => 0);
  const [prefs, setPrefs] = useState<BoardPrefs>(DEFAULT_BOARD_PREFS);
  const [loaded, setLoaded] = useState(false);
  const [search, setSearch] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [openFilter, setOpenFilter] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [addSignal, setAddSignal] = useState(0);
  const [reloading, setReloading] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setPrefs(readPrefs());
    setLoaded(true);
  }, []);
  // Saved only once read, so the defaults of the first render never overwrite them.
  useEffect(() => {
    if (!loaded) return;
    try {
      window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch {
      /* private mode */
    }
  }, [prefs, loaded]);

  const update = useCallback((p: Partial<BoardPrefs>) => setPrefs((x) => ({ ...x, ...p })), []);
  const setFilters = (f: Partial<BoardFilters>) => update({ filters: { ...prefs.filters, ...f } });

  const reload = useCallback(async () => {
    setReloading(true);
    const d = await api.reload();
    setReloading(false);
    if (d) setMeta({ projects: d.projects, people: d.people, today: d.today });
  }, [api]);

  useEffect(() => {
    let last = Date.now();
    const onVisible = () => {
      if (document.visibilityState !== "visible" || Date.now() - last < STALE_MS) return;
      last = Date.now();
      void reload();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [reload]);

  useEffect(() => {
    if (!saving) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [saving]);

  useHotkeys({
    "/": (e) => {
      if (document.querySelector("[role='dialog'][data-state='open']")) return;
      e.preventDefault();
      searchRef.current?.focus();
    },
    // As in Todoist.
    q: (e) => {
      if (document.querySelector("[role='dialog'][data-state='open']")) return;
      e.preventDefault();
      if (view === "grid") setAddSignal((n) => n + 1);
      else setAdding(columns[0]?.key ?? null);
    },
  });

  // A task with subtasks (on the Gantt) shows its start, due date and percent as rolled up from them, read-only.
  const { taskList, summaryIds } = useMemo(() => {
    const all = Object.values(tasks);
    const rollups = rollupForest(buildTaskForest(all));
    const ids = new Set<string>();
    const list = all.map((t) => {
      const r = rollups.get(t.id);
      if (!r) return t;
      ids.add(t.id);
      return { ...t, start: r.start, target: r.target, targetTime: "", percent: r.percent };
    });
    return { taskList: list, summaryIds: ids as ReadonlySet<string> };
  }, [tasks]);
  const filters = useMemo(() => ({ ...prefs.filters, search }), [prefs.filters, search]);
  const projectById = useMemo(() => new Map(meta.projects.map((p) => [p.id, p])), [meta.projects]);
  const fieldCtx = useMemo(() => ({ today: meta.today, timeZone: data.timeZone, projectById }), [meta.today, data.timeZone, projectById]);
  const shown = useMemo(() => boardTasks(taskList, filters, fieldCtx), [taskList, filters, fieldCtx]);
  const allTasks = useMemo(() => boardTasks(taskList, NO_FILTERS, fieldCtx), [taskList, fieldCtx]);
  const groupBy = prefs.groupBy;
  const compare = useMemo(() => (prefs.sorts.length ? taskComparator(prefs.sorts, fieldCtx) : null), [prefs.sorts, fieldCtx]);
  const rows = useMemo(() => gridRows(shown, compare), [shown, compare]);
  const columns = useMemo(() => buildColumns(shown, groupBy, meta.projects, compare), [shown, groupBy, meta.projects, compare]);
  const people = useMemo(() => {
    const m = new Map<string, string>();
    for (const n of [...meta.people, ...taskList.map((t) => t.actionBy)]) {
      const v = n.trim();
      if (v && !m.has(v.toLowerCase())) m.set(v.toLowerCase(), v);
    }
    return [...m.values()].sort((a, b) => a.localeCompare(b, "en-GB", { sensitivity: "base" }));
  }, [meta.people, taskList]);
  const inUse = useMemo(() => ({ section: distinct(taskList.map((t) => t.section)), category: distinct(taskList.map((t) => t.category)) }), [taskList]);
  const quick = useMemo<QuickSource>(() => {
    const byProject = new Map<string, string[]>();
    for (const t of taskList) if (t.section) byProject.set(t.projectId, [...(byProject.get(t.projectId) ?? []), t.section]);
    const sections = Object.fromEntries([...byProject].map(([id, names]) => [id, distinct(names)]));
    return { today: meta.today, timeZone: data.timeZone, projects: meta.projects, categories: inUse.category, sections };
  }, [meta.today, data.timeZone, meta.projects, inUse, taskList]);
  /** Buckets to pick: every project that is not archived (a closed project can still have tasks to do). */
  const bucketProjects = meta.projects;
  const late = useMemo(() => allTasks.filter((t) => isOverdue(t, meta.today)).length, [allTasks, meta.today]);

  const openTask = openId ? taskList.find((t) => t.id === openId) : undefined;
  const dragTask = dragId ? tasks[dragId] : undefined;

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  function onDragStart(e: DragStartEvent) {
    setDragId(String(e.active.id));
  }

  function onDragEnd(e: DragEndEvent) {
    setDragId(null);
    const t = tasks[String(e.active.id)];
    const col = columns.find((c) => c.key === e.over?.id);
    if (!t || !col) return;
    if (!col.patch) {
      if (col.projectId && col.projectId !== t.projectId) api.moveTaskToProject(t.id, col.projectId);
      return;
    }
    const patch = dropPatch(t, col);
    if (patch) api.updateTask(t.id, patch);
  }

  function toggleDone(t: Task) {
    api.updateTask(t.id, { status: isTaskDone(t.status) ? "OPEN" : "CLOSED" });
  }

  const optionsFor = (field: FieldKey) => optionsOf(field, meta.projects, people, inUse);

  /** Adds a filter on a field and opens it. */
  function addFilter(field: FieldKey) {
    const f = newFilter(field, newOpId());
    setFilters({ rules: [...prefs.filters.rules, f] });
    setOpenFilter(f.id);
  }

  /** What a task added now starts with, so that the filters show it. */
  const defaults = newTaskDefaults(prefs.filters.rules, prefs.filters.match, people, inUse);
  const defaultProject = defaults.projectId ?? prefs.lastProject;

  function addTask(col: BoardColumn, q: QuickTask, projectId: string) {
    // What is typed counts more than the column and the filters it is added under. Start stays empty unless typed.
    const fields: Record<string, unknown> = {
      issueType: TASK_ISSUE_TYPE,
      taskType: DEFAULT_TASK_TYPE,
      start: null,
      ...defaults.fields,
      ...(col.patch ?? {}),
      ...quickFields(q),
    };
    if (fields.status === "CLOSED") delete fields.status;
    const id = api.createTask({ projectId, parentId: null, fields });
    if (!id) return id;
    if (!col.projectId) update({ lastProject: projectId });
    const added = store.getState().tasks[id];
    if (added && boardTasks([added], filters, fieldCtx).length === 0) toast.success("Task added", { description: "The search or filters on this page hide it." });
    return id;
  }

  /** A name was edited: what was recognised in it fills in the other fields. */
  function renameTask(t: Task, q: QuickTask) {
    const { item, ...fields } = quickFields(q);
    // Only "friday" or "@email" typed over the name: the name stays.
    const named = item !== "" || !q.matches.length;
    if (named ? item !== t.item || q.matches.length : true) api.updateTask(t.id, named ? { item, ...fields } : fields);
    if (q.projectId && q.projectId !== t.projectId) api.moveTaskToProject(t.id, q.projectId);
  }

  const filtered = search.trim() !== "" || prefs.filters.lateOnly || prefs.filters.rules.some(isActive);
  /** Reset puts the bar back as it was at first: also filters added but not filled in, and the sorts. */
  const canReset = filtered || prefs.filters.rules.length > NO_FILTERS.rules.length || prefs.sorts.length > 0;

  function switchView(v: TasksView) {
    setView(v);
    const url = new URL(window.location.href);
    if (v === "board") url.searchParams.set("view", "board");
    else url.searchParams.delete("view");
    window.history.replaceState(window.history.state, "", url.pathname + url.search);
  }


  return (
    <main className="flex h-svh min-h-0 flex-col">
      <PageHeader
        title="Tasks"
        tabs={
          <div role="tablist" aria-label="View" className="inline-flex shrink-0 rounded-md border p-0.5">
            {(
              [
                ["grid", "Grid", Grid3x3],
                ["board", "Board", Kanban],
              ] as const
            ).map(([v, label, Icon]) => (
              <button
                key={v}
                type="button"
                role="tab"
                aria-selected={view === v}
                onClick={() => switchView(v)}
                className={cn(
                  "inline-flex h-6 items-center gap-1 rounded px-2 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                  view === v ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon className="size-3.5" aria-hidden />
                {label}
              </button>
            ))}
          </div>
        }
        description={
          view === "grid"
            ? "Follow ups, actions and info of every project. Click a cell to change it (Bucket moves the task to another project), a column name to sort or filter by it, the circle to complete a task."
            : "Follow ups, actions and info of every project. Drag a card to another column, tick the circle to complete it, click it for details."
        }
        actions={
          <>
            <span className="text-xs text-muted-foreground" aria-live="polite">
              {saving ? (
                <span className="inline-flex items-center gap-1">
                  <Loader2 className="size-3 animate-spin" aria-hidden /> Saving…
                </span>
              ) : null}
            </span>
            <Button variant="outline" size="sm" onClick={() => void reload()} disabled={reloading} title="Load the latest from Notion">
              <RefreshCw className={cn(reloading && "animate-spin")} aria-hidden /> Refresh
            </Button>
          </>
        }
      />

      <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2">
        <div className="relative w-56 max-w-full">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            ref={searchRef}
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setSearch("");
            }}
            placeholder="Search tasks"
            aria-label="Search tasks"
            className="h-8 pl-8"
          />
        </div>
        <FilterBar
          filters={prefs.filters.rules}
          match={prefs.filters.match}
          today={meta.today}
          openId={openFilter}
          onOpenId={setOpenFilter}
          optionsFor={optionsFor}
          onChange={(f) => setFilters({ rules: prefs.filters.rules.map((x) => (x.id === f.id ? f : x)) })}
          onRemove={(id) => setFilters({ rules: prefs.filters.rules.filter((x) => x.id !== id) })}
          onAdd={addFilter}
          onMatch={(match) => setFilters({ match })}
        />
        <button
          type="button"
          aria-pressed={prefs.filters.lateOnly}
          onClick={() => setFilters({ lateOnly: !prefs.filters.lateOnly })}
          className={cn(
            "inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-xs transition-colors",
            prefs.filters.lateOnly ? "border-foreground/25 bg-accent font-medium" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
          )}
        >
          Late
          {late ? <span className="rounded-full bg-[var(--state-b-solid)] px-1.5 text-[10px] font-semibold text-white tabular-nums">{late}</span> : null}
        </button>
        <SortButton sorts={prefs.sorts} onChange={(sorts) => update({ sorts })} />
        {canReset ? (
          <Button
            variant="ghost"
            size="sm"
            className="h-7 text-xs text-muted-foreground"
            onClick={() => {
              setSearch("");
              update({ filters: NO_FILTERS, sorts: [] });
            }}
          >
            <X aria-hidden /> Reset
          </Button>
        ) : null}
        <div className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
          <span className="tabular-nums">
            {shown.length}
            {filtered ? ` of ${allTasks.length}` : ""} {allTasks.length === 1 ? "task" : "tasks"}
          </span>
          {view === "grid" ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="sm" className="h-7 text-xs">
                  <Columns3 aria-hidden /> Columns
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuLabel className="text-xs text-muted-foreground">Show columns</DropdownMenuLabel>
                {GRID_COLUMNS.map((c) => (
                  <DropdownMenuCheckboxItem
                    key={c.key}
                    checked={prefs.gridColumns.includes(c.key)}
                    onSelect={(e) => e.preventDefault()}
                    onCheckedChange={(on) =>
                      update({ gridColumns: on ? [...prefs.gridColumns, c.key] : prefs.gridColumns.filter((k) => k !== c.key) })
                    }
                  >
                    {c.menuLabel ?? c.label}
                  </DropdownMenuCheckboxItem>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => update({ gridColumns: [...DEFAULT_GRID_COLUMNS] })}>Reset to default</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
          {view === "board" ? (
            <>
          <span>Group by</span>
          <Select value={groupBy} onValueChange={(v) => update({ groupBy: v as GroupBy })}>
            <SelectTrigger size="sm" className="h-7 w-36 text-xs" aria-label="Group by">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {GROUP_BYS.map((g) => (
                <SelectItem key={g} value={g}>
                  {GROUP_BY_LABELS[g]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
            </>
          ) : null}
        </div>
      </div>

      {meta.projects.length === 0 ? (
        <EmptyState className="flex-1" title="No projects yet">
          Tasks belong to a project. Create a project first, then add its tasks here.
        </EmptyState>
      ) : view === "grid" ? (
        <TaskGrid
          rows={rows}
          today={meta.today}
          people={people}
          projectById={projectById}
          bucketProjects={bucketProjects}
          defaultProject={defaultProject}
          onAdd={(q, projectId) => addTask({ key: "grid", label: "Tasks", patch: null, tasks: [], done: [] }, q, projectId)}
          quick={quick}
          addSignal={addSignal}
          onChange={(id, patch) => api.updateTask(id, patch)}
          onRename={(id, q) => tasks[id] && renameTask(tasks[id], q)}
          onOpen={setOpenId}
          summaryIds={summaryIds}
          onMoveProject={(id, projectId) => api.moveTaskToProject(id, projectId)}
          shown={prefs.gridColumns}
          timeZone={data.timeZone}
          sorts={prefs.sorts}
          filters={prefs.filters.rules}
          onSort={(field, dir) => update({ sorts: dir ? [{ field, dir }] : prefs.sorts.filter((s) => s.field !== field) })}
          onFilter={(field) => {
            const mine = prefs.filters.rules.find((f) => f.field === field);
            if (mine) setOpenFilter(mine.id);
            else addFilter(field);
          }}
          onHide={(key) => update({ gridColumns: prefs.gridColumns.filter((k) => k !== key) })}
          onPostpone={(id, target, reason) => {
            const t = tasks[id];
            // The row may move or leave the list (sorts, filters), so say what happened.
            if (t && api.postponeTask(id, target, reason)) toast.success(`Postponed to ${formatYmd(target)}`, { description: `${t.item} · ${postponedText(t.postponed + 1).toLowerCase()}` });
          }}
        />
      ) : (
        <DndContext sensors={sensors} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={() => setDragId(null)}>
          <div className="flex min-h-0 flex-1 gap-3 overflow-x-auto bg-muted/30 p-4" role="list" aria-label="Task board">
            {columns.map((col) => (
              <Column
                key={col.key}
                col={col}
                groupBy={prefs.groupBy}
                today={meta.today}
                projectById={projectById}
                bucketProjects={bucketProjects}
                defaultProject={defaultProject}
                adding={adding === col.key}
                onAddOpen={(on) => setAdding(on ? col.key : null)}
                onAdd={(q, projectId) => addTask(col, q, projectId)}
                quick={quick}
                showDone={prefs.openDone.includes(col.key)}
                onToggleDone={() =>
                  update({ openDone: prefs.openDone.includes(col.key) ? prefs.openDone.filter((k) => k !== col.key) : [...prefs.openDone, col.key] })
                }
                onOpen={setOpenId}
                onComplete={toggleDone}
                dragging={dragId}
              />
            ))}
          </div>
          <DragOverlay dropAnimation={null}>
            {dragTask ? (
              <Card task={dragTask} project={projectById.get(dragTask.projectId)} today={meta.today} showProject={prefs.groupBy !== "project"} overlay />
            ) : null}
          </DragOverlay>
        </DndContext>
      )}

      <TaskDialog
        task={openTask}
        project={openTask ? projectById.get(openTask.projectId) : undefined}
        today={meta.today}
        people={people}
        summary={openTask ? summaryIds.has(openTask.id) : false}
        bucketProjects={bucketProjects}
        onMoveProject={(projectId) => openTask && api.moveTaskToProject(openTask.id, projectId)}
        onClose={() => setOpenId(null)}
        onChange={(patch) => openTask && api.updateTask(openTask.id, patch)}
        onRename={(q) => openTask && renameTask(tasks[openTask.id] ?? openTask, q)}
        quick={quick}
        api={api}
        timeZone={data.timeZone}
        displayName={displayName}
        onDelete={() => {
          if (!openTask) return;
          api.archiveTask(openTask.id, { wbs: "" });
          setOpenId(null);
        }}
      />
    </main>
  );
}

// ---------------------------------------------------------------------------
// Column
// ---------------------------------------------------------------------------

function Column(props: {
  col: BoardColumn;
  groupBy: GroupBy;
  today: Ymd;
  projectById: Map<string, GanttProjectDTO>;
  bucketProjects: GanttProjectDTO[];
  defaultProject: string | null;
  adding: boolean;
  onAddOpen: (on: boolean) => void;
  onAdd: (task: QuickTask, projectId: string) => string | null;
  quick: QuickSource;
  showDone: boolean;
  onToggleDone: () => void;
  onOpen: (id: string) => void;
  onComplete: (t: Task) => void;
  dragging: string | null;
}) {
  const { col } = props;
  const { setNodeRef, isOver } = useDroppable({ id: col.key });
  const canDrop = Boolean(col.patch) && props.dragging !== null;
  const count = col.tasks.length + col.done.length;
  const card = (t: Task) => (
    <DraggableCard
      key={t.id}
      task={t}
      project={props.projectById.get(t.projectId)}
      today={props.today}
      showProject={props.groupBy !== "project"}
      onOpen={() => props.onOpen(t.id)}
      onComplete={() => props.onComplete(t)}
    />
  );
  return (
    <section role="listitem" aria-label={col.label} className="flex w-72 shrink-0 flex-col">
      <header className="mb-2 flex items-center gap-2 px-1">
        <h2 className="min-w-0 truncate text-sm font-semibold" title={col.label}>
          {col.label}
        </h2>
        <span className="text-xs text-muted-foreground tabular-nums">{count}</span>
      </header>
      {props.adding ? (
        <AddCard
          bucketProjects={props.bucketProjects}
          fixedProject={col.projectId ? props.projectById.get(col.projectId) : undefined}
          defaultProject={props.defaultProject}
          onAdd={props.onAdd}
          quick={props.quick}
          onClose={() => props.onAddOpen(false)}
        />
      ) : (
        <button
          type="button"
          onClick={() => props.onAddOpen(true)}
          className="mb-2 flex h-8 items-center gap-1.5 rounded-md px-2 text-sm text-muted-foreground hover:bg-background hover:text-foreground"
        >
          <Plus className="size-4" aria-hidden /> Add task
        </button>
      )}
      <div
        ref={setNodeRef}
        className={cn(
          "flex min-h-24 flex-1 flex-col gap-2 overflow-y-auto rounded-lg p-1 transition-colors",
          canDrop && "bg-muted/60",
          canDrop && isOver && "bg-primary/10 ring-2 ring-primary/40",
        )}
      >
        {col.tasks.map(card)}
        {col.done.length ? (
          <>
            <button
              type="button"
              onClick={props.onToggleDone}
              aria-expanded={props.showDone}
              className="mt-1 flex items-center gap-1 self-start rounded px-1 text-xs font-medium text-muted-foreground hover:text-foreground"
            >
              {props.showDone ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
              Completed tasks {col.done.length}
            </button>
            {props.showDone ? col.done.map(card) : null}
          </>
        ) : null}
      </div>
    </section>
  );
}

function AddCard(props: {
  bucketProjects: GanttProjectDTO[];
  fixedProject?: GanttProjectDTO;
  defaultProject: string | null;
  onAdd: (task: QuickTask, projectId: string) => string | null;
  quick: QuickSource;
  onClose: () => void;
}) {
  const q = useQuickTask(props.quick);
  const [picked, setPicked] = useState<string>(() => {
    if (props.fixedProject) return props.fixedProject.id;
    if (props.defaultProject && props.bucketProjects.some((p) => p.id === props.defaultProject)) return props.defaultProject;
    return props.bucketProjects[0]?.id ?? "";
  });
  const ref = useRef<HTMLInputElement>(null);
  const projectId = q.task.projectId ?? picked;
  const submit = () => {
    submitQuick(q, projectId, props.onAdd);
    ref.current?.focus();
  };
  return (
    <div className="mb-2 space-y-2 rounded-lg border bg-background p-2 shadow-sm">
      <QuickInput
        q={q}
        inputRef={ref}
        autoFocus
        inline
        onEnter={submit}
        onEscape={props.onClose}
        placeholder={QUICK_PLACEHOLDER}
        label="Task name"
        textClassName="px-2.5 text-sm"
        boxClassName={FIELD_BOX}
      />
      {props.fixedProject ? null : (
        <ProjectPicker
          projects={props.bucketProjects}
          value={projectId || null}
          onPick={(id) => {
            const typed = q.task.matches.find((m) => m.kind === "project");
            if (typed) q.dismiss(typed);
            setPicked(id);
          }}
          label="Project of the new task"
          field
          className="text-xs"
        />
      )}
      <div className="flex gap-2">
        <Button size="sm" className="h-7 flex-1" onClick={submit} disabled={!q.task.item}>
          Add task
        </Button>
        <Button size="sm" variant="ghost" className="h-7" onClick={props.onClose}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Card
// ---------------------------------------------------------------------------

function DraggableCard(props: { task: Task; project?: GanttProjectDTO; today: Ymd; showProject: boolean; onOpen: () => void; onComplete: () => void }) {
  const { listeners, setNodeRef, isDragging } = useDraggable({ id: props.task.id });
  return (
    <div ref={setNodeRef} {...listeners} className={cn("outline-none", isDragging && "opacity-30")}>
      <Card {...props} />
    </div>
  );
}

function Card({
  task: t,
  project,
  today,
  showProject,
  onOpen,
  onComplete,
  overlay,
}: {
  task: Task;
  project?: GanttProjectDTO;
  today: Ymd;
  showProject: boolean;
  onOpen?: () => void;
  onComplete?: () => void;
  overlay?: boolean;
}) {
  const done = isTaskDone(t.status);
  const late = isOverdue(t, today);
  const style = TASK_TYPE_STYLE[t.taskType];
  return (
    <article
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === "Enter" && onOpen) {
          e.preventDefault();
          onOpen();
        }
      }}
      tabIndex={overlay ? -1 : 0}
      aria-label={t.item}
      className={cn(
        "group relative cursor-pointer overflow-hidden rounded-lg border bg-card p-3 text-card-foreground shadow-xs transition-shadow hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
        overlay && "rotate-2 shadow-lg",
      )}
    >
      {style ? <span className={cn("absolute inset-x-0 top-0 h-1", style.bar)} aria-hidden /> : null}
      {t.taskType || t.category ? (
        <div className="mb-1.5 flex flex-wrap items-center gap-1">
          {t.taskType ? <span className={cn("inline-block rounded px-1.5 py-0.5 text-[11px] leading-4 font-medium", style?.chip ?? "bg-muted")}>{t.taskType}</span> : null}
          {t.category ? <CategoryLabel category={t.category} /> : null}
        </div>
      ) : null}
      <div className="flex items-start gap-2">
        <button
          type="button"
          aria-label={done ? `Mark "${t.item}" not complete` : `Complete "${t.item}"`}
          title={done ? "Mark not complete" : "Complete"}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onComplete?.();
          }}
          className="mt-0.5 shrink-0 rounded-full text-muted-foreground hover:text-[var(--state-d-solid)]"
        >
          {done ? <CheckCircle2 className="size-4 text-[var(--state-d-solid)]" /> : <Circle className="size-4" />}
        </button>
        <span className={cn("min-w-0 flex-1 text-sm leading-snug break-words", done && "text-muted-foreground line-through")}>{t.item}</span>
      </div>
      {t.percent > 0 && !done ? (
        <div className="mt-2 h-1 overflow-hidden rounded-full bg-muted" title={`${t.percent} % done`}>
          <div className="h-full bg-[var(--state-ip-solid)]" style={{ width: `${t.percent}%` }} />
        </div>
      ) : null}
      <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs whitespace-nowrap text-muted-foreground">
        {t.priority === "Urgent" || t.priority === "Important" ? (
          <span className="inline-flex items-center gap-1" title={`Priority: ${t.priority}`}>
            <span className={cn("inline-flex size-3.5 items-center justify-center rounded-full text-[9px] leading-none font-bold text-white", PRIORITY_DOT[t.priority])} aria-hidden>
              !
            </span>
            {t.priority}
          </span>
        ) : null}
        {t.target ? (
          <span
            className={cn("inline-flex items-center gap-1 rounded px-1", late && "bg-[var(--state-b-solid)] font-medium text-white")}
            title={`${late ? "Late: due" : "Due"} ${formatYmd(t.target)}${t.targetTime ? `, ${t.targetTime}` : ""}`}
          >
            <Calendar className="size-3" aria-hidden />
            {dueText(t.target, t.targetTime, today)}
          </span>
        ) : null}
        <PostponedBadge n={t.postponed} />
        {t.status === "ON_HOLD" || t.status === "IN_PROGRESS" ? (
          <span className={cn("inline-flex items-center gap-1", `state-${TASK_STATUS_TONE[t.status]}`)} title={TASK_STATUS_LABELS[t.status]}>
            <span className="size-2 rounded-full" style={{ background: "var(--s-solid)" }} aria-hidden />
            {TASK_STATUS_LABELS[t.status]}
          </span>
        ) : null}
        {t.note || t.progress ? <FileText className="size-3.5" aria-label="Has notes" /> : null}
        {(showProject && project) || t.section ? (
          <span className="truncate" title={project ? `${project.code} · ${project.name}${t.section ? ` / ${t.section}` : ""}` : t.section}>
            {[showProject ? project?.code : "", t.section].filter(Boolean).join(" / ")}
          </span>
        ) : null}
        <span
          className={cn(
            "ml-auto inline-flex size-6 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold",
            t.actionBy ? "bg-primary/10 text-primary" : "border border-dashed text-muted-foreground",
          )}
          title={t.actionBy || "Unassigned"}
        >
          {t.actionBy ? initials(t.actionBy) : ""}
        </span>
      </div>
    </article>
  );
}

// ---------------------------------------------------------------------------
// Details
// ---------------------------------------------------------------------------

function TextBox({
  label,
  value,
  multiline,
  max,
  placeholder,
  onCommit,
  className,
}: {
  label: string;
  value: string;
  multiline?: boolean;
  max: number;
  placeholder?: string;
  onCommit: (v: string) => void;
  className?: string;
}) {
  const [text, setText] = useState(value);
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(value);
  }, [value]);
  const commit = () => {
    if (text.trim() !== value.trim()) onCommit(text);
  };
  const common = {
    value: text,
    "aria-label": label,
    placeholder,
    maxLength: max,
    onFocus: () => {
      focused.current = true;
    },
    onBlur: () => {
      focused.current = false;
      commit();
    },
  };
  return multiline ? (
    <Textarea {...common} onChange={(e) => setText(e.target.value)} className={cn("min-h-20 text-sm", className)} />
  ) : (
    <Input
      {...common}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          (e.target as HTMLInputElement).blur();
        }
      }}
      className={className}
    />
  );
}

const FIELD_BOX = "h-8 rounded-md border border-input shadow-xs focus-within:border-ring focus-within:ring-[3px] focus-within:ring-ring/50";

/** The name on a task's card. Saved with Enter or when leaving the box. */
function NameBox({ task: t, summary, quick, onRename }: { task: Task; summary: boolean; quick: QuickSource; onRename: (q: QuickTask) => void }) {
  const q = useQuickTask(quick, { original: t.item, dates: !summary });
  const ref = useRef<HTMLInputElement>(null);
  const commit = () => {
    if (q.text.trim() !== t.item.trim()) {
      // An empty name is refused; the old one comes back.
      if (q.text.trim()) onRename(q.task);
      q.reset(q.task.item || t.item);
    }
  };
  return (
    <QuickInput
      q={q}
      inputRef={ref}
      inline
      label="Task name"
      onEnter={() => ref.current?.blur()}
      onBlur={commit}
      textClassName="px-3 text-base font-semibold"
      boxClassName={cn(FIELD_BOX, "h-10")}
    />
  );
}

/** Time of day on the due date. */
function TimeField({ value, disabled, title, onCommit }: { value: string; disabled: boolean; title?: string; onCommit: (v: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  return (
    <Input
      type="time"
      aria-label="Due time"
      title={title}
      value={text}
      disabled={disabled}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => text !== value && onCommit(text)}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
      }}
      className="h-8"
    />
  );
}

function Label({ children }: { children: React.ReactNode }) {
  return <div className="mb-1 text-xs text-muted-foreground">{children}</div>;
}

/** Postpone with its count and history, then Latest progress with its log. */
function TaskLogs({
  task: t,
  today,
  summary,
  api,
  ...look
}: {
  task: Task;
  today: Ymd;
  summary: boolean;
  api: GanttApi;
  timeZone: string;
  displayName: string;
}) {
  const state = useTaskLog(t, api);
  return (
    <>
      <DueLog task={t} state={state} timeZone={look.timeZone} displayName={look.displayName}>
        <PostponeButton task={t} today={today} summary={summary} onPostpone={(target, reason) => api.postponeTask(t.id, target, reason)} />
      </DueLog>
      <ProgressLog task={t} state={state} api={api} timeZone={look.timeZone} displayName={look.displayName} />
    </>
  );
}

function TaskDialog(props: {
  task: Task | undefined;
  project?: GanttProjectDTO;
  today: Ymd;
  people: string[];
  /** Has subtasks: start, due date and percent come from them. */
  summary: boolean;
  bucketProjects: GanttProjectDTO[];
  onMoveProject: (projectId: string) => void;
  onClose: () => void;
  onChange: (patch: Record<string, unknown>) => void;
  onRename: (q: QuickTask) => void;
  quick: QuickSource;
  onDelete: () => void;
  api: GanttApi;
  timeZone: string;
  displayName: string;
}) {
  const t = props.task;
  const set = props.onChange;
  return (
    <Dialog open={Boolean(t)} onOpenChange={(o) => (!o ? props.onClose() : undefined)}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-xl">
        {t ? (
          <>
            <DialogHeader>
              <DialogTitle className="sr-only">{t.item}</DialogTitle>
              <DialogDescription>{props.project ? `${props.project.code} · ${props.project.name}` : "Task"}</DialogDescription>
            </DialogHeader>
            <NameBox key={`${t.id}:${t.item}`} task={t} summary={props.summary} quick={props.quick} onRename={props.onRename} />

            <div>
              <Label>Bucket</Label>
              <ProjectPicker projects={props.bucketProjects} value={t.projectId} onPick={props.onMoveProject} label="Bucket" field />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Section</Label>
                <SuggestInput key={t.projectId} value={t.section} suggestions={props.quick.sections[t.projectId] ?? []} autoFocus={false} label="Section" placeholder="Part of the project" onCommit={(section) => set({ section })} />
              </div>
              <div>
                <Label>Category</Label>
                <SuggestInput value={t.category} suggestions={props.quick.categories} autoFocus={false} label="Category" placeholder="e.g. email, meeting" onCommit={(category) => set({ category })} />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-[auto_auto_1fr]">
              <div>
                <Label>Task type</Label>
                <div className="flex flex-wrap gap-1.5">
                  {TASK_TYPES.map((tt) => (
                    <button
                      key={tt}
                      type="button"
                      aria-pressed={t.taskType === tt}
                      onClick={() => set({ taskType: t.taskType === tt ? "" : tt })}
                      className={cn(
                        "rounded px-2 py-1 text-xs font-medium ring-offset-background transition",
                        TASK_TYPE_STYLE[tt].chip,
                        t.taskType === tt ? "ring-2 ring-foreground/60 ring-offset-1" : "opacity-60 hover:opacity-100",
                      )}
                    >
                      {tt}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <Label>Priority</Label>
                <Select value={effectivePriority(t.priority)} onValueChange={(v) => set({ priority: v })}>
                  <SelectTrigger size="sm" className="h-8 w-32" aria-label="Priority">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PRIORITIES.map((p) => (
                      <SelectItem key={p} value={p}>
                        <span className={cn("size-2 rounded-full", PRIORITY_DOT[p])} aria-hidden />
                        {p}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Assigned to</Label>
                <SuggestInput value={t.actionBy} suggestions={props.people} autoFocus={false} label="Assigned to" placeholder="Who does it" onCommit={(v) => set({ actionBy: v })} />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label>Progress</Label>
                <Select value={t.status} onValueChange={(v) => set({ status: v as TaskStatus })}>
                  <SelectTrigger size="sm" className="h-8 w-full" aria-label="Progress">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {TASK_STATUSES.map((s) => (
                      <SelectItem key={s} value={s}>
                        <span className={cn("size-2 rounded-full", `state-${TASK_STATUS_TONE[s]}`)} style={{ background: "var(--s-solid)" }} aria-hidden />
                        {TASK_STATUS_LABELS[s]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <DateField label="Start date" value={t.start ?? undefined} today={props.today} disabled={props.summary} onCommit={(d) => set({ start: d ?? null })} placeholder="e.g. today" />
              <DateField label="Due date" value={t.target ?? undefined} today={props.today} disabled={props.summary} onCommit={(d) => set({ target: d ?? null })} placeholder="e.g. +1w, 30/12" />
              <div>
                <Label>Due time</Label>
                <TimeField value={t.targetTime} disabled={props.summary || !t.target} title={t.target ? undefined : "Set a due date first"} onCommit={(targetTime) => set({ targetTime })} />
              </div>
            </div>
            {props.summary ? <p className="-mt-2 text-xs text-muted-foreground">{ROLLED_UP_HINT}: change the subtasks on the Gantt to move these.</p> : null}
            <TaskLogs key={t.id} {...props} task={t} />

            <div>
              <Label>Percent done: {t.percent} %</Label>
              <input
                type="range"
                min={0}
                max={100}
                step={10}
                defaultValue={t.percent}
                key={`${t.id}:${t.percent}`}
                aria-label="Percent done"
                disabled={props.summary}
                title={props.summary ? ROLLED_UP_HINT : undefined}
                onPointerUp={(e) => set({ percent: Number((e.target as HTMLInputElement).value) })}
                onKeyUp={(e) => set({ percent: Number((e.target as HTMLInputElement).value) })}
                className="w-full accent-[var(--state-ip-solid)]"
              />
            </div>

            <div>
              <Label>Notes</Label>
              <TextBox label="Notes" value={t.note} multiline max={TASK_LIMITS.note} onCommit={(v) => set({ note: v })} placeholder="Add a note" />
            </div>
            <div className="grid grid-cols-[10rem_1fr] gap-3">
              <DateField label="Close date" value={t.closeDate ?? undefined} today={props.today} onCommit={(d) => set({ closeDate: d ?? null })} placeholder="e.g. today" />
              <div>
                <Label>Closing note</Label>
                <TextBox label="Closing note" value={t.closingNote} multiline max={TASK_LIMITS.closingNote} onCommit={(v) => set({ closingNote: v })} placeholder="How it was closed out" />
              </div>
            </div>

            <div className="flex items-center justify-between border-t pt-3 text-xs text-muted-foreground">
              <span>Added {formatYmd(t.dateAdded)}{t.closeDate ? ` · completed ${formatYmd(t.closeDate)}` : ""}</span>
              <Button size="sm" variant="ghost" className="text-muted-foreground hover:text-destructive" onClick={props.onDelete}>
                <Trash2 aria-hidden /> Delete
              </Button>
            </div>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
