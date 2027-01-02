/**
 * Gantt chart logic: task fields and the rules between them, the WBS outline, roll-ups of summary rows, moves in the
 * outline and the timeline scale. Pure TypeScript: no React, no Notion, and no clock (today is always a parameter).
 *
 * The chart works like the classic MS Project / Primavera P6 Gantt view:
 * - every project is a top-level group; its tasks nest under it (WBS 1, 1.1, 1.2, 2, …);
 * - a task with subtasks is a summary task: its dates span its subtasks and its percent is their duration-weighted
 *   average (it is shown, not typed);
 * - a task with a start and a target date is a bar; a task with only a target date (or issue type "Milestone") is a
 *   diamond on that date; a task with only a start is an open-ended stub.
 */
import { addDays, daysBetween, formatYmd, isValidYmd, MONTH_SHORT } from "./dates";
import { TASK_STATUSES, type Task, type TaskStatus, type Ymd } from "./types";

// ---------------------------------------------------------------------------
// Fields
// ---------------------------------------------------------------------------

export const TASK_STATUS_LABELS: Readonly<Record<TaskStatus, string>> = {
  OPEN: "Open",
  IN_PROGRESS: "In progress",
  ON_HOLD: "On hold",
  CLOSED: "Closed",
  CANCELLED: "Cancelled",
};

/** Colour family of each status (the milestone state colours: ns grey, ip blue, w amber, d green, na faded). */
export const TASK_STATUS_TONE: Readonly<Record<TaskStatus, "ns" | "ip" | "w" | "d" | "na">> = {
  OPEN: "ns",
  IN_PROGRESS: "ip",
  ON_HOLD: "w",
  CLOSED: "d",
  CANCELLED: "na",
};

/** The issue type of the to-dos listed on the Tasks page. Shown last in the Issue type list, below a divider. */
export const TASK_ISSUE_TYPE = "Task";

/**
 * Suggested issue types (the field is free text; types already used are suggested too). "Task" comes last: the
 * Issue type list shows it below a divider, apart from the other types.
 */
export const DEFAULT_ISSUE_TYPES: readonly string[] = ["Issue", "Risk", "Milestone", "Change request", "Decision", "Info", "Event", TASK_ISSUE_TYPE];

/** Issue types no longer suggested, even while old tasks still use them ("Action" is now a Task type). */
export const RETIRED_ISSUE_TYPES: readonly string[] = ["Action"];

/**
 * The Issue type suggestions: the defaults, then the other types in use (A–Z, first spelling kept, retired ones
 * left out), with "Task" always last.
 */
export function issueTypeSuggestions(inUse: readonly string[]): string[] {
  const known = new Set(DEFAULT_ISSUE_TYPES.map((t) => t.toLowerCase()));
  const retired = new Set(RETIRED_ISSUE_TYPES.map((t) => t.toLowerCase()));
  const extra = new Map<string, string>();
  for (const raw of inUse) {
    const v = raw.trim();
    const k = v.toLowerCase();
    if (v && !known.has(k) && !retired.has(k) && !extra.has(k)) extra.set(k, v);
  }
  const others = DEFAULT_ISSUE_TYPES.filter((t) => !isTaskIssueType(t));
  const sorted = [...extra.values()].sort((a, b) => a.localeCompare(b, "en-GB", { sensitivity: "base" }));
  return [...others, ...sorted, TASK_ISSUE_TYPE];
}

export function isTaskIssueType(issueType: string): boolean {
  return issueType.trim().toLowerCase() === TASK_ISSUE_TYPE.toLowerCase();
}

/** The kinds of task on the Tasks page. */
export const TASK_TYPES = ["To do", "Follow up", "Action", "Info"] as const;
export type TaskType = (typeof TASK_TYPES)[number];
/** The type of a task added on the Tasks page when none is typed. */
export const DEFAULT_TASK_TYPE: TaskType = "To do";

/** The task type with this text (letter case and "follow-up" / "followup" ignored), or null. */
export function canonicalTaskType(s: string): TaskType | null {
  const k = s.trim().toLowerCase().replace(/[\s_-]+/g, "");
  return TASK_TYPES.find((t) => t.toLowerCase().replace(/\s+/g, "") === k) ?? null;
}

/** Task priorities, highest first (as in Microsoft Planner). An unset priority counts as Medium. */
export const PRIORITIES = ["Urgent", "Important", "Medium", "Low"] as const;
export type Priority = (typeof PRIORITIES)[number];
export const DEFAULT_PRIORITY: Priority = "Medium";

/** The priority with this text (letter case ignored), or null. */
export function canonicalPriority(s: string): Priority | null {
  const k = s.trim().toLowerCase();
  return PRIORITIES.find((p) => p.toLowerCase() === k) ?? null;
}

/** The priority a task shows: its own, or Medium when none is set. */
export function effectivePriority(p: string | undefined): Priority {
  return canonicalPriority(p ?? "") ?? DEFAULT_PRIORITY;
}

/** An issue type that always draws a diamond. */
export const MILESTONE_ISSUE_TYPE = "Milestone";

