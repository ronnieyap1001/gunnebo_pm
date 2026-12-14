/**
 * What the Gantt shows, from the tasks, the projects and the view settings: which projects, which rows (projects,
 * tasks in outline order, the inline "new task" row, the "add a task" rows), the outline and the roll-ups.
 * Pure functions (no React), so they are tested on their own.
 */
import {
  addRowKey,
  buildTaskForest,
  isDescendant,
  isOverdue,
  isTaskDone,
  projectRowKey,
  rollupForest,
  taskMatchesText,
  taskShape,
  visibleRows,
  type GanttRow,
  type ProjectTasks,
  type Rollup,
  type TaskNode,
} from "@/domain/gantt";
import type { ProjectStatus, Task, TaskStatus, Ymd } from "@/domain/types";
import type { GanttProjectDTO } from "@/server/queries";

export const DRAFT_KEY = "draft";

/** A task being typed in its own row, not saved yet. */
export interface Draft {
  projectId: string;
  /** Under this task (null = top level of the project). */
  parentId: string | null;
  /** Right after this sibling; null = first; undefined = last. */
  afterId?: string | null;
  start?: Ymd | null;
  target?: Ymd | null;
  /** Changes for every new draft (a fresh input). */
  seq: number;
}

export type Row = GanttRow | { kind: "draft"; key: typeof DRAFT_KEY; projectId: string; depth: number };

export interface ViewFilters {
  search: string;
  statuses: readonly TaskStatus[];
  /** Action by, lower case; "" = nobody assigned. */
  people: readonly string[];
  projects: readonly string[];
  projectStatuses: readonly ProjectStatus[];
  overdueOnly: boolean;
  hideClosed: boolean;
  hideEmpty: boolean;
  /** Task types shown ([] = all; "" = no type). */
  taskTypes?: readonly string[];
  /**
   * Only tasks of this issue type (the Tasks page: "Task"). Like "Hide closed", it keeps the projects on screen, so a
   * task can be added to a project that has none yet.
   */
  issueType?: string;
}

export interface ViewModel {
  forest: Map<string, ProjectTasks>;
  rollups: Map<string, Rollup>;
  /** Every task's outline node, by task id. */
  nodes: Map<string, TaskNode>;
  /** Projects shown, in order. */
  projects: GanttProjectDTO[];
  projectById: Map<string, GanttProjectDTO>;
  rows: Row[];
  /** Row key → index in `rows`. */
  index: Map<string, number>;
  /** Dates the chart must cover. */
  dates: Ymd[];
  /** A filter that hides tasks is on. */
  filtered: boolean;
  /** Tasks in the projects shown / tasks on rows. */
  counts: { tasks: number; shown: number; overdue: number };
}

/** Filters that hide tasks AND the projects left without a matching task. ("Hide closed" keeps the projects.) */
export function narrows(f: ViewFilters): boolean {
  return f.search.trim() !== "" || f.statuses.length > 0 || f.people.length > 0 || (f.taskTypes?.length ?? 0) > 0 || f.overdueOnly;
}

function projectMatchesText(p: GanttProjectDTO, q: string): boolean {
  const s = q.trim().toLowerCase();
  if (!s) return false;
  return [p.code, p.name, p.customer ?? ""].some((x) => x.toLowerCase().includes(s));
}

/**
 * The task filter, or undefined when every task is shown. `sticky` tasks (added or changed since the filters were
 * last changed) always pass, so a task doesn't vanish the moment it is typed.
 */
export function taskFilter(
  f: ViewFilters,
  today: Ymd,
  sticky: ReadonlySet<string>,
  projectsMatchingText: ReadonlySet<string>,
): ((t: Task) => boolean) | undefined {
  if (!narrows(f) && !f.hideClosed && !f.issueType) return undefined;
  const q = f.search.trim();
  const statuses = new Set(f.statuses);
  const people = new Set(f.people);
  const types = new Set((f.taskTypes ?? []).map((t) => t.toLowerCase()));
  const issueType = f.issueType?.trim().toLowerCase();
  return (t) => {
    if (sticky.has(t.id)) return true;
    if (q && !projectsMatchingText.has(t.projectId) && !taskMatchesText(t, q)) return false;
    if (statuses.size && !statuses.has(t.status)) return false;
    if (people.size && !people.has(t.actionBy.trim().toLowerCase())) return false;
    if (issueType && t.issueType.trim().toLowerCase() !== issueType) return false;
    if (types.size && !types.has(t.taskType.trim().toLowerCase())) return false;
    if (f.overdueOnly && !isOverdue(t, today)) return false;
    if (f.hideClosed && isTaskDone(t.status)) return false;
    return true;
  };
}

