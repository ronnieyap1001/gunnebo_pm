/**
 * The Tasks board (Microsoft Planner style): the tasks of issue type Task, grouped into columns by status, task type,
 * person or project. Dropping a card in another column changes the field the board is grouped by.
 * Pure functions (no React), so they are tested on their own.
 */
import { isOverdue, isTaskDone, isTaskIssueType, TASK_TYPES } from "@/domain/gantt";
import type { Task, TaskStatus } from "@/domain/types";
import type { GanttProjectDTO } from "@/server/queries";
import { matchesFilters, PINNED_FILTERS, type FieldContext, type Match, type TaskFilter } from "./task-fields";

export const GROUP_BYS = ["status", "taskType", "actionBy", "project"] as const;
export type GroupBy = (typeof GROUP_BYS)[number];

export const GROUP_BY_LABELS: Readonly<Record<GroupBy, string>> = {
  status: "Progress",
  taskType: "Task type",
  actionBy: "Assigned to",
  project: "Project",
};

/** Planner's progress columns. Cancelled tasks sit with the completed ones. */
export const STATUS_COLUMNS: readonly { status: TaskStatus; label: string }[] = [
  { status: "OPEN", label: "Not started" },
  { status: "IN_PROGRESS", label: "In progress" },
  { status: "ON_HOLD", label: "On hold" },
  { status: "CLOSED", label: "Completed" },
];

export interface BoardColumn {
  /** Unique within the board. */
  key: string;
  label: string;
  /** What a card dropped here (or a task added here) gets; null = cards can't be dropped here. */
  patch: Record<string, unknown> | null;
  /** A task added in this column belongs to this project (grouped by project). */
  projectId?: string;
  tasks: Task[];
  /** Completed or cancelled tasks, listed apart under the open ones (not in the "Completed" column itself). */
  done: Task[];
}

export interface BoardFilters {
  search: string;
  /** Filters on any field (see task-fields.ts); those without a value filter nothing. */
  rules: readonly TaskFilter[];
  /** A task must match all the filters, or any one of them. Search and Late always apply on top. */
  match: Match;
  lateOnly: boolean;
}

export const NO_FILTERS: BoardFilters = { search: "", rules: PINNED_FILTERS, match: "all", lateOnly: false };

/** Cards in a column: late ones and the nearest due dates first, then those without a date, newest last. */
export function compareCards(a: Task, b: Task): number {
  const da = a.target ?? "9999-99-99";
  const db = b.target ?? "9999-99-99";
  const ta = a.targetTime || "24:00";
  const tb = b.targetTime || "24:00";
  return da < db ? -1 : da > db ? 1 : ta < tb ? -1 : ta > tb ? 1 : a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0;
}