export const TASK_LIMITS = {
  item: 500,
  issueType: 100,
  actionBy: 200,
  baselineRevision: 100,
  version: 100,
  section: 100,
  category: 100,
  progress: 20_000,
  closingNote: 20_000,
  note: 20_000,
} as const;

/** Deepest outline level a task can be indented to (WBS 1.1.1.1.1.1.1.1). */
export const MAX_TASK_DEPTH = 7;

/** The fields a person edits. Everything else (outline, timestamps, archive) is kept by the app. */
export type TaskFields = Pick<
  Task,
  | "item"
  | "issueType"
  | "taskType"
  | "priority"
  | "progress"
  | "start"
  | "target"
  | "targetTime"
  | "section"
  | "category"
  | "actionBy"
  | "percent"
  | "status"
  | "closingNote"
  | "note"
  | "baselineRevision"
  | "version"
  | "closeDate"
  | "dateAdded"
>;
export type TaskPatch = Partial<TaskFields>;

/** Field order of the classic task sheet (also the order of History details and the Excel export). */
export const TASK_FIELD_KEYS: readonly (keyof TaskFields)[] = [
  "issueType",
  "taskType",
  "priority",
  "item",
  "progress",
  "start",
  "target",
  "targetTime",
  "section",
  "category",
  "actionBy",
  "percent",
  "status",
  "closingNote",
  "note",
  "baselineRevision",
  "version",
  "closeDate",
  "dateAdded",
];

export const TASK_FIELD_LABELS: Readonly<Record<keyof TaskFields, string>> = {
  item: "Item",
  issueType: "Issue type",
  taskType: "Task type",
  priority: "Priority",
  progress: "Progress",
  start: "Start",
  target: "Target date",
  targetTime: "Due time",
  section: "Section",
  category: "Category",
  actionBy: "Action by",
  percent: "Percent",
  status: "Status",
  closingNote: "Closing note",
  note: "Note",
  baselineRevision: "Baseline revision",
  version: "Version",
  closeDate: "Close date",
  dateAdded: "Date added",
};

export function isTaskDone(status: TaskStatus): boolean {
  return status === "CLOSED" || status === "CANCELLED";
}

export function isTaskStatus(s: unknown): s is TaskStatus {
  return typeof s === "string" && (TASK_STATUSES as readonly string[]).includes(s);
}

/** Open (not closed or cancelled) and its target date has passed. */
export function isOverdue(t: Pick<Task, "status" | "target">, today: Ymd): boolean {
  return !isTaskDone(t.status) && t.target !== null && t.target < today;
}

export function isMilestoneType(issueType: string): boolean {
  return issueType.trim().toLowerCase() === MILESTONE_ISSUE_TYPE.toLowerCase();
}

/** Fields of a task created now (Date added and the start are today; no target date until someone sets one). */
export function newTaskFields(today: Ymd, item = ""): TaskFields {
  return {
    item,
    issueType: "",
    taskType: "",
    priority: "",
    progress: "",
    start: today,
    target: null,
    targetTime: "",
    section: "",
    category: "",
    actionBy: "",
    percent: 0,
    status: "OPEN",
    closingNote: "",
    note: "",
    baselineRevision: "",
    version: "",
    closeDate: null,
    dateAdded: today,
  };
}

export function taskFieldsOf(t: Task): TaskFields {
  return {
    item: t.item,
    issueType: t.issueType,
    taskType: t.taskType ?? "",
    priority: t.priority ?? "",
    progress: t.progress,
    start: t.start,
    target: t.target,
    targetTime: t.targetTime ?? "",
    section: t.section ?? "",
    category: t.category ?? "",
    actionBy: t.actionBy,
    percent: t.percent,
    status: t.status,
    closingNote: t.closingNote,
    note: t.note ?? "",
    baselineRevision: t.baselineRevision ?? "",
    version: t.version ?? "",
    closeDate: t.closeDate,
    dateAdded: t.dateAdded,
  };
}

// ---------------------------------------------------------------------------
// Checking input
// ---------------------------------------------------------------------------

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** One line of text: trimmed, inner whitespace collapsed. Null when it is not a string. */
function oneLine(v: unknown): string | null {
  return typeof v === "string" ? v.replace(/\s+/g, " ").trim() : null;
}

/** Multi-line text: Windows line breaks normalised, trailing space trimmed. Null when it is not a string. */
function multiLine(v: unknown): string | null {
  return typeof v === "string" ? v.replace(/\r\n?/g, "\n").trim() : null;
}

function dateOrNull(v: unknown, label: string): Parsed<Ymd | null> {
  if (v === null || v === "") return { ok: true, value: null };
  if (typeof v === "string" && isValidYmd(v)) return { ok: true, value: v };
  return fail(`${label} must be a date.`);
}

/** "9:05" → "09:05"; null when it is not a time of day. */
export function timeOfDay(s: string): string | null {
  const m = /^\s*([01]?\d|2[0-3]):([0-5]\d)\s*$/.exec(s);
  return m ? `${m[1].padStart(2, "0")}:${m[2]}` : null;
}

/**
 * Checks and cleans a patch typed by a person or sent by an automation. Unknown fields are refused; texts are
 * trimmed; percent is rounded to a whole number 0–100; dates are 'YYYY-MM-DD' or null (cleared).
 */