/** Where the draft row goes: right after this index (-1 = nowhere, the project is not shown). */
function draftSlot(rows: readonly Row[], draft: Draft): number {
  const indexOf = (key: string) => rows.findIndex((r) => r.key === key);
  /** Last row of a task's shown subtree. */
  const endOfSubtree = (i: number): number => {
    const row = rows[i];
    if (row.kind !== "task") return i;
    let j = i;
    while (j + 1 < rows.length) {
      const next = rows[j + 1];
      if (next.kind !== "task" || !isDescendant(row.node, next.node)) break;
      j++;
    }
    return j;
  };
  const projectEnd = (): number => {
    const p = indexOf(projectRowKey(draft.projectId));
    if (p < 0) return -1;
    let j = p;
    while (j + 1 < rows.length && rows[j + 1].projectId === draft.projectId && rows[j + 1].kind !== "add") j++;
    return j;
  };

  if (draft.afterId) {
    const i = indexOf(draft.afterId);
    if (i >= 0) return endOfSubtree(i);
  }
  if (draft.parentId) {
    const i = indexOf(draft.parentId);
    if (i >= 0) {
      if (draft.afterId === null) return i;
      return endOfSubtree(i);
    }
    // The parent is filtered out or collapsed away: at the end of the project.
    return projectEnd();
  }
  if (draft.afterId === null) return indexOf(projectRowKey(draft.projectId));
  // The end of the top level, or after a sibling that is not shown.
  return projectEnd();
}

export function buildView(input: {
  tasks: readonly Task[];
  projects: readonly GanttProjectDTO[];
  filters: ViewFilters;
  collapsed: ReadonlySet<string>;
  today: Ymd;
  sticky?: ReadonlySet<string>;
  draft?: Draft | null;
  /** Show the "add a task" row under each project. */
  addRows?: boolean;
}): ViewModel {
  const { filters: f, today } = input;
  const sticky = input.sticky ?? new Set<string>();
  const forest = buildTaskForest(input.tasks);
  const rollups = rollupForest(forest);
  const nodes = new Map<string, TaskNode>();
  for (const pt of forest.values()) for (const [id, n] of pt.byId) nodes.set(id, n);

  const textMatches = new Set(f.search.trim() ? input.projects.filter((p) => projectMatchesText(p, f.search)).map((p) => p.id) : []);
  const match = taskFilter(f, today, sticky, textMatches);
  const wanted = new Set(f.projects);
  const statusOk = new Set(f.projectStatuses);
  const draftProject = input.draft?.projectId;

  // The projects in scope (picked, or of the chosen statuses); the narrowing filters then hide those without matches.
  let scope = input.projects.filter((p) => (wanted.size ? wanted.has(p.id) : statusOk.has(p.status)) || p.id === draftProject);
  if (f.hideEmpty) scope = scope.filter((p) => (forest.get(p.id)?.roots.length ?? 0) > 0 || p.id === draftProject);
  let projects = scope;
  if (narrows(f) && match) {
    projects = projects.filter((p) => {
      if (p.id === draftProject || textMatches.has(p.id)) return true;
      const pt = forest.get(p.id);
      if (!pt) return false;
      for (const n of pt.byId.values()) if (match(n.task)) return true;
      return false;
    });
  }

  const base = visibleRows({
    projectIds: projects.map((p) => p.id),
    forest,
    collapsed: input.collapsed,
    match,
    addRows: input.addRows ?? true,
  });
  const rows: Row[] = base;
  if (input.draft) {
    const at = draftSlot(base, input.draft);
    if (at >= 0) {
      const parent = input.draft.parentId ? nodes.get(input.draft.parentId) : undefined;
      rows.splice(at + 1, 0, { kind: "draft", key: DRAFT_KEY, projectId: input.draft.projectId, depth: parent ? parent.depth + 1 : 0 });
    }
  }
  const index = new Map<string, number>();
  rows.forEach((r, i) => index.set(r.key, i));

  // Counted over the projects in scope, so "3 of 22 tasks", the overdue count and the timeline's span don't shift
  // while you search or filter.
  const dates: Ymd[] = [];
  const onlyType = f.issueType?.trim().toLowerCase();
  let total = 0;
  let overdue = 0;
  for (const p of scope) {
    const pt = forest.get(p.id);
    if (!pt) continue;
    for (const n of pt.byId.values()) {
      if (onlyType && n.task.issueType.trim().toLowerCase() !== onlyType) continue;
      total++;
      if (isOverdue(n.task, today)) overdue++;
      const s = taskShape(n.task);
      if (s) dates.push(s.start, s.end);
    }
  }
  if (input.draft?.start) dates.push(input.draft.start);
  if (input.draft?.target) dates.push(input.draft.target);

  return {
    forest,
    rollups,
    nodes,
    projects,
    projectById: new Map(input.projects.map((p) => [p.id, p])),
    rows,
    index,
    dates,
    filtered: Boolean(match),
    counts: { tasks: total, shown: rows.filter((r) => r.kind === "task").length, overdue },
  };
}

/** The add row's key of a project (re-exported for the screen). */
export { addRowKey, projectRowKey };
