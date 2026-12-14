"use client";

import { PROJECT_STATUS_LABEL } from "@/domain/types";
/**
 * The multi-project Gantt (Planner / P6 style): every project is a summary band with its tasks nested under it, a
 * task sheet on the left (WBS, Issue type, Item, Progress, Start, Target date, Action by, Percent, Status, Closing
 * note, Close date, Date added, Last modified, Project) and the chart on the right.
 *
 * Adding tasks: "+ Add task" under each project, "+" on a project band, "+" under any bar (a subtask), Insert / the
 * right-click menu (a task below, a subtask), or drag across the dates of a project's "add a task" row.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useStore } from "zustand";
import { toast } from "sonner";
import {
  CalendarCheck,
  ChevronsDownUp,
  ChevronsUpDown,
  Columns3,
  Diamond,
  Download,
  ListPlus,
  Loader2,
  PanelRight,
  Plus,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import {
  GANTT_SCALE_LABELS,
  GANTT_SCALES,
  indentPlacement,
  issueTypeSuggestions,
  isTaskDone,
  moveDownPlacement,
  moveUpPlacement,
  outdentPlacement,
  PX_PER_DAY,
  TASK_ISSUE_TYPE,
  TASK_STATUS_LABELS,
  TASK_STATUS_TONE,
  TASK_TYPES,
  taskShape,
  timelineRange,
  type GanttScale,
  type Placement,
} from "@/domain/gantt";
import { addDays, daysBetween } from "@/domain/dates";
import { PROJECT_STATUSES, TASK_STATUSES, type ProjectStatus, type Ymd } from "@/domain/types";
import type { GanttData } from "@/server/queries";
import { useHotkeys } from "@/lib/hotkeys";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/common/empty-state";
import { MultiFilter } from "@/components/portfolio/multi-filter";
import { useNow } from "@/components/project/format";
import { Kbd } from "@/components/shell/kbd";
import { PageHeader } from "@/components/shell/page-header";
import { createGanttApi, resolveId } from "./api";
import { COLUMN_BY_KEY, COLUMNS, ROLLED_UP, type ColKey } from "./columns";
import type { Move } from "./editors";
import { GanttGrid, type Active, type Editing } from "./grid";
import { OVERSCAN, ROW_H } from "./layout";
import { buildView, DRAFT_KEY, projectRowKey, type Draft, type Row, type ViewFilters } from "./model";
import { DEFAULT_PREFS, DEFAULT_TASKS_PREFS, GANTT_PREFS_KEY, GRID_MIN, TASKS_PREFS_KEY, useGanttPrefs, type GanttPrefs } from "./prefs";
import { createGanttStore } from "./store";
import { TaskPanel } from "./task-panel";
import { GanttTimeline, type DatePatch } from "./timeline";

const PROJECT_STATUS_LABELS: Readonly<Record<ProjectStatus, string>> = PROJECT_STATUS_LABEL;
const NOBODY = "~nobody";
/** Reload from Notion when the tab comes back after this long. */
const STALE_MS = 60_000;

/** Names without repeats (letter case ignored, the first spelling kept), blanks dropped. */
function mergeNames(...lists: (readonly string[])[]): string[] {
  const seen = new Map<string, string>();
  for (const list of lists) {
    for (const raw of list) {
      const v = raw.trim();
      if (v && !seen.has(v.toLowerCase())) seen.set(v.toLowerCase(), v);
    }
  }
  return [...seen.values()];
}

const byText = (a: string, b: string) => a.localeCompare(b, "en-GB", { sensitivity: "base" });

function overlayOpen(): boolean {
  return Boolean(document.querySelector("[role='dialog'][data-state='open'],[role='menu'][data-state='open']"));
}