export function parseTaskPatch(input: unknown): Parsed<TaskPatch> {
  if (!isObj(input)) return fail("The change was not understood. Reload the page and try again.");
  const out: TaskPatch = {};
  for (const [key, raw] of Object.entries(input)) {
    if (raw === undefined) continue;
    switch (key) {
      case "item": {
        const s = oneLine(raw);
        if (s === null) return fail("Item must be text.");
        if (!s) return fail("Item can't be empty.");
        if (s.length > TASK_LIMITS.item) return fail(`Item is too long (maximum ${TASK_LIMITS.item} characters).`);
        out.item = s;
        break;
      }
      case "taskType": {
        const s = oneLine(raw ?? "");
        if (s === null) return fail("Task type must be text.");
        if (!s) {
          out.taskType = "";
          break;
        }
        const t = canonicalTaskType(s);
        if (!t) return fail(`Task type must be ${TASK_TYPES.join(", ").replace(/, ([^,]*)$/, " or $1")}.`);
        out.taskType = t;
        break;
      }
      case "priority": {
        const s = oneLine(raw ?? "");
        if (s === null) return fail("Priority must be text.");
        if (!s) {
          out.priority = "";
          break;
        }
        const p = canonicalPriority(s);
        if (!p) return fail(`Priority must be ${PRIORITIES.join(", ").replace(/, ([^,]*)$/, " or $1")}.`);
        out.priority = p;
        break;
      }
      case "baselineRevision":
      case "version":
      case "section":
      case "category":
      case "issueType":
      case "actionBy": {
        const s = oneLine(raw ?? "");
        const label = TASK_FIELD_LABELS[key];
        if (s === null) return fail(`${label} must be text.`);
        if (s.length > TASK_LIMITS[key]) return fail(`${label} is too long (maximum ${TASK_LIMITS[key]} characters).`);
        // Issue type is a Notion select (colour-coded, groupable there): Notion refuses commas in choices.
        if (key === "issueType" && s.includes(",")) return fail("Issue type can't contain a comma.");
        out[key] = s;
        break;
      }
      case "progress":
      case "closingNote":
      case "note": {
        const s = multiLine(raw ?? "");
        const label = TASK_FIELD_LABELS[key];
        if (s === null) return fail(`${label} must be text.`);
        if (s.length > TASK_LIMITS[key]) {
          return fail(`${label} is too long (maximum ${TASK_LIMITS[key].toLocaleString("en-GB")} characters).`);
        }
        out[key] = s;
        break;
      }
      case "start":
      case "target":
      case "closeDate": {
        const d = dateOrNull(raw, TASK_FIELD_LABELS[key]);
        if (!d.ok) return d;
        out[key] = d.value;
        break;
      }
      case "targetTime": {
        const s = oneLine(raw ?? "");
        const time = s === "" ? "" : timeOfDay(s ?? "");
        if (time === null) return fail("Due time must be a time such as 15:00.");
        out.targetTime = time;
        break;
      }
      case "dateAdded": {
        if (typeof raw !== "string" || !isValidYmd(raw)) return fail("Date added must be a date.");
        out.dateAdded = raw;
        break;
      }
      case "percent": {
        const n = typeof raw === "string" && raw.trim() !== "" ? Number(raw.trim().replace(/\s*%$/, "").replace(",", ".")) : raw;
        if (typeof n !== "number" || !Number.isFinite(n) || n < 0 || n > 100) return fail("Percent must be a number from 0 to 100.");
        out.percent = Math.round(n);
        break;
      }
      case "status": {
        if (!isTaskStatus(raw)) return fail("Status must be Open, In progress, On hold, Closed or Cancelled.");
        out.status = raw;
        break;
      }
      default:
        return fail(`"${key}" is not a task field.`);
    }
  }
  return { ok: true, value: out };
}

// ---------------------------------------------------------------------------
// Rules between fields
// ---------------------------------------------------------------------------

function has(patch: TaskPatch, key: keyof TaskFields): boolean {
  return Object.prototype.hasOwnProperty.call(patch, key) && patch[key] !== undefined;
}

/**
 * The change that is actually saved: the person's patch plus the fields that follow from it, without no-ops.
 *
 * - Status Closed fills Close date with today (when empty) and sets 100 %; Cancelled fills Close date.
 * - Reopening (Closed / Cancelled back to Open, In progress or On hold) clears Close date.
 * - Percent: 100 closes an open task; some progress moves an Open task to In progress; less than 100 on a closed task
 *   reopens it as In progress.
 * - A close date typed on an open task closes it (100 %).
 * - Without a target date there is no due time.
 * - A target date before the start moves the start to it. A start after the target moves the target with it, so the
 *   task keeps its length (as in MS Project). Both typed the wrong way round is refused.
 *
 * Fields the person typed are never overridden by a rule.
 */