/** The tasks the board shows: issue type Task, of a listed project, matching the filters. */
export function boardTasks(tasks: readonly Task[], f: BoardFilters, ctx: FieldContext): Task[] {
  const q = f.search.trim().toLowerCase();
  return tasks.filter((t) => {
    if (t.archived || !isTaskIssueType(t.issueType)) return false;
    const p = ctx.projectById.get(t.projectId);
    if (!p) return false;
    if (f.lateOnly && !isOverdue(t, ctx.today)) return false;
    if (!matchesFilters(t, f.rules, f.match, ctx)) return false;
    if (q) {
      const hay = [t.item, t.taskType, t.actionBy, t.section, t.category, t.note, t.progress, p.code, p.name].join("\n").toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function byText(a: string, b: string): number {
  return a.localeCompare(b, "en-GB", { sensitivity: "base" });
}

/** The columns of the board, each with its cards sorted: by `compare` when the person chose a sort, else by due date. */
export function buildColumns(
  tasks: readonly Task[],
  groupBy: GroupBy,
  projects: readonly GanttProjectDTO[],
  compare?: ((a: Task, b: Task) => number) | null,
): BoardColumn[] {
  const cols: BoardColumn[] = [];
  const add = (key: string, label: string, patch: Record<string, unknown> | null, projectId?: string) => {
    const c: BoardColumn = { key, label, patch, projectId, tasks: [], done: [] };
    cols.push(c);
    return c;
  };
  const place = (c: BoardColumn | undefined, t: Task, splitDone: boolean) => {
    if (!c) return;
    if (splitDone && isTaskDone(t.status)) c.done.push(t);
    else c.tasks.push(t);
  };

  switch (groupBy) {
    case "status": {
      const byStatus = new Map<TaskStatus, BoardColumn>();
      for (const s of STATUS_COLUMNS) byStatus.set(s.status, add(s.status, s.label, { status: s.status }));
      byStatus.set("CANCELLED", byStatus.get("CLOSED")!);
      for (const t of tasks) place(byStatus.get(t.status), t, false);
      break;
    }
    case "taskType": {
      const byType = new Map<string, BoardColumn>();
      for (const tt of TASK_TYPES) byType.set(tt.toLowerCase(), add(`type:${tt}`, tt, { taskType: tt }));
      const none = add("type:", "No type", { taskType: "" });
      for (const t of tasks) place(byType.get(t.taskType.trim().toLowerCase()) ?? none, t, true);
      break;
    }
    case "actionBy": {
      const names = new Map<string, string>();
      for (const t of tasks) {
        const v = t.actionBy.trim();
        if (v && !names.has(v.toLowerCase())) names.set(v.toLowerCase(), v);
      }
      const byPerson = new Map<string, BoardColumn>();
      byPerson.set("", add("by:", "Unassigned", { actionBy: "" }));
      for (const [k, v] of [...names].sort((a, b) => byText(a[1], b[1]))) byPerson.set(k, add(`by:${k}`, v, { actionBy: v }));
      for (const t of tasks) place(byPerson.get(t.actionBy.trim().toLowerCase()), t, true);
      break;
    }
    case "project": {
      const used = new Set(tasks.map((t) => t.projectId));
      const byProject = new Map<string, BoardColumn>();
      for (const p of projects) {
        // Projects without tasks only while they are live, so a first task can be added to them.
        if (!used.has(p.id) && p.status !== "ACTIVE" && p.status !== "ON_HOLD") continue;
        byProject.set(p.id, add(`project:${p.id}`, `${p.code} · ${p.name}`, null, p.id));
      }
      for (const t of tasks) place(byProject.get(t.projectId), t, true);
      break;
    }
  }
  for (const c of cols) {
    c.tasks.sort((a, b) => compare?.(a, b) || compareCards(a, b));
    c.done.sort((a, b) => compare?.(a, b) || byText(b.closeDate ?? "", a.closeDate ?? "") || compareCards(a, b));
  }
  return cols;
}

/** The change that moves a task into a column, or null when it is already there (or can't move there). */
export function dropPatch(t: Task, col: BoardColumn): Record<string, unknown> | null {
  if (!col.patch) return null;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(col.patch)) {
    const cur = (t as unknown as Record<string, unknown>)[k];
    if (k === "status" && v === "CLOSED" && isTaskDone(t.status)) continue;
    if (typeof cur === "string" && typeof v === "string" ? cur.trim().toLowerCase() !== v.trim().toLowerCase() : cur !== v) out[k] = v;
  }
  return Object.keys(out).length ? out : null;
}

/** "AT" for "Alex Tan", "PE" for "PE team", "?" for nobody. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

/** Shown on the start, due date and percent of a task with subtasks (rolled up from them, as on the Gantt). */
export const ROLLED_UP_HINT = "Calculated from subtasks";

/** Colours of task types (chips on cards, labels in the Grid). */
export const TASK_TYPE_STYLE: Readonly<Record<string, { chip: string; bar: string }>> = {
  "To do": { chip: "bg-purple-100 text-purple-900 dark:bg-purple-900/50 dark:text-purple-100", bar: "bg-purple-400" },
  "Follow up": { chip: "bg-amber-100 text-amber-900 dark:bg-amber-900/50 dark:text-amber-100", bar: "bg-amber-400" },
  Action: { chip: "bg-sky-100 text-sky-900 dark:bg-sky-900/50 dark:text-sky-100", bar: "bg-sky-500" },
  Info: { chip: "bg-zinc-200 text-zinc-800 dark:bg-zinc-700 dark:text-zinc-100", bar: "bg-zinc-400" },
};

const CATEGORY_CHIPS = [
  "bg-teal-100 text-teal-900 dark:bg-teal-900/50 dark:text-teal-100",
  "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/50 dark:text-emerald-100",
  "bg-rose-100 text-rose-900 dark:bg-rose-900/50 dark:text-rose-100",
  "bg-cyan-100 text-cyan-900 dark:bg-cyan-900/50 dark:text-cyan-100",
  "bg-lime-100 text-lime-900 dark:bg-lime-900/50 dark:text-lime-100",
  "bg-indigo-100 text-indigo-900 dark:bg-indigo-900/50 dark:text-indigo-100",
] as const;

/** A category's colour: always the same one for the same category. */
export function categoryChip(category: string): string {
  let h = 0;
  for (const c of category.toLowerCase()) h = (h * 31 + c.codePointAt(0)!) >>> 0;
  return CATEGORY_CHIPS[h % CATEGORY_CHIPS.length];
}

/** Planner's priority marks: a coloured dot (a bang for Urgent and Important). */
export const PRIORITY_DOT: Readonly<Record<string, string>> = {
  Urgent: "bg-red-600",
  Important: "bg-orange-500",
  Medium: "bg-green-600",
  Low: "bg-sky-600",
};

/**
 * Rows of the Grid view: every shown task by the chosen sorts (`compare`), else (and among equals) in the order it was
 * added, as in Planner's grid; completed ones in place.
 */
export function gridRows(tasks: readonly Task[], compare?: ((a: Task, b: Task) => number) | null): Task[] {
  return [...tasks].sort(
    (a, b) => compare?.(a, b) || (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}