function Chip({ on, onClick, children, title }: { on: boolean; onClick: () => void; children: React.ReactNode; title?: string }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      title={title}
      onClick={onClick}
      className={cn(
        "inline-flex h-7 items-center gap-1 rounded-full border px-2.5 text-xs transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none",
        on ? "border-foreground/25 bg-accent font-medium text-accent-foreground" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

export type GanttMode = "gantt" | "tasks";

export function GanttScreen({
  data,
  displayName,
  focusProjectId,
  mode = "gantt",
}: {
  data: GanttData;
  displayName: string;
  focusProjectId: string | null;
  /** "tasks": the Tasks page, only the tasks of issue type Task, with their Task type. */
  mode?: GanttMode;
}) {
  const tasksMode = mode === "tasks";
  const defaults = tasksMode ? DEFAULT_TASKS_PREFS : DEFAULT_PREFS;
  const router = useRouter();
  const [store] = useState(() => createGanttStore(data.tasks, data.readAt));
  const tasks = useStore(store, (s) => s.tasks);
  const [meta, setMeta] = useState(() => ({
    projects: data.projects,
    issueTypes: data.issueTypes,
    people: data.people,
    today: data.today,
    timeZone: data.timeZone,
  }));
  const todayRef = useRef(meta.today);
  todayRef.current = meta.today;
  const [api] = useState(() => createGanttApi({ store, today: () => todayRef.current }));
  const saving = useSyncExternalStore(api.subscribePending, api.pending, () => 0);
  const [prefs, setPrefs, ready] = useGanttPrefs(tasksMode ? TASKS_PREFS_KEY : GANTT_PREFS_KEY, defaults);
  const [focusIds, setFocusIds] = useState<string[] | null>(() =>
    focusProjectId && data.projects.some((p) => p.id === focusProjectId) ? [focusProjectId] : null,
  );
  const [search, setSearch] = useState("");
  const [active, setActive] = useState<Active | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [draftText, setDraftText] = useState("");
  const draftSeq = useRef(0);
  const [panelOpen, setPanelOpen] = useState(false);
  const [sticky, setSticky] = useState<ReadonlySet<string>>(() => new Set());
  const [menuKey, setMenuKey] = useState<string | null>(null);
  const [liveWidth, setLiveWidth] = useState<{ key: ColKey; w: number } | null>(null);
  const [liveGrid, setLiveGrid] = useState<number | null>(null);
  const [reloading, setReloading] = useState(false);
  const now = useNow();

  const gridBody = useRef<HTMLDivElement>(null);
  const gridHead = useRef<HTMLDivElement>(null);
  const chartBody = useRef<HTMLDivElement>(null);
  const chartHead = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const splitRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewH, setViewH] = useState(800);
  const [chartW, setChartW] = useState(900);

  const update = useCallback((patch: Partial<GanttPrefs>) => setPrefs((p) => ({ ...p, ...patch })), [setPrefs]);

  // ---------------------------------------------------------------------------
  // What is shown
  // ---------------------------------------------------------------------------

  const collapsed = useMemo(() => new Set(prefs.collapsed), [prefs.collapsed]);
  const filters = useMemo<ViewFilters>(
    () => ({
      search,
      statuses: prefs.statuses,
      people: prefs.people,
      projects: focusIds ?? prefs.projects,
      projectStatuses: prefs.projectStatuses,
      overdueOnly: prefs.overdueOnly,
      hideClosed: prefs.hideClosed,
      hideEmpty: prefs.hideEmpty,
      taskTypes: prefs.taskTypes,
      issueType: tasksMode ? TASK_ISSUE_TYPE : undefined,
    }),
    [
      search,
      prefs.statuses,
      prefs.people,
      focusIds,
      prefs.projects,
      prefs.projectStatuses,
      prefs.overdueOnly,
      prefs.hideClosed,
      prefs.hideEmpty,
      prefs.taskTypes,
      tasksMode,
    ],
  );
  // Tasks added or changed since the filters last changed stay on screen even if they no longer match.
  const filterKey = JSON.stringify(filters);
  useEffect(() => setSticky(new Set()), [filterKey]);

  const taskList = useMemo(() => Object.values(tasks), [tasks]);
  const view = useMemo(() => {
    const st = new Set<string>();
    for (const id of sticky) st.add(resolveId(id)).add(id);
    const d = draft && {
      ...draft,
      parentId: draft.parentId ? resolveId(draft.parentId) : null,
      afterId: draft.afterId ? resolveId(draft.afterId) : draft.afterId,
    };
    return buildView({ tasks: taskList, projects: meta.projects, filters, collapsed, today: meta.today, sticky: st, draft: d });
  }, [taskList, meta.projects, filters, collapsed, meta.today, sticky, draft]);

  const issueTypes = useMemo(() => issueTypeSuggestions([...meta.issueTypes, ...taskList.map((t) => t.issueType)]), [meta.issueTypes, taskList]);
  const people = useMemo(() => mergeNames(meta.people, taskList.map((t) => t.actionBy)).sort(byText), [meta.people, taskList]);

  const columns = useMemo(
    () =>
      COLUMNS.filter((c) => c.fixed || !prefs.hidden.includes(c.key)).map((c) => ({
        ...c,
        w: liveWidth?.key === c.key ? liveWidth.w : (prefs.widths[c.key] ?? c.width),
      })),
    [prefs.hidden, prefs.widths, liveWidth],
  );
  const totalWidth = columns.reduce((a, c) => a + c.w, 0);
  const gridWidth = liveGrid ?? prefs.gridWidth;

  const px = PX_PER_DAY[prefs.scale];
  const rawRange = useMemo(
    () => timelineRange(view.dates, meta.today, prefs.scale, chartW / PX_PER_DAY[prefs.scale]),
    [view.dates, meta.today, prefs.scale, chartW],
  );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const range = useMemo(() => rawRange, [rawRange.start, rawRange.end]);

  const first = Math.max(0, Math.floor(scrollTop / ROW_H) - OVERSCAN);
  const last = Math.min(view.rows.length - 1, Math.ceil((scrollTop + viewH) / ROW_H) + OVERSCAN);

  // Keys of the selection / editor follow a new task to its saved id.
  const activeR = active ? { ...active, key: resolveId(active.key) } : null;
  const editingR = editing ? { ...editing, key: resolveId(editing.key) } : null;
  const activeIndex = activeR ? (view.index.get(activeR.key) ?? -1) : -1;
  const activeRow: Row | null = activeIndex >= 0 ? view.rows[activeIndex] : null;
  const lastIndex = useRef(0);
  if (activeIndex >= 0) lastIndex.current = activeIndex;

  // The selected row went away (deleted, filtered out): select the row now in its place.
  useEffect(() => {
    if (!active || view.index.has(resolveId(active.key)) || active.key === DRAFT_KEY) return;
    if (!view.rows.length) {
      setActive(null);
      return;
    }
    setActive({ key: view.rows[Math.min(lastIndex.current, view.rows.length - 1)].key, col: active.col });
  }, [view, active]);

  // ---------------------------------------------------------------------------
  // Scrolling: the chart scrolls the rows; the sheet follows it and scrolls its columns on its own
  // ---------------------------------------------------------------------------

  useEffect(() => {
    const chart = chartBody.current;
    const grid = gridBody.current;
    if (!chart || !grid) return;
    let raf = 0;
    const onChart = () => {
      if (grid.scrollTop !== chart.scrollTop) grid.scrollTop = chart.scrollTop;
      if (chartHead.current) chartHead.current.scrollLeft = chart.scrollLeft;
      if (!raf) {
        raf = requestAnimationFrame(() => {
          raf = 0;
          setScrollTop(chart.scrollTop);
        });
      }
    };
    const onGrid = () => {
      if (gridHead.current) gridHead.current.scrollLeft = grid.scrollLeft;
      if (grid.scrollTop !== chart.scrollTop) chart.scrollTop = grid.scrollTop;
    };
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.deltaY === 0) return;
      chart.scrollTop += e.deltaMode === 1 ? e.deltaY * ROW_H : e.deltaMode === 2 ? e.deltaY * chart.clientHeight : e.deltaY;
    };
    chart.addEventListener("scroll", onChart, { passive: true });
    grid.addEventListener("scroll", onGrid, { passive: true });
    grid.addEventListener("wheel", onWheel, { passive: true });
    const ro = new ResizeObserver(() => {
      setViewH(chart.clientHeight);
      setChartW(chart.clientWidth);
    });
    ro.observe(chart);
    return () => {
      chart.removeEventListener("scroll", onChart);
      grid.removeEventListener("scroll", onGrid);
      grid.removeEventListener("wheel", onWheel);
      ro.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [view.rows.length > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  const xOf = useCallback((ymd: Ymd) => daysBetween(range.start, ymd) * px, [range.start, px]);

  function scrollChartTo(ymd: Ymd, at = 0.2) {
    const el = chartBody.current;
    if (el) el.scrollLeft = Math.max(0, xOf(ymd) - el.clientWidth * at);
  }

  // Open on today (once the saved zoom is known).
  const didInitScroll = useRef(false);
  useLayoutEffect(() => {
    if (!ready || didInitScroll.current || !chartBody.current) return;
    didInitScroll.current = true;
    scrollChartTo(meta.today);
  });

  // Keep the same dates on screen when the zoom changes or the chart grows to the left.
  const zoomAnchor = useRef<Ymd | null>(null);
  const prevRange = useRef<{ start: Ymd; scale: GanttScale } | null>(null);
  useLayoutEffect(() => {
    const el = chartBody.current;
    const prev = prevRange.current;
    prevRange.current = { start: range.start, scale: prefs.scale };
    if (!el || !prev || !didInitScroll.current) return;
    if (zoomAnchor.current) {
      el.scrollLeft = Math.max(0, daysBetween(range.start, zoomAnchor.current) * px - el.clientWidth / 2);
      zoomAnchor.current = null;
      return;
    }
    if (prev.start !== range.start && prev.scale === prefs.scale) el.scrollLeft += daysBetween(range.start, prev.start) * px;
  }, [range.start, prefs.scale, px]);

  function setScale(scale: GanttScale) {
    const el = chartBody.current;
    if (el) zoomAnchor.current = addDays(range.start, Math.round((el.scrollLeft + el.clientWidth / 2) / px));
    update({ scale });
  }

  function reveal(index: number, col?: ColKey) {
    const chart = chartBody.current;
    if (chart) {
      const top = index * ROW_H;
      if (top < chart.scrollTop) chart.scrollTop = top;
      else if (top + ROW_H > chart.scrollTop + chart.clientHeight) chart.scrollTop = top + ROW_H - chart.clientHeight;
    }
    const grid = gridBody.current;
    if (grid && col) {
      let left = 0;
      for (const c of columns) {
        if (c.key === col) break;
        left += c.w;
      }
      const w = columns.find((c) => c.key === col)?.w ?? 0;
      if (left < grid.scrollLeft) grid.scrollLeft = left;
      else if (left + w > grid.scrollLeft + grid.clientWidth) grid.scrollLeft = left + w - grid.clientWidth;
    }
  }

  const focusGrid = () => gridBody.current?.focus({ preventScroll: true });

  // A new draft row: bring it on screen.
  useEffect(() => {
    if (!draft) return;
    const i = view.index.get(DRAFT_KEY);
    if (i !== undefined) reveal(i, "item");
    // Only when a new draft starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft?.seq]);

  // ---------------------------------------------------------------------------
  // Reloading, leaving with unsaved changes
  // ---------------------------------------------------------------------------

  const reload = useCallback(async () => {
    setReloading(true);
    const d = await api.reload();
    setReloading(false);
    if (d) setMeta({ projects: d.projects, issueTypes: d.issueTypes, people: d.people, today: d.today, timeZone: d.timeZone });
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
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [saving]);

  // ---------------------------------------------------------------------------
  // Selection and editing
  // ---------------------------------------------------------------------------

  function moveTo(index: number, col: ColKey) {
    if (!view.rows.length) return;
    const i = Math.max(0, Math.min(view.rows.length - 1, index));
    setActive({ key: view.rows[i].key, col });
    reveal(i, col);
  }

  function step(move: Move) {
    if (!move || activeIndex < 0 || !activeR) return;
    const ci = columns.findIndex((c) => c.key === activeR.col);
    if (move === "down") moveTo(activeIndex + 1, activeR.col);
    else if (move === "up") moveTo(activeIndex - 1, activeR.col);
    else if (move === "right") moveTo(activeIndex, columns[Math.min(columns.length - 1, ci + 1)].key);
    else if (move === "left") moveTo(activeIndex, columns[Math.max(0, ci - 1)].key);
  }

  /** Why a cell can't be typed in, or true. */
  function editable(row: Row | null, col: ColKey): true | string | null {
    if (!row || row.kind !== "task") return null;
    const def = COLUMN_BY_KEY[col];
    if (!def.editor) return col === "wbs" ? "The WBS number follows the outline: indent, outdent or move the task to change it." : null;
    if (row.node.children.length && ROLLED_UP.has(col)) return "A summary task's dates and percent come from its subtasks.";
    return true;
  }

  function startEdit(seed?: string) {
    if (!activeR || !activeRow) return;
    const ok = editable(activeRow, activeR.col);
    if (ok !== true) {
      if (ok) toast(ok);
      return;
    }
    setEditing({ key: activeRow.key, col: activeR.col, seed });
  }

  function addSticky(id: string) {
    setSticky((s) => (s.has(id) ? s : new Set(s).add(id)));
  }

  function commitEdit(value: unknown, move: Move, byKey: boolean) {
    const e = editingR;
    setEditing(null);
    if (e) {
      const t = store.getState().tasks[e.key];
      if (t && api.updateTask(t.id, { [e.col]: value })) addSticky(t.id);
    }
    if (byKey) {
      step(move);
      focusGrid();
    }
  }

  function cancelEdit(byKey: boolean) {
    setEditing(null);
    if (byKey) focusGrid();
  }

  // ---------------------------------------------------------------------------
  // Outline and tasks
  // ---------------------------------------------------------------------------

  function expand(keys: (string | null | undefined)[]) {
    const drop = new Set(keys.filter((k): k is string => !!k));
    if (prefs.collapsed.some((k) => drop.has(k))) update({ collapsed: prefs.collapsed.filter((k) => !drop.has(k)) });
  }

  function toggle(key: string) {
    update({ collapsed: collapsed.has(key) ? prefs.collapsed.filter((k) => k !== key) : [...prefs.collapsed, key] });
  }

  function ancestors(taskId: string | null): string[] {
    const out: string[] = [];
    for (let n = taskId ? view.nodes.get(resolveId(taskId)) : undefined; n; n = n.parent ?? undefined) out.push(n.task.id);
    return out;
  }

  /**
   * A new task under a parent starts with the parent's dates (its own, or those it rolls up from its subtasks), so
   * adding it leaves the parent's bar where it was. Drawn dates win; a task at the top of a project starts today.
   */
  function withParentDates(d: Omit<Draft, "seq">): Omit<Draft, "seq"> {
    if (d.start || d.target || !d.parentId) return d;
    const n = view.nodes.get(resolveId(d.parentId));
    if (!n) return d;
    const roll = n.children.length ? view.rollups.get(n.task.id) : undefined;
    const start = roll ? roll.start : n.task.start;
    const target = roll ? roll.target : n.task.target;
    if (start && target && target < start) return { ...d, start };
    return { ...d, ...(start ? { start } : {}), ...(target ? { target } : {}) };
  }

  function startDraft(d: Omit<Draft, "seq">) {
    setEditing(null);
    expand([projectRowKey(d.projectId), ...ancestors(d.parentId)]);
    draftSeq.current += 1;
    setDraft({ ...withParentDates(d), seq: draftSeq.current });
    setDraftText("");
    setActive({ key: DRAFT_KEY, col: "item" });
  }

  function addBelow(row: Row | null) {
    if (!row) return;
    if (row.kind === "task") {
      const n = row.node;
      startDraft({ projectId: row.projectId, parentId: n.parent ? n.parent.task.id : null, afterId: n.task.id });
    } else if (row.kind === "project" || row.kind === "add") {
      startDraft({ projectId: row.projectId, parentId: null });
    }
  }

  function addSubtask(taskId: string) {
    const n = view.nodes.get(resolveId(taskId));
    if (!n) return;
    startDraft({ projectId: n.task.projectId, parentId: n.task.id });
  }

  function addToProject(projectId: string, dates?: { start: Ymd; target: Ymd }) {
    startDraft({ projectId, parentId: null, ...(dates ?? {}) });
  }

  function commitDraft(text: string, byKey: boolean, move: Move) {
    const d = draft;
    if (!d) return;
    const item = text.trim();
    if (!item) {
      cancelDraft(byKey);
      return;
    }
    const fields: Record<string, unknown> = { item };
    if (tasksMode) fields.issueType = TASK_ISSUE_TYPE;
    if (d.start) fields.start = d.start;
    if (d.target) fields.target = d.target;
    const id = api.createTask({ projectId: d.projectId, parentId: d.parentId, afterId: d.afterId, fields });
    if (!id) return;
    addSticky(id);
    if (byKey && move === "down") {
      // Rapid entry: the next new task goes right under this one.
      draftSeq.current += 1;
      setDraft({ ...withParentDates({ projectId: d.projectId, parentId: d.parentId, afterId: id }), seq: draftSeq.current });
      setDraftText("");
      setActive({ key: DRAFT_KEY, col: "item" });
      return;
    }
    setDraft(null);
    setDraftText("");
    const itemAt = columns.findIndex((c) => c.key === "item");
    setActive({ key: id, col: byKey && move === "right" ? (columns[itemAt + 1]?.key ?? "item") : "item" });
    if (byKey) focusGrid();
  }

  function cancelDraft(byKey: boolean) {
    const d = draft;
    setDraft(null);
    setDraftText("");
    if (d && byKey) {
      setActive({ key: d.afterId ?? d.parentId ?? projectRowKey(d.projectId), col: "item" });
      focusGrid();
    }
  }

  function placeTask(row: Row | null, how: "indent" | "outdent" | "up" | "down") {
    if (row?.kind !== "task") return;
    const pt = view.forest.get(row.projectId);
    if (!pt) return;
    const id = row.node.task.id;
    const fn = { indent: indentPlacement, outdent: outdentPlacement, up: moveUpPlacement, down: moveDownPlacement }[how];
    const to: Placement | null = fn(pt, id);
    if (!to) {
      if (how === "indent") toast("Can't indent: it needs a task above it at the same level (and at most 8 levels).");
      return;
    }
    if (to.parentId) expand(ancestors(to.parentId));
    api.moveTask(id, to);
    addSticky(id);
  }

  function setDates(taskId: string, patch: DatePatch) {
    if (api.updateTask(taskId, patch)) addSticky(resolveId(taskId));
  }

  function onDraw(row: Row, start: Ymd, end: Ymd) {
    if (row.kind === "task") setDates(row.node.task.id, { start, target: end });
    else if (row.kind === "add") addToProject(row.projectId, { start, target: end });
    else if (row.kind === "draft" && draft) setDraft({ ...draft, start, target: end });
  }

  function deleteTask(taskId: string) {
    const n = view.nodes.get(resolveId(taskId));
    if (!n) return;
    setEditing(null);
    api.archiveTask(n.task.id, { wbs: n.wbs });
  }

  function closeTask(taskId: string, done: boolean) {
    if (api.updateTask(taskId, { status: done ? "CLOSED" : "IN_PROGRESS" })) addSticky(resolveId(taskId));
  }

  function scrollToRow(row: Row | null) {
    if (!row) return;
    if (row.kind === "task") {
      const roll = row.node.children.length ? view.rollups.get(row.node.task.id) : undefined;
      const s = roll?.start ?? taskShape(row.node.task)?.start;
      if (s) scrollChartTo(s, 0.1);
    }
  }

  // ---------------------------------------------------------------------------
  // Keyboard (the sheet has the focus)
  // ---------------------------------------------------------------------------

  function onGridKey(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.target !== e.currentTarget || e.nativeEvent.isComposing) return;
    const rows = view.rows;
    if (!rows.length) return;
    const k = e.key;
    const mod = e.ctrlKey || e.metaKey;
    const col = activeR?.col ?? "item";
    const i = activeIndex;
    const row = activeRow;
    const ci = Math.max(0, columns.findIndex((c) => c.key === col));
    const run = (fn: () => void) => {
      e.preventDefault();
      fn();
    };

    if (e.altKey && e.shiftKey) {
      if (k === "ArrowRight") return run(() => placeTask(row, "indent"));
      if (k === "ArrowLeft") return run(() => placeTask(row, "outdent"));
      if (k === "ArrowUp") return run(() => placeTask(row, "up"));
      if (k === "ArrowDown") return run(() => placeTask(row, "down"));
      const key = row?.kind === "task" ? row.node.task.id : row?.kind === "project" ? row.key : null;
      if ((k === "-" || k === "_") && key && !collapsed.has(key)) return run(() => toggle(key));
      if ((k === "=" || k === "+") && key && collapsed.has(key)) return run(() => toggle(key));
      return;
    }
    if (e.altKey) return;

    switch (k) {
      case "ArrowDown":
        return run(() => moveTo(i < 0 ? 0 : mod ? rows.length - 1 : i + 1, col));
      case "ArrowUp":
        return run(() => moveTo(i < 0 ? 0 : mod ? 0 : i - 1, col));
      case "ArrowRight":
        return run(() => moveTo(Math.max(0, i), columns[mod ? columns.length - 1 : Math.min(columns.length - 1, ci + 1)].key));
      case "ArrowLeft":
        return run(() => moveTo(Math.max(0, i), columns[mod ? 0 : Math.max(0, ci - 1)].key));
      case "Home":
        return run(() => (mod ? moveTo(0, col) : moveTo(Math.max(0, i), columns[0].key)));
      case "End":
        return run(() => (mod ? moveTo(rows.length - 1, col) : moveTo(Math.max(0, i), columns[columns.length - 1].key)));
      case "PageDown":
        return run(() => moveTo(i + Math.max(1, Math.floor(viewH / ROW_H) - 1), col));
      case "PageUp":
        return run(() => moveTo(i - Math.max(1, Math.floor(viewH / ROW_H) - 1), col));
      case "Enter":
        return run(() => {
          if (mod) addBelow(row);
          else if (row?.kind === "project") toggle(row.key);
          else if (row?.kind === "add") addToProject(row.projectId);
          else startEdit();
        });
      case "F2":
        return run(() => startEdit());
      case "Insert":
        return run(() => addBelow(row));
      case "Delete":
        if (row?.kind === "task") run(() => deleteTask(row.node.task.id));
        return;
      case "Backspace":
        return run(() => startEdit(COLUMN_BY_KEY[col].editor === "longText" ? undefined : ""));
      default:
        if (k.length === 1 && !mod && row?.kind === "task") {
          e.preventDefault();
          if (COLUMN_BY_KEY[col].editor === "status" || COLUMN_BY_KEY[col].editor === "choice") startEdit();
          else startEdit(k);
        }
    }
  }

  useHotkeys({
    "/": (e) => {
      if (overlayOpen()) return;
      e.preventDefault();
      searchRef.current?.focus();
      searchRef.current?.select();
    },
  });

  // ---------------------------------------------------------------------------
  // Pointer: cells, splitter
  // ---------------------------------------------------------------------------

  function onCellDown(index: number, col: ColKey, e: React.PointerEvent) {
    const row = view.rows[index];
    // An open editor saves on its blur; the press selects the new cell (a right-click too, for the menu).
    if (row && (e.button === 0 || e.button === 2)) setActive({ key: row.key, col });
  }

  function onCellDoubleClick(index: number, col: ColKey) {
    const row = view.rows[index];
    if (!row) return;
    if (row.kind === "project") toggle(row.key);
    else if (row.kind === "add") addToProject(row.projectId);
    else if (row.kind === "task") {
      if (editable(row, col) === true) setEditing({ key: row.key, col });
      else setPanelOpen(true);
    }
  }

  function onRowClick(key: string) {
    // The new task's row: its input keeps the focus (and the text typed so far).
    if (key === DRAFT_KEY) return;
    setActive((a) => ({ key, col: a?.col ?? "item" }));
    focusGrid();
  }

  function onResizeColumn(key: ColKey, w: number, done: boolean) {
    if (!done) {
      setLiveWidth({ key, w });
      return;
    }
    setLiveWidth(null);
    const def = COLUMN_BY_KEY[key];
    const widths = { ...prefs.widths };
    if (w === def.width) delete widths[key];
    else widths[key] = Math.round(w);
    update({ widths });
  }

  const splitStart = useRef<{ x: number; w: number } | null>(null);
  const clampGrid = (w: number) => {
    const total = splitRef.current?.parentElement?.clientWidth ?? 1400;
    return Math.max(GRID_MIN, Math.min(total - 160, Math.round(w)));
  };

  // ---------------------------------------------------------------------------
  // Right-click menu
  // ---------------------------------------------------------------------------

  function onContextMenu(e: React.MouseEvent) {
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-row-key]");
    const key = el?.dataset.rowKey ?? null;
    setMenuKey(key);
    if (key && key !== DRAFT_KEY) setActive((a) => ({ key, col: a?.col ?? "item" }));
  }

  const menuRow = menuKey ? (view.rows[view.index.get(resolveId(menuKey)) ?? -1] ?? null) : null;

  function menuItems() {
    const row = menuRow;
    if (row?.kind === "task") {
      const t = row.node.task;
      const pt = view.forest.get(row.projectId);
      const done = isTaskDone(t.status);
      return (
        <>
          <ContextMenuLabel className="max-w-72 truncate text-xs text-muted-foreground">
            {row.node.wbs} {t.item}
          </ContextMenuLabel>
          <ContextMenuItem onSelect={() => addBelow(row)}>
            <Plus /> Insert task below <ContextMenuShortcut>Ins</ContextMenuShortcut>
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => addSubtask(t.id)}>
            <ListPlus /> Add subtask
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem disabled={!pt || !indentPlacement(pt, t.id)} onSelect={() => placeTask(row, "indent")}>
            Indent <ContextMenuShortcut>Alt+Shift+→</ContextMenuShortcut>
          </ContextMenuItem>
          <ContextMenuItem disabled={!row.node.parent} onSelect={() => placeTask(row, "outdent")}>
            Outdent <ContextMenuShortcut>Alt+Shift+←</ContextMenuShortcut>
          </ContextMenuItem>
          <ContextMenuItem disabled={!pt || !moveUpPlacement(pt, t.id)} onSelect={() => placeTask(row, "up")}>
            Move up <ContextMenuShortcut>Alt+Shift+↑</ContextMenuShortcut>
          </ContextMenuItem>
          <ContextMenuItem disabled={!pt || !moveDownPlacement(pt, t.id)} onSelect={() => placeTask(row, "down")}>
            Move down <ContextMenuShortcut>Alt+Shift+↓</ContextMenuShortcut>
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem onSelect={() => closeTask(t.id, !done)}>
            <CalendarCheck /> {done ? "Reopen" : "Mark closed"}
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => setPanelOpen(true)}>
            <PanelRight /> Task details
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => scrollToRow(row)}>Scroll to bar</ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem variant="destructive" onSelect={() => deleteTask(t.id)}>
            Delete{row.node.children.length ? " with subtasks" : ""} <ContextMenuShortcut>Del</ContextMenuShortcut>
          </ContextMenuItem>
        </>
      );
    }
    if (row?.kind === "project" || row?.kind === "add") {
      const p = view.projectById.get(row.projectId);
      const isCollapsed = collapsed.has(projectRowKey(row.projectId));
      return (
        <>
          <ContextMenuLabel className="max-w-72 truncate text-xs text-muted-foreground">
            {p?.code} {p?.name}
          </ContextMenuLabel>
          <ContextMenuItem onSelect={() => addToProject(row.projectId)}>
            <Plus /> Add task
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => toggle(projectRowKey(row.projectId))}>
            {isCollapsed ? <ChevronsUpDown /> : <ChevronsDownUp />} {isCollapsed ? "Expand" : "Collapse"}
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => setFocusIds([row.projectId])}>Show only this project</ContextMenuItem>
          <ContextMenuItem onSelect={() => router.push(`/projects/${row.projectId}`)}>Open project page</ContextMenuItem>
        </>
      );
    }
    return (
      <>
        <ContextMenuItem onSelect={() => update({ collapsed: [] })}>
          <ChevronsUpDown /> Expand all
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => collapseAll()}>
          <ChevronsDownUp /> Collapse all
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => scrollChartTo(meta.today)}>Go to today</ContextMenuItem>
      </>
    );
  }

  function collapseAll() {
    const keys = new Set(prefs.collapsed);
    for (const p of view.projects) keys.add(projectRowKey(p.id));
    update({ collapsed: [...keys] });
  }

  // ---------------------------------------------------------------------------
  // Filters
  // ---------------------------------------------------------------------------

  const statusOptions = TASK_STATUSES.map((s) => ({ id: s, label: TASK_STATUS_LABELS[s] }));
  const peopleOptions = [{ id: NOBODY, label: "(nobody)" }, ...people.map((p) => ({ id: p.toLowerCase(), label: p }))];
  const projectOptions = meta.projects.map((p) => ({ id: p.id, label: `${p.code} · ${p.name}` }));
  const filtered =
    search.trim() !== "" ||
    prefs.statuses.length > 0 ||
    prefs.people.length > 0 ||
    prefs.projects.length > 0 ||
    focusIds !== null ||
    prefs.overdueOnly ||
    prefs.hideClosed ||
    prefs.hideEmpty ||
    prefs.taskTypes.length > 0 ||
    prefs.projectStatuses.join() !== defaults.projectStatuses.join();
  const NO_TYPE = "~none";
  const taskTypeOptions = [...TASK_TYPES.map((t) => ({ id: t.toLowerCase(), label: t })), { id: NO_TYPE, label: "(no type)" }];

  /** Forgets ?project= in the address bar without reloading the page. */
  function dropProjectParam() {
    const url = new URL(window.location.href);
    if (!url.searchParams.has("project")) return;
    url.searchParams.delete("project");
    window.history.replaceState(window.history.state, "", url.pathname + url.search);
  }

  function resetFilters() {
    setSearch("");
    setFocusIds(null);
    dropProjectParam();
    update({
      statuses: [],
      people: [],
      projects: [],
      overdueOnly: false,
      hideClosed: false,
      hideEmpty: false,
      taskTypes: [],
      projectStatuses: defaults.projectStatuses,
    });
  }

  function toggleProjectStatus(s: ProjectStatus) {
    const has = prefs.projectStatuses.includes(s);
    if (has && prefs.projectStatuses.length === 1) return;
    update({ projectStatuses: has ? prefs.projectStatuses.filter((x) => x !== s) : PROJECT_STATUSES.filter((x) => x === s || prefs.projectStatuses.includes(x)) });
  }

  const exportHref = `/api/export/gantt?${new URLSearchParams({ projects: view.projects.map((p) => p.id).join(",") }).toString()}`;
  const focusProject = focusIds?.length === 1 ? meta.projects.find((p) => p.id === focusIds[0]) : undefined;

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  const header = (
    <PageHeader
      title={tasksMode ? "Tasks" : "Gantt"}
      description={
        tasksMode
          ? "Every task (issue type Task) of every project: follow ups, actions and info. Type in the sheet, drag bars to reschedule."
          : "All projects on one schedule. Type in the sheet, drag bars to reschedule, + adds a task under a bar."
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
          <div role="radiogroup" aria-label="Zoom" className="inline-flex rounded-md border p-0.5">
            {GANTT_SCALES.map((s) => (
              <button
                key={s}
                type="button"
                role="radio"
                aria-checked={prefs.scale === s}
                onClick={() => setScale(s)}
                className={cn(
                  "inline-flex h-6 items-center rounded px-2 text-xs font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
                  prefs.scale === s ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                {GANTT_SCALE_LABELS[s]}
              </button>
            ))}
          </div>
          <Button variant="outline" size="sm" onClick={() => scrollChartTo(meta.today)}>
            Today
          </Button>
          {view.projects.length ? (
            <Button variant="outline" size="sm" asChild>
              <a href={exportHref} download title="Download the projects on screen, with all their tasks, as an Excel file">
                <Download aria-hidden /> Excel
              </a>
            </Button>
          ) : (
            <Button variant="outline" size="sm" disabled title="No projects on screen to export">
              <Download aria-hidden /> Excel
            </Button>
          )}
          <Button
            variant={panelOpen ? "secondary" : "outline"}
            size="sm"
            onClick={() => setPanelOpen((o) => !o)}
            aria-pressed={panelOpen}
            title="Task details"
          >
            <PanelRight aria-hidden /> Details
          </Button>
        </>
      }
    />
  );

  return (
    <main className="flex h-svh min-h-0 flex-col">
      {header}

      <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2">
        <div className="relative w-56 max-w-full">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input
            ref={searchRef}
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape" && search) {
                e.preventDefault();
                setSearch("");
              } else if (e.key === "Enter" || e.key === "ArrowDown") {
                e.preventDefault();
                focusGrid();
              }
            }}
            placeholder="Search tasks or projects"
            aria-label="Search tasks or projects"
            aria-keyshortcuts="/"
            className="h-8 pr-8 pl-8"
          />
          {!search ? <Kbd className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2">/</Kbd> : null}
        </div>
        {focusProject ? (
          <span className="inline-flex h-7 items-center gap-1 rounded-full border border-foreground/25 bg-accent pr-1 pl-2.5 text-xs font-medium">
            Only {focusProject.code}
            <button
              type="button"
              aria-label="Show all projects"
              className="rounded-full p-0.5 hover:bg-background"
              onClick={() => {
                setFocusIds(null);
                dropProjectParam();
              }}
            >
              <X className="size-3" />
            </button>
          </span>
        ) : (
          <MultiFilter label="Projects" options={projectOptions} selected={prefs.projects} onChange={(ids) => update({ projects: ids })} />
        )}
        <div role="group" aria-label="Project status" className="flex items-center gap-1">
          {PROJECT_STATUSES.map((s) => (
            <Chip
              key={s}
              on={prefs.projectStatuses.includes(s)}
              onClick={() => toggleProjectStatus(s)}
              title={prefs.projects.length || focusIds ? "A chosen project is shown whatever its status" : undefined}
            >
              {PROJECT_STATUS_LABELS[s]}
            </Chip>
          ))}
        </div>
        {tasksMode ? (
          <MultiFilter
            label="Task type"
            options={taskTypeOptions}
            selected={prefs.taskTypes.map((t) => (t === "" ? NO_TYPE : t))}
            onChange={(ids) => update({ taskTypes: ids.map((id) => (id === NO_TYPE ? "" : id)) })}
          />
        ) : null}
        <MultiFilter label="Status" options={statusOptions} selected={prefs.statuses} onChange={(ids) => update({ statuses: ids as GanttPrefs["statuses"] })} />
        <MultiFilter
          label="Action by"
          options={peopleOptions}
          selected={prefs.people.map((p) => (p === "" ? NOBODY : p))}
          onChange={(ids) => update({ people: ids.map((id) => (id === NOBODY ? "" : id)) })}
        />
        <Chip on={prefs.overdueOnly} onClick={() => update({ overdueOnly: !prefs.overdueOnly })}>
          Overdue
          {view.counts.overdue ? <span className="rounded-full bg-[var(--state-b-solid)] px-1.5 text-[10px] font-semibold text-white tabular-nums">{view.counts.overdue}</span> : null}
        </Chip>
        <Chip on={prefs.hideClosed} onClick={() => update({ hideClosed: !prefs.hideClosed })}>
          Hide closed
        </Chip>
        {filtered ? (
          <Button variant="ghost" size="sm" className="h-7 text-xs text-muted-foreground" onClick={resetFilters}>
            <X aria-hidden /> Reset
          </Button>
        ) : null}
        <div className="ml-auto flex items-center gap-1">
          <span className="mr-1 text-xs text-muted-foreground tabular-nums">
            {view.projects.length} {view.projects.length === 1 ? "project" : "projects"} · {view.counts.shown}
            {view.filtered ? ` of ${view.counts.tasks}` : ""} {view.counts.tasks === 1 ? "task" : "tasks"}
          </span>
          <Button variant="ghost" size="icon-sm" title="Expand all" aria-label="Expand all" onClick={() => update({ collapsed: [] })}>
            <ChevronsUpDown />
          </Button>
          <Button variant="ghost" size="icon-sm" title="Collapse all (projects only)" aria-label="Collapse all" onClick={collapseAll}>
            <ChevronsDownUp />
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" className="h-7 text-xs">
                <Columns3 aria-hidden /> View
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuLabel className="text-xs text-muted-foreground">Columns</DropdownMenuLabel>
              {COLUMNS.filter((c) => !c.fixed).map((c) => (
                <DropdownMenuCheckboxItem
                  key={c.key}
                  checked={!prefs.hidden.includes(c.key)}
                  onSelect={(e) => e.preventDefault()}
                  onCheckedChange={(on) => update({ hidden: on ? prefs.hidden.filter((k) => k !== c.key) : [...prefs.hidden, c.key] })}
                >
                  {c.label}
                </DropdownMenuCheckboxItem>
              ))}
              <DropdownMenuItem onSelect={() => update({ widths: {}, hidden: defaults.hidden, gridWidth: defaults.gridWidth })}>
                Reset columns
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuCheckboxItem checked={prefs.hideEmpty} onCheckedChange={(on) => update({ hideEmpty: on })}>
                Hide projects without tasks
              </DropdownMenuCheckboxItem>
              <DropdownMenuItem onSelect={() => void reload()} disabled={reloading}>
                <RefreshCw className={cn(reloading && "animate-spin")} /> Reload from Notion
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      <div className="relative flex min-h-0 flex-1">
        {meta.projects.length === 0 ? (
          <EmptyState
            className="flex-1"
            title="No projects yet"
            action={
              <Button asChild>
                <Link href="/projects?new=1">Create a project</Link>
              </Button>
            }
          >
            The Gantt shows the tasks of every project. Create a project first, then add its tasks here.
          </EmptyState>
        ) : view.rows.length === 0 ? (
          <EmptyState
            className="flex-1"
            title="Nothing matches these filters"
            action={
              <Button variant="outline" size="sm" onClick={resetFilters}>
                Reset filters
              </Button>
            }
          >
            {meta.projects.length} {meta.projects.length === 1 ? "project exists" : "projects exist"}, but none of them (or their tasks) match
            {search.trim() ? <> &ldquo;{search.trim()}&rdquo; and</> : null} the filters above.
          </EmptyState>
        ) : (
          <ContextMenu onOpenChange={(o) => (o ? undefined : setMenuKey(null))}>
            <ContextMenuTrigger asChild>
              <div className="flex min-h-0 min-w-0 flex-1" onContextMenu={onContextMenu}>
                <div className="min-h-0 shrink-0 border-r" style={{ width: Math.min(gridWidth, totalWidth + 2) }}>
                  <GanttGrid
                    view={view}
                    columns={columns}
                    totalWidth={totalWidth}
                    first={first}
                    last={last}
                    active={activeR}
                    editing={editingR}
                    draft={draft}
                    draftText={draftText}
                    collapsed={collapsed}
                    today={meta.today}
                    timeZone={meta.timeZone}
                    now={now}
                    suggestions={(c) => (c === "issueType" ? issueTypes : c === "actionBy" ? people : undefined)}
                    bodyRef={gridBody}
                    headerRef={gridHead}
                    onResizeColumn={onResizeColumn}
                    onCellDown={onCellDown}
                    onCellDoubleClick={onCellDoubleClick}
                    onToggle={toggle}
                    onAddToProject={(id) => addToProject(id)}
                    onKeyDown={onGridKey}
                    onCommit={commitEdit}
                    onCancel={cancelEdit}
                    onDraftChange={setDraftText}
                    onDraftCommit={commitDraft}
                    onDraftCancel={cancelDraft}
                  />
                </div>
                <div
                  ref={splitRef}
                  role="separator"
                  aria-orientation="vertical"
                  aria-label="Resize the task sheet"
                  tabIndex={0}
                  className="relative z-10 -mx-1 w-2 shrink-0 cursor-col-resize hover:bg-primary/15 focus-visible:bg-primary/25 focus-visible:outline-none"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    e.currentTarget.setPointerCapture(e.pointerId);
                    splitStart.current = { x: e.clientX, w: Math.min(gridWidth, totalWidth + 2) };
                  }}
                  onPointerMove={(e) => {
                    if (splitStart.current) setLiveGrid(clampGrid(splitStart.current.w + e.clientX - splitStart.current.x));
                  }}
                  onPointerUp={(e) => {
                    if (!splitStart.current) return;
                    const w = clampGrid(splitStart.current.w + e.clientX - splitStart.current.x);
                    splitStart.current = null;
                    setLiveGrid(null);
                    update({ gridWidth: w });
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
                      e.preventDefault();
                      update({ gridWidth: clampGrid(Math.min(gridWidth, totalWidth + 2) + (e.key === "ArrowLeft" ? -40 : 40)) });
                    }
                  }}
                />
                <div className="min-h-0 min-w-0 flex-1">
                  <GanttTimeline
                    view={view}
                    range={range}
                    scale={prefs.scale}
                    first={first}
                    last={last}
                    today={meta.today}
                    active={activeR}
                    draft={draft}
                    bodyRef={chartBody}
                    headerRef={chartHead}
                    onRowClick={onRowClick}
                    onOpenDetails={(id) => {
                      setActive((a) => ({ key: id, col: a?.col ?? "item" }));
                      setPanelOpen(true);
                    }}
                    onDates={setDates}
                    onDraw={onDraw}
                    onAddSubtask={addSubtask}
                    onAddToProject={(id) => addToProject(id)}
                  />
                </div>
              </div>
            </ContextMenuTrigger>
            <ContextMenuContent className="w-60">
              {menuItems()}
            </ContextMenuContent>
          </ContextMenu>
        )}
        <TaskPanel
          open={panelOpen}
          onClose={() => setPanelOpen(false)}
          row={activeRow}
          view={view}
          today={meta.today}
          timeZone={meta.timeZone}
          now={now}
          displayName={displayName}
          issueTypes={issueTypes}
          people={people}
          onChange={(id, patch) => {
            if (api.updateTask(id, patch)) addSticky(resolveId(id));
          }}
          onAddSubtask={addSubtask}
          onAddBelow={(id) => {
            const i = view.index.get(resolveId(id));
            if (i !== undefined) addBelow(view.rows[i]);
          }}
          onAddToProject={(id) => addToProject(id)}
          onDelete={deleteTask}
        />
      </div>

      <footer className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t px-4 py-1.5 text-xs text-muted-foreground">
        {TASK_STATUSES.map((s) => (
          <span key={s} className={cn("inline-flex items-center gap-1", `state-${TASK_STATUS_TONE[s]}`)}>
            <span className="inline-block h-2.5 w-4 rounded-[2px] border" style={{ background: "var(--s-solid)", borderColor: "var(--s-border)" }} aria-hidden />
            {TASK_STATUS_LABELS[s]}
          </span>
        ))}
        <span className="inline-flex items-center gap-1">
          <span className="inline-block h-2.5 w-4 rounded-[2px] border-2 border-[var(--state-b-solid)]" aria-hidden /> Overdue
        </span>
        <span className="inline-flex items-center gap-1">
          <Diamond className="size-3 fill-current" aria-hidden /> Milestone
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="inline-block h-1.5 w-5 bg-foreground/55" style={{ clipPath: "polygon(0 0,100% 0,100% 100%,80% 55%,20% 55%,0 100%)" }} aria-hidden />
          Summary
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="inline-block h-3 w-0.5 bg-[var(--current-ring)]" aria-hidden /> Today
        </span>
        <span className="ml-auto hidden text-[11px] lg:inline">
          <Kbd>Enter</Kbd> edit · <Kbd>Ins</Kbd> new task · <Kbd>Alt</Kbd>+<Kbd>Shift</Kbd>+<Kbd>→</Kbd> indent · <Kbd>Del</Kbd> delete · right-click
          for more
        </span>
      </footer>
    </main>
  );
}