export function applyTaskRules(before: TaskFields, patch: TaskPatch, today: Ymd): Parsed<TaskPatch> {
  const status0 = before.status;
  let status: TaskStatus = has(patch, "status") ? patch.status! : status0;
  let percent = has(patch, "percent") ? patch.percent! : before.percent;
  let closeDate = has(patch, "closeDate") ? (patch.closeDate ?? null) : before.closeDate;

  if (!has(patch, "status")) {
    if (has(patch, "percent") && percent !== before.percent) {
      if (percent >= 100 && !isTaskDone(status)) status = "CLOSED";
      else if (percent < 100 && status === "CLOSED") status = "IN_PROGRESS";
      else if (percent > 0 && status === "OPEN") status = "IN_PROGRESS";
    }
    if (has(patch, "closeDate") && closeDate && !before.closeDate && !isTaskDone(status)) status = "CLOSED";
  }

  if (status !== status0) {
    if (status === "CLOSED") {
      if (!has(patch, "percent")) percent = 100;
      if (!has(patch, "closeDate") && !closeDate) closeDate = today;
    } else if (status === "CANCELLED") {
      if (!has(patch, "closeDate") && !closeDate) closeDate = today;
    } else if (isTaskDone(status0) && !has(patch, "closeDate")) {
      closeDate = null;
    }
  }

  let start = has(patch, "start") ? (patch.start ?? null) : before.start;
  let target = has(patch, "target") ? (patch.target ?? null) : before.target;
  if (start && target && target < start && (has(patch, "start") || has(patch, "target"))) {
    if (has(patch, "start") && has(patch, "target")) return fail("The start date is after the target date.");
    if (has(patch, "target")) {
      start = target;
    } else {
      const length = before.start && before.target && before.target >= before.start ? daysBetween(before.start, before.target) : 0;
      target = addDays(start, length);
    }
  }

  const merged: TaskFields = { ...before, ...stripUndefined(patch), status, percent, closeDate, start, target };
  if (!target) merged.targetTime = "";
  const out: TaskPatch = {};
  for (const k of TASK_FIELD_KEYS) {
    if (merged[k] !== before[k]) (out as Record<string, unknown>)[k] = merged[k];
  }
  return { ok: true, value: out };
}

function stripUndefined(p: TaskPatch): TaskPatch {
  const out: TaskPatch = {};
  for (const [k, v] of Object.entries(p)) if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  return out;
}

// ---------------------------------------------------------------------------
// Postponing the due date
// ---------------------------------------------------------------------------

/** Longest reason that can be given with a postponement. */
export const POSTPONE_REASON_MAX = 500;

/** Why this task can't be postponed now, or null when it can. */
export function postponeBlocked(t: Pick<Task, "status" | "target">): string | null {
  if (isTaskDone(t.status)) return "This task is completed. Reopen it to postpone it.";
  if (!t.target) return "This task has no due date yet. Set one first.";
  return null;
}

/** The date a postponement counts from: the due date, or today once that has passed ("+1 week" is always ahead). */
export function postponeBase(target: Ymd, today: Ymd): Ymd {
  return target < today ? today : target;
}

/** Checks a postponement: the task has a due date, is not completed, and the new date is later. */
export function parsePostpone(
  t: Pick<Task, "status" | "target">,
  input: { target: unknown; reason?: unknown },
): Parsed<{ from: Ymd; to: Ymd; reason: string }> {
  const blocked = postponeBlocked(t);
  if (blocked || !t.target) return fail(blocked ?? "");
  if (typeof input.target !== "string" || !isValidYmd(input.target)) return fail("Choose the new due date.");
  if (input.target <= t.target) return fail(`Choose a date after the current due date (${formatYmd(t.target)}).`);
  const reason = oneLine(input.reason ?? "");
  if (reason === null) return fail("The reason must be text.");
  if (reason.length > POSTPONE_REASON_MAX) return fail(`The reason is too long (maximum ${POSTPONE_REASON_MAX} characters).`);
  return { ok: true, value: { from: t.target, to: input.target, reason } };
}

/** "Open → Closed" style text of one field's value (History, toasts). */
export function displayTaskField(key: keyof TaskFields, value: TaskFields[keyof TaskFields]): string {
  if (value === null || value === undefined || value === "") return "—";
  switch (key) {
    case "start":
    case "target":
    case "closeDate":
    case "dateAdded":
      return formatYmd(String(value));
    case "percent":
      return `${value} %`;
    case "status":
      return TASK_STATUS_LABELS[value as TaskStatus] ?? String(value);
    default:
      return String(value);
  }
}

// ---------------------------------------------------------------------------
// The outline (WBS)
// ---------------------------------------------------------------------------

export interface TaskNode {
  task: Task;
  parent: TaskNode | null;
  children: TaskNode[];
  /** 0 = top level of the project. */
  depth: number;
  /** Outline number: "1", "1.2", "1.2.3". */
  wbs: string;
}

export interface ProjectTasks {
  projectId: string;
  roots: TaskNode[];
  byId: Map<string, TaskNode>;
}

function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Sibling order: Order, then creation time, then id (so equal orders never shuffle). */
export function compareSiblings(a: Pick<Task, "order" | "createdAt" | "id">, b: Pick<Task, "order" | "createdAt" | "id">): number {
  return a.order - b.order || cmp(a.createdAt, b.createdAt) || cmp(a.id, b.id);
}

/**
 * Each project's outline from its tasks (archived tasks are left out). A task whose parent is missing, archived, in
 * another project or part of a loop becomes a top-level task: nothing is ever hidden.
 */
export function buildTaskForest(tasks: readonly Task[]): Map<string, ProjectTasks> {
  const byProject = new Map<string, Task[]>();
  for (const t of tasks) {
    if (t.archived) continue;
    const list = byProject.get(t.projectId);
    if (list) list.push(t);
    else byProject.set(t.projectId, [t]);
  }
  const forest = new Map<string, ProjectTasks>();
  for (const [projectId, list] of byProject) forest.set(projectId, buildProjectTasks(projectId, list));
  return forest;
}

function buildProjectTasks(projectId: string, list: Task[]): ProjectTasks {
  const ids = new Set(list.map((t) => t.id));
  const kids = new Map<string | null, Task[]>();
  for (const t of list) {
    const p = t.parentId && t.parentId !== t.id && ids.has(t.parentId) ? t.parentId : null;
    const arr = kids.get(p);
    if (arr) arr.push(t);
    else kids.set(p, [t]);
  }
  for (const arr of kids.values()) arr.sort(compareSiblings);

  const byId = new Map<string, TaskNode>();
  const roots: TaskNode[] = [];
  const attach = (t: Task, parent: TaskNode | null): TaskNode => {
    const node: TaskNode = { task: t, parent, children: [], depth: parent ? parent.depth + 1 : 0, wbs: "" };
    byId.set(t.id, node);
    const stack: TaskNode[] = [node];
    while (stack.length) {
      const n = stack.pop()!;
      for (const c of kids.get(n.task.id) ?? []) {
        if (byId.has(c.id)) continue;
        const child: TaskNode = { task: c, parent: n, children: [], depth: n.depth + 1, wbs: "" };
        byId.set(c.id, child);
        n.children.push(child);
        stack.push(child);
      }
    }
    return node;
  };
  for (const t of kids.get(null) ?? []) roots.push(attach(t, null));
  // Tasks in a parent loop are not reachable from the top level: the first of them (in sibling order) becomes a root.
  if (byId.size < list.length) {
    for (const t of [...list].sort(compareSiblings)) if (!byId.has(t.id)) roots.push(attach(t, null));
  }
  const number = (nodes: TaskNode[], prefix: string) => {
    nodes.forEach((n, i) => {
      n.wbs = prefix ? `${prefix}.${i + 1}` : String(i + 1);
      number(n.children, n.wbs);
    });
  };
  number(roots, "");
  return { projectId, roots, byId };
}

/** Nodes of a subtree, the node itself first (display order). */
export function subtree(node: TaskNode): TaskNode[] {
  const out: TaskNode[] = [];
  const walk = (n: TaskNode) => {
    out.push(n);
    for (const c of n.children) walk(c);
  };
  walk(node);
  return out;
}

/** All nodes of a project in display order. */
export function allNodes(pt: ProjectTasks): TaskNode[] {
  return pt.roots.flatMap(subtree);
}

export function isDescendant(ancestor: TaskNode, node: TaskNode | null): boolean {
  for (let n = node; n; n = n.parent) if (n === ancestor) return true;
  return false;
}

// ---------------------------------------------------------------------------
// Roll-ups (summary tasks and projects)
// ---------------------------------------------------------------------------

export interface Rollup {
  /** Earliest start (or date) of the subtree's leaf tasks. */
  start: Ymd | null;
  /** Latest target (or date) of the subtree's leaf tasks. */
  target: Ymd | null;
  /** Duration-weighted percent complete of the leaf tasks (cancelled tasks left out). */
  percent: number;
  /** Leaf tasks counted in `percent`. */
  weighted: number;
}

interface Acc {
  lo: Ymd | null;
  hi: Ymd | null;
  w: number;
  wp: number;
  n: number;
}

/** Calendar days a task covers (start and target included); 1 when it has fewer than two dates. */
export function taskLengthDays(start: Ymd | null, target: Ymd | null): number {
  if (start && target && target >= start) return daysBetween(start, target) + 1;
  return 1;
}

/** Monday to Friday between two dates (both included). */
export function workingDays(start: Ymd, end: Ymd): number {
  if (end < start) return 0;
  const total = daysBetween(start, end) + 1;
  const full = Math.floor(total / 7);
  let n = full * 5;
  const first = weekdayOf(start);
  for (let i = 0; i < total % 7; i++) if ((first + i) % 7 < 5) n++;
  return n;
}

function leafAcc(t: Task): Acc {
  const lo = t.start ?? t.target;
  const hi = t.target ?? t.start;
  if (t.status === "CANCELLED") return { lo, hi, w: 0, wp: 0, n: 0 };
  const w = taskLengthDays(t.start, t.target);
  return { lo, hi, w, wp: w * t.percent, n: 1 };
}

function merge(a: Acc, b: Acc): Acc {
  return {
    lo: a.lo && b.lo ? (a.lo < b.lo ? a.lo : b.lo) : (a.lo ?? b.lo),
    hi: a.hi && b.hi ? (a.hi > b.hi ? a.hi : b.hi) : (a.hi ?? b.hi),
    w: a.w + b.w,
    wp: a.wp + b.wp,
    n: a.n + b.n,
  };
}

const EMPTY_ACC: Acc = { lo: null, hi: null, w: 0, wp: 0, n: 0 };

function toRollup(acc: Acc, own?: Task): Rollup {
  const hasDates = acc.lo !== null || acc.hi !== null;
  return {
    start: hasDates ? acc.lo : (own?.start ?? null),
    target: hasDates ? acc.hi : (own?.target ?? null),
    percent: acc.w > 0 ? Math.round(acc.wp / acc.w) : (own?.percent ?? 0),
    weighted: acc.n,
  };
}

/**
 * Roll-ups of every node with subtasks, and of every project (key `project:<id>`). Leaf tasks are not in the map:
 * they show their own values.
 */
export function rollupForest(forest: Map<string, ProjectTasks>): Map<string, Rollup> {
  const out = new Map<string, Rollup>();
  const visit = (n: TaskNode): Acc => {
    if (n.children.length === 0) return leafAcc(n.task);
    const acc = n.children.map(visit).reduce(merge, EMPTY_ACC);
    out.set(n.task.id, toRollup(acc, n.task));
    return acc;
  };
  for (const [projectId, pt] of forest) {
    const acc = pt.roots.map(visit).reduce(merge, EMPTY_ACC);
    out.set(projectRollupKey(projectId), toRollup(acc));
  }
  return out;
}

export function projectRollupKey(projectId: string): string {
  return `project:${projectId}`;
}

// ---------------------------------------------------------------------------
// Visible rows
// ---------------------------------------------------------------------------

export type GanttRow =
  | { kind: "project"; key: string; projectId: string }
  | { kind: "task"; key: string; projectId: string; node: TaskNode }
  | { kind: "add"; key: string; projectId: string };

export function projectRowKey(projectId: string): string {
  return `p:${projectId}`;
}

export function addRowKey(projectId: string): string {
  return `add:${projectId}`;
}

/**
 * The rows on screen, in order: each project, then its tasks (outline order), then its "add a task" row.
 * `collapsed` holds task ids and project row keys. With `match`, only matching tasks and the summary tasks above them
 * are shown (as MS Project's "show related summary rows").
 */
export function visibleRows(input: {
  projectIds: readonly string[];
  forest: Map<string, ProjectTasks>;
  collapsed: ReadonlySet<string>;
  match?: (t: Task) => boolean;
  addRows?: boolean;
}): GanttRow[] {
  const rows: GanttRow[] = [];
  const keep = new Map<string, boolean>();
  const kept = (n: TaskNode): boolean => {
    const known = keep.get(n.task.id);
    if (known !== undefined) return known;
    let k = input.match ? input.match(n.task) : true;
    for (const c of n.children) if (kept(c)) k = true;
    keep.set(n.task.id, k);
    return k;
  };
  const walk = (projectId: string, nodes: TaskNode[]) => {
    for (const n of nodes) {
      if (input.match && !kept(n)) continue;
      rows.push({ kind: "task", key: n.task.id, projectId, node: n });
      if (n.children.length && !input.collapsed.has(n.task.id)) walk(projectId, n.children);
    }
  };
  for (const projectId of input.projectIds) {
    rows.push({ kind: "project", key: projectRowKey(projectId), projectId });
    if (input.collapsed.has(projectRowKey(projectId))) continue;
    walk(projectId, input.forest.get(projectId)?.roots ?? []);
    if (input.addRows) rows.push({ kind: "add", key: addRowKey(projectId), projectId });
  }
  return rows;
}

/** Text search over a task's own fields (case-insensitive). */
export function taskMatchesText(t: Task, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [t.item, t.issueType, t.taskType ?? "", t.actionBy, t.progress, t.closingNote, t.note ?? "", t.baselineRevision ?? "", t.version ?? "", t.section ?? "", t.category ?? ""].some((s) => s.toLowerCase().includes(q));
}

// ---------------------------------------------------------------------------
// Moving in the outline
// ---------------------------------------------------------------------------

/** Where a task goes: under `parentId` (null = top level), right after sibling `afterId` (null = first). */
export interface Placement {
  parentId: string | null;
  afterId: string | null;
}

function siblingsOf(pt: ProjectTasks, n: TaskNode): TaskNode[] {
  return n.parent ? n.parent.children : pt.roots;
}

function height(n: TaskNode): number {
  return n.children.length ? 1 + Math.max(...n.children.map(height)) : 0;
}

/** Indent (MS Project): the task becomes the last subtask of the task above it at the same level. */
export function indentPlacement(pt: ProjectTasks, taskId: string): Placement | null {
  const n = pt.byId.get(taskId);
  if (!n) return null;
  const sibs = siblingsOf(pt, n);
  const i = sibs.indexOf(n);
  if (i <= 0) return null;
  const prev = sibs[i - 1];
  if (prev.depth + 1 + height(n) > MAX_TASK_DEPTH) return null;
  const last = prev.children[prev.children.length - 1];
  return { parentId: prev.task.id, afterId: last ? last.task.id : null };
}

/** Outdent: the task moves up one level, right after its former summary task. Its own subtasks go with it. */
export function outdentPlacement(pt: ProjectTasks, taskId: string): Placement | null {
  const n = pt.byId.get(taskId);
  if (!n?.parent) return null;
  return { parentId: n.parent.parent ? n.parent.parent.task.id : null, afterId: n.parent.task.id };
}

export function moveUpPlacement(pt: ProjectTasks, taskId: string): Placement | null {
  const n = pt.byId.get(taskId);
  if (!n) return null;
  const sibs = siblingsOf(pt, n);
  const i = sibs.indexOf(n);
  if (i <= 0) return null;
  return { parentId: n.parent ? n.parent.task.id : null, afterId: i >= 2 ? sibs[i - 2].task.id : null };
}

export function moveDownPlacement(pt: ProjectTasks, taskId: string): Placement | null {
  const n = pt.byId.get(taskId);
  if (!n) return null;
  const sibs = siblingsOf(pt, n);
  const i = sibs.indexOf(n);
  if (i < 0 || i >= sibs.length - 1) return null;
  return { parentId: n.parent ? n.parent.task.id : null, afterId: sibs[i + 1].task.id };
}

/** Smallest gap between two orders before the siblings are renumbered. */
export const ORDER_EPSILON = 1e-6;

/**
 * The order that puts a task right after `afterId` among `siblings` (sorted, without the task itself), or null when
 * the gap is too small and the siblings must be renumbered first (see renumberedOrders). An unknown `afterId` puts
 * the task last.
 */
export function orderForPlacement(siblings: readonly Pick<Task, "id" | "order">[], afterId: string | null): number | null {
  let i: number;
  if (afterId === null) i = -1;
  else {
    i = siblings.findIndex((s) => s.id === afterId);
    if (i < 0) i = siblings.length - 1;
  }
  const prev = i >= 0 ? siblings[i] : undefined;
  const next = siblings[i + 1];
  if (prev && next) return next.order - prev.order > ORDER_EPSILON ? (prev.order + next.order) / 2 : null;
  if (prev) return prev.order + 1;
  if (next) return next.order - 1;
  return 1;
}

/** Orders 1, 2, 3, … for the siblings with `movingId` placed right after `afterId` (null = first). */
export function renumberedOrders(siblings: readonly Pick<Task, "id">[], movingId: string, afterId: string | null): Map<string, number> {
  const ids = siblings.map((s) => s.id).filter((id) => id !== movingId);
  const at = afterId === null ? 0 : ids.indexOf(afterId) + 1 || ids.length;
  ids.splice(at, 0, movingId);
  return new Map(ids.map((id, i) => [id, i + 1]));
}

// ---------------------------------------------------------------------------
// Timeline scale
// ---------------------------------------------------------------------------

export const GANTT_SCALES = ["day", "week", "month", "quarter"] as const;
export type GanttScale = (typeof GANTT_SCALES)[number];

export const GANTT_SCALE_LABELS: Readonly<Record<GanttScale, string>> = {
  day: "Days",
  week: "Weeks",
  month: "Months",
  quarter: "Quarters",
};

/** Width of one calendar day on screen, per zoom level. */
export const PX_PER_DAY: Readonly<Record<GanttScale, number>> = { day: 26, week: 12, month: 3.6, quarter: 1.4 };

const EPOCH = "1970-01-01"; // a Thursday

/** 0 = Monday … 6 = Sunday. */
export function weekdayOf(ymd: Ymd): number {
  return (((daysBetween(EPOCH, ymd) + 3) % 7) + 7) % 7;
}

/** ISO-8601 week number (weeks start on Monday; week 1 holds the first Thursday of the year). */
export function isoWeek(ymd: Ymd): number {
  const thursday = addDays(ymd, 3 - weekdayOf(ymd));
  const jan1 = `${thursday.slice(0, 4)}-01-01`;
  return Math.floor(daysBetween(jan1, thursday) / 7) + 1;
}

type Unit = "day" | "week" | "month" | "quarter" | "year";

function parts(ymd: Ymd): { y: number; m: number } {
  return { y: Number(ymd.slice(0, 4)), m: Number(ymd.slice(5, 7)) };
}

function ymdOf(y: number, m: number): Ymd {
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-01`;
}

export function startOfUnit(ymd: Ymd, unit: Unit): Ymd {
  const { y, m } = parts(ymd);
  switch (unit) {
    case "day":
      return ymd;
    case "week":
      return addDays(ymd, -weekdayOf(ymd));
    case "month":
      return ymdOf(y, m);
    case "quarter":
      return ymdOf(y, m - ((m - 1) % 3));
    case "year":
      return ymdOf(y, 1);
  }
}

export function nextUnit(ymd: Ymd, unit: Unit): Ymd {
  const s = startOfUnit(ymd, unit);
  const { y, m } = parts(s);
  switch (unit) {
    case "day":
      return addDays(s, 1);
    case "week":
      return addDays(s, 7);
    case "month":
      return m === 12 ? ymdOf(y + 1, 1) : ymdOf(y, m + 1);
    case "quarter":
      return m >= 10 ? ymdOf(y + 1, 1) : ymdOf(y, m + 3);
    case "year":
      return ymdOf(y + 1, 1);
  }
}

const TIERS: Readonly<Record<GanttScale, { top: Unit; bottom: Unit; before: number; after: number }>> = {
  day: { top: "month", bottom: "day", before: 7, after: 28 },
  week: { top: "month", bottom: "week", before: 14, after: 70 },
  month: { top: "year", bottom: "month", before: 31, after: 120 },
  quarter: { top: "year", bottom: "quarter", before: 92, after: 365 },
};

/** The dates the chart covers: [start, end), whole bottom-tier units. */
export interface TimelineRange {
  start: Ymd;
  /** Exclusive. */
  end: Ymd;
  days: number;
}

/**
 * The chart's date range: today and every date shown, with some room before and after, at least `minDays` long (so
 * the chart fills the screen), aligned to whole weeks / months / quarters of the zoom level.
 */
export function timelineRange(dates: readonly (Ymd | null | undefined)[], today: Ymd, scale: GanttScale, minDays = 0): TimelineRange {
  let lo = today;
  let hi = today;
  for (const d of dates) {
    if (!d || !isValidYmd(d)) continue;
    if (d < lo) lo = d;
    if (d > hi) hi = d;
  }
  const tier = TIERS[scale];
  const unit = tier.bottom === "day" ? "week" : tier.bottom;
  const start = startOfUnit(addDays(lo, -tier.before), unit);
  let end = addDays(hi, tier.after);
  const minEnd = addDays(start, Math.max(0, Math.ceil(minDays)));
  if (end < minEnd) end = minEnd;
  end = startOfUnit(end, unit) === end ? end : nextUnit(end, unit);
  return { start, end, days: daysBetween(start, end) };
}

export interface HeaderCell {
  start: Ymd;
  /** Days of this cell inside the range. */
  days: number;
  label: string;
  /** Longer text (tooltip). */
  title: string;
}

const MONTH_LONG = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const WEEKDAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

function cellLabel(unit: Unit, s: Ymd, scale: GanttScale): { label: string; title: string } {
  const { y, m } = parts(s);
  const d = Number(s.slice(8, 10));
  switch (unit) {
    case "day":
      return { label: String(d), title: `${WEEKDAY_SHORT[weekdayOf(s)]} ${formatYmd(s)}` };
    case "week": {
      const end = addDays(s, 6);
      return { label: `${d} ${MONTH_SHORT[m - 1]}`, title: `Week ${isoWeek(s)}: ${formatYmd(s)} – ${formatYmd(end)}` };
    }
    case "month":
      return scale === "day"
        ? { label: `${MONTH_LONG[m - 1]} ${y}`, title: `${MONTH_LONG[m - 1]} ${y}` }
        : scale === "week"
          ? { label: `${MONTH_SHORT[m - 1]} ${y}`, title: `${MONTH_LONG[m - 1]} ${y}` }
          : { label: MONTH_SHORT[m - 1], title: `${MONTH_LONG[m - 1]} ${y}` };
    case "quarter": {
      const q = Math.floor((m - 1) / 3) + 1;
      return { label: `Q${q}`, title: `Q${q} ${y}` };
    }
    case "year":
      return { label: String(y), title: String(y) };
  }
}

function cells(range: TimelineRange, unit: Unit, scale: GanttScale): HeaderCell[] {
  const out: HeaderCell[] = [];
  for (let s = startOfUnit(range.start, unit); s < range.end; s = nextUnit(s, unit)) {
    const from = s < range.start ? range.start : s;
    const next = nextUnit(s, unit);
    const to = next > range.end ? range.end : next;
    const days = daysBetween(from, to);
    if (days > 0) out.push({ start: from, days, ...cellLabel(unit, s, scale) });
  }
  return out;
}

/** The two header rows of the chart (e.g. months over days). */
export function headerTiers(range: TimelineRange, scale: GanttScale): { top: HeaderCell[]; bottom: HeaderCell[] } {
  const t = TIERS[scale];
  return { top: cells(range, t.top, scale), bottom: cells(range, t.bottom, scale) };
}

// ---------------------------------------------------------------------------
// Shapes on the chart
// ---------------------------------------------------------------------------

/**
 * What a task draws: a bar from start to target (both days included), a milestone diamond on one date, or a stub
 * (only a start: open-ended, one day long). Null when the task has no dates.
 */
export type TaskShape = { kind: "bar" | "stub"; start: Ymd; end: Ymd } | { kind: "milestone"; start: Ymd; end: Ymd };

export function taskShape(t: Pick<Task, "start" | "target" | "issueType">): TaskShape | null {
  const start = t.start && isValidYmd(t.start) ? t.start : null;
  const target = t.target && isValidYmd(t.target) ? t.target : null;
  if (isMilestoneType(t.issueType) && (target || start)) {
    const d = (target ?? start)!;
    return { kind: "milestone", start: d, end: d };
  }
  if (start && target) return target >= start ? { kind: "bar", start, end: target } : { kind: "bar", start: target, end: start };
  if (target) return { kind: "milestone", start: target, end: target };
  if (start) return { kind: "stub", start, end: start };
  return null;
}

/** Duration text for tooltips: "12 days (10 working days)", "1 day". */
export function durationText(start: Ymd, end: Ymd): string {
  const days = daysBetween(start, end) + 1;
  const work = workingDays(start, end);
  const d = `${days} ${days === 1 ? "day" : "days"}`;
  return work === days ? d : `${d} (${work} working ${work === 1 ? "day" : "days"})`;
}
