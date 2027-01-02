/**
 * The fields of the Tasks screen (the Grid's columns and the task name), and filtering and sorting by any of them, the
 * way Notion does it: a filter is a field, a condition and a value (a filter without a value filters nothing), several
 * filters match all or any; sorts apply in order, the first one first. Pure functions (no React), so they are tested on
 * their own.
 */
import { addDays, addMonths, formatYmd, isValidYmd, weekStart, ymdFromInstant } from "@/domain/dates";
import { effectivePriority, isTaskDone, isTaskStatus, PRIORITIES, TASK_STATUS_LABELS, TASK_TYPES } from "@/domain/gantt";
import { TASK_STATUSES, type Task, type Ymd } from "@/domain/types";
import type { GanttProjectDTO } from "@/server/queries";

// ---------------------------------------------------------------------------
// Fields
// ---------------------------------------------------------------------------

/** "choice": picked from a list. "person": a name, picked from the names in use. */
export type FieldKind = "text" | "choice" | "person" | "date" | "number";

export type GridColKey =
  | "start"
  | "closeDate"
  | "bucket"
  | "section"
  | "priority"
  | "taskType"
  | "category"
  | "actionBy"
  | "target"
  | "postponed"
  | "status"
  | "percent"
  | "progress"
  | "closingNote"
  | "note"
  | "baselineRevision"
  | "version"
  | "dateAdded"
  | "lastModified";

export type FieldKey = "item" | GridColKey;

export interface FieldDef {
  key: FieldKey;
  label: string;
  kind: FieldKind;
  /** Name in menus, when it differs from the header. */
  menuLabel?: string;
  /** Always has a value, so "is empty" is not offered. */
  required?: boolean;
}

export interface GridColDef extends FieldDef {
  key: GridColKey;
  width: number;
  title?: string;
}

/** Every column the grid can show, in order. Task name is always shown. */
export const GRID_COLUMNS: readonly GridColDef[] = [
  { key: "start", label: "Start", kind: "date", width: 98 },
  { key: "closeDate", label: "Finish", kind: "date", width: 98, title: "Close date: the day the task was completed", menuLabel: "Finish (close date)" },
  { key: "bucket", label: "Bucket", kind: "choice", width: 132, title: "The task's project; pick another to move the task", menuLabel: "Bucket (project)", required: true },
  { key: "section", label: "Section", kind: "choice", width: 120, title: "Section of the project; type #project/section in a task's name to set it" },
  { key: "priority", label: "Priority", kind: "choice", width: 104, required: true },
  { key: "taskType", label: "Task type", kind: "choice", width: 92 },
  { key: "category", label: "Category", kind: "choice", width: 100, title: "Type @category in a task's name to set it" },
  { key: "actionBy", label: "Assigned to", kind: "person", width: 140 },
  { key: "target", label: "Due", kind: "date", width: 176 },
  { key: "postponed", label: "Postponed", kind: "number", width: 104, title: "How many times the due date was postponed", menuLabel: "Postponed (times)", required: true },
  { key: "status", label: "Status", kind: "choice", width: 116, required: true },
  { key: "percent", label: "Percent", kind: "number", width: 88, required: true },
  { key: "progress", label: "Progress", kind: "text", width: 200, title: "Latest progress; every entry is in the task's log", menuLabel: "Progress (latest)" },
  { key: "closingNote", label: "Closing note", kind: "text", width: 200 },
  { key: "note", label: "Note", kind: "text", width: 200 },
  { key: "baselineRevision", label: "Baseline revision", kind: "text", width: 140 },
  { key: "version", label: "Version", kind: "text", width: 92 },
  { key: "dateAdded", label: "Date added", kind: "date", width: 116, required: true },
  { key: "lastModified", label: "Last modified", kind: "date", width: 128, required: true },
];

/** Shown until the person picks: the Planner columns. */
export const DEFAULT_GRID_COLUMNS: readonly GridColKey[] = ["start", "closeDate", "bucket", "priority", "taskType", "category", "actionBy", "target"];

export function isGridColKey(k: unknown): k is GridColKey {
  return typeof k === "string" && GRID_COLUMNS.some((c) => c.key === k);
}

/** Every field that can be filtered and sorted. */
export const TASK_FIELDS: readonly FieldDef[] = [{ key: "item", label: "Task name", kind: "text", required: true }, ...GRID_COLUMNS];

const FIELD_BY_KEY = new Map<string, FieldDef>(TASK_FIELDS.map((f) => [f.key, f]));

export function fieldDef(key: FieldKey): FieldDef {
  return FIELD_BY_KEY.get(key)!;
}

export function isFieldKey(k: unknown): k is FieldKey {
  return typeof k === "string" && FIELD_BY_KEY.has(k);
}

export interface FieldContext {
  today: Ymd;
  timeZone: string;
  projectById: ReadonlyMap<string, GanttProjectDTO>;
}

/** The calendar day of Last modified in the app's time zone. */
export function modifiedDay(t: Pick<Task, "lastModified">, timeZone: string): Ymd | null {
  if (!t.lastModified) return null;
  try {
    return ymdFromInstant(t.lastModified, timeZone);
  } catch {
    return null;
  }
}

/** A field's value to compare: "" or null when empty. Choices and people are compared by key (lower case). */
function valueOf(t: Task, key: FieldKey, ctx: FieldContext): string | number | null {
  switch (key) {
    case "bucket":
      return t.projectId;
    case "priority":
      return effectivePriority(t.priority);
    case "taskType":
    case "section":
    case "category":
    case "actionBy":
      return t[key].trim().toLowerCase();
    case "lastModified":
      return modifiedDay(t, ctx.timeZone);
    default:
      return t[key];
  }
}

// ---------------------------------------------------------------------------
// Conditions
// ---------------------------------------------------------------------------

export type FilterOp =
  | "is"
  | "isNot"
  | "contains"
  | "notContains"
  | "startsWith"
  | "endsWith"
  | "on"
  | "before"
  | "after"
  | "onOrBefore"
  | "onOrAfter"
  | "between"
  | "within"
  | "eq"
  | "neq"
  | "gt"
  | "lt"
  | "gte"
  | "lte"
  | "empty"
  | "notEmpty";

export interface OpDef {
  op: FilterOp;
  label: string;
  /** In the filter's button: "Due: before 5 Jan 2027" (default: the label). */
  short?: string;
}

const EMPTY_OPS: readonly OpDef[] = [
  { op: "empty", label: "Is empty" },
  { op: "notEmpty", label: "Is not empty" },
];
const LIST_OPS: readonly OpDef[] = [{ op: "is", label: "Is", short: "" }, { op: "isNot", label: "Is not", short: "not" }, ...EMPTY_OPS];

const OPS: Readonly<Record<FieldKind, readonly OpDef[]>> = {
  text: [
    { op: "contains", label: "Contains", short: "" },
    { op: "notContains", label: "Does not contain", short: "without" },
    { op: "is", label: "Is" },
    { op: "isNot", label: "Is not" },
    { op: "startsWith", label: "Starts with" },
    { op: "endsWith", label: "Ends with" },
    ...EMPTY_OPS,
  ],
  choice: LIST_OPS,
  person: LIST_OPS,
  date: [
    { op: "on", label: "Is", short: "" },
    { op: "before", label: "Is before", short: "before" },
    { op: "after", label: "Is after", short: "after" },
    { op: "onOrBefore", label: "Is on or before", short: "on or before" },
    { op: "onOrAfter", label: "Is on or after", short: "on or after" },
    { op: "between", label: "Is between", short: "" },
    { op: "within", label: "Is within", short: "" },
    ...EMPTY_OPS,
  ],
  number: [
    { op: "eq", label: "=" },
    { op: "neq", label: "≠" },
    { op: "gt", label: ">" },
    { op: "lt", label: "<" },
    { op: "gte", label: "≥" },
    { op: "lte", label: "≤" },
  ],
};

/** The conditions a field offers, the default one first. */
export function opsOf(field: FieldKey): readonly OpDef[] {
  const def = fieldDef(field);
  return def.required ? OPS[def.kind].filter((o) => o.op !== "empty" && o.op !== "notEmpty") : OPS[def.kind];
}

/** Dates that move with today. */
export const DATE_PRESETS = {
  today: { label: "Today", day: (t: Ymd) => t },
  tomorrow: { label: "Tomorrow", day: (t: Ymd) => addDays(t, 1) },
  yesterday: { label: "Yesterday", day: (t: Ymd) => addDays(t, -1) },
  weekAhead: { label: "One week from now", day: (t: Ymd) => addDays(t, 7) },
  weekAgo: { label: "One week ago", day: (t: Ymd) => addDays(t, -7) },
  monthAhead: { label: "One month from now", day: (t: Ymd) => addMonths(t, 1) },
  monthAgo: { label: "One month ago", day: (t: Ymd) => addMonths(t, -1) },
} as const satisfies Record<string, { label: string; day: (today: Ymd) => Ymd }>;

const monthStart = (d: Ymd): Ymd => `${d.slice(0, 7)}-01`;
const week = (t: Ymd, n: number): [Ymd, Ymd] => [addDays(weekStart(t), 7 * n), addDays(weekStart(t), 7 * n + 6)];
const month = (t: Ymd, n: number): [Ymd, Ymd] => [addMonths(monthStart(t), n), addDays(addMonths(monthStart(t), n + 1), -1)];

/** Periods that move with today (weeks start on Monday). */
export const DATE_PERIODS = {
  thisWeek: { label: "This week", range: (t: Ymd) => week(t, 0) },
  nextWeek: { label: "Next week", range: (t: Ymd) => week(t, 1) },
  lastWeek: { label: "Last week", range: (t: Ymd) => week(t, -1) },
  thisMonth: { label: "This month", range: (t: Ymd) => month(t, 0) },
  nextMonth: { label: "Next month", range: (t: Ymd) => month(t, 1) },
  lastMonth: { label: "Last month", range: (t: Ymd) => month(t, -1) },
  next7: { label: "The next 7 days", range: (t: Ymd) => [t, addDays(t, 7)] },
  next30: { label: "The next 30 days", range: (t: Ymd) => [t, addDays(t, 30)] },
  past7: { label: "The past 7 days", range: (t: Ymd) => [addDays(t, -7), t] },
  past30: { label: "The past 30 days", range: (t: Ymd) => [addDays(t, -30), t] },
} as const satisfies Record<string, { label: string; range: (today: Ymd) => [Ymd, Ymd] }>;

const own = <T extends object>(o: T, k: string | undefined): k is Extract<keyof T, string> => k !== undefined && Object.hasOwn(o, k);

/** The day a filter's date value stands for ("today", "2027-01-05"), or null. */
export function resolveDay(v: string | undefined, today: Ymd): Ymd | null {
  if (own(DATE_PRESETS, v)) return DATE_PRESETS[v].day(today);
  return v && isValidYmd(v) ? v : null;
}

function dayLabel(v: string): string {
  if (own(DATE_PRESETS, v)) return DATE_PRESETS[v].label.toLowerCase();
  return formatYmd(v);
}

// ---------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------

export interface TaskFilter {
  /** Unique in the list. */
  id: string;
  field: FieldKey;
  op: FilterOp;
  /**
   * Choices and people: the picked keys ("" = none). Text and numbers: one text. Dates: one date or preset, two for
   * "between" (either may be ""), a period for "within". Unused by "is empty".
   */
  value: readonly string[];
}

export type Match = "all" | "any";

/** The filters always on the bar, empty until used: the ones the screen has always had. */
export const PINNED_FILTERS: readonly TaskFilter[] = [
  { id: "bucket", field: "bucket", op: "is", value: [] },
  { id: "taskType", field: "taskType", op: "is", value: [] },
  { id: "actionBy", field: "actionBy", op: "is", value: [] },
];

export function isPinned(f: TaskFilter): boolean {
  return PINNED_FILTERS.some((p) => p.id === f.id);
}

export function newFilter(field: FieldKey, id: string): TaskFilter {
  return { id, field, op: opsOf(field)[0].op, value: [] };
}

type ValueShape = "none" | "list" | "text" | "number" | "day" | "days" | "period";

export function valueShape(field: FieldKey, op: FilterOp): ValueShape {
  if (op === "empty" || op === "notEmpty") return "none";
  switch (fieldDef(field).kind) {
    case "choice":
    case "person":
      return "list";
    case "number":
      return "number";
    case "date":
      return op === "between" ? "days" : op === "within" ? "period" : "day";
    default:
      return "text";
  }
}

/** The filter with another condition; its value is kept when it still fits. */
export function withOp(f: TaskFilter, op: FilterOp): TaskFilter {
  return { ...f, op, value: valueShape(f.field, op) === valueShape(f.field, f.op) ? f.value : [] };
}

function numberOf(v: string | undefined): number | null {
  const s = (v ?? "").trim().replace(/\s*[%×x]$/i, "").replace(",", ".");
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** False while the filter has no (usable) value yet: it then filters nothing. */
export function isActive(f: TaskFilter): boolean {
  switch (valueShape(f.field, f.op)) {
    case "none":
      return true;
    case "list":
      return f.value.length > 0;
    case "text":
      return Boolean(f.value[0]?.trim());
    case "number":
      return numberOf(f.value[0]) !== null;
    case "day":
      return resolveDay(f.value[0], "2000-01-01") !== null;
    case "days":
      return f.value.some((v) => resolveDay(v, "2000-01-01") !== null);
    case "period":
      return own(DATE_PERIODS, f.value[0]);
  }
}

function matches(t: Task, f: TaskFilter, ctx: FieldContext): boolean {
  const v = valueOf(t, f.field, ctx);
  const isEmpty = v === null || v === "";
  if (f.op === "empty") return isEmpty;
  if (f.op === "notEmpty") return !isEmpty;
  switch (valueShape(f.field, f.op)) {
    case "list": {
      const has = f.value.includes(String(v ?? ""));
      return f.op === "is" ? has : !has;
    }
    case "number": {
      const n = numberOf(f.value[0])!;
      const x = Number(v);
      if (f.op === "eq") return x === n;
      if (f.op === "neq") return x !== n;
      if (f.op === "gt") return x > n;
      if (f.op === "lt") return x < n;
      return f.op === "gte" ? x >= n : x <= n;
    }
    case "text": {
      const x = String(v ?? "").trim().toLowerCase();
      const q = f.value[0].trim().toLowerCase();
      if (f.op === "contains") return x.includes(q);
      if (f.op === "notContains") return !x.includes(q);
      if (f.op === "is") return x === q;
      if (f.op === "isNot") return x !== q;
      return f.op === "startsWith" ? x.startsWith(q) : x.endsWith(q);
    }
    case "day": {
      if (typeof v !== "string" || isEmpty) return false;
      const d = resolveDay(f.value[0], ctx.today)!;
      if (f.op === "on") return v === d;
      if (f.op === "before") return v < d;
      if (f.op === "after") return v > d;
      return f.op === "onOrBefore" ? v <= d : v >= d;
    }
    case "days": {
      if (typeof v !== "string" || isEmpty) return false;
      let from = resolveDay(f.value[0], ctx.today);
      let to = resolveDay(f.value[1], ctx.today);
      if (from && to && from > to) [from, to] = [to, from];
      return (!from || v >= from) && (!to || v <= to);
    }
    case "period": {
      if (typeof v !== "string" || isEmpty || !own(DATE_PERIODS, f.value[0])) return false;
      const [from, to] = DATE_PERIODS[f.value[0]].range(ctx.today);
      return v >= from && v <= to;
    }
    default:
      return true;
  }
}

/** True when the task passes the filters (those without a value are skipped). */
export function matchesFilters(t: Task, filters: readonly TaskFilter[], match: Match, ctx: FieldContext): boolean {
  const active = filters.filter(isActive);
  if (!active.length) return true;
  return match === "any" ? active.some((f) => matches(t, f, ctx)) : active.every((f) => matches(t, f, ctx));
}

export interface Option {
  /** The key filters store: "" = none. */
  id: string;
  label: string;
}

/** Sections and categories are free text: what can be picked is what tasks already have. */
export interface TagsInUse {
  section: readonly string[];
  category: readonly string[];
}
const NO_TAGS: TagsInUse = { section: [], category: [] };

/** Each text once (letter case ignored, the first spelling kept), A to Z. */
export function distinct(values: Iterable<string>): string[] {
  const m = new Map<string, string>();
  for (const raw of values) {
    const v = raw.trim();
    if (v && !m.has(v.toLowerCase())) m.set(v.toLowerCase(), v);
  }
  return [...m.values()].sort((a, b) => a.localeCompare(b, "en-GB", { numeric: true, sensitivity: "base" }));
}

/** What a "choice" or "person" filter offers. */
export function optionsOf(field: FieldKey, projects: readonly GanttProjectDTO[], people: readonly string[], inUse: TagsInUse = NO_TAGS): Option[] {
  switch (field) {
    case "bucket":
      return projects.map((p) => ({ id: p.id, label: `${p.code} · ${p.name}` }));
    case "priority":
      return PRIORITIES.map((p) => ({ id: p, label: p }));
    case "status":
      return TASK_STATUSES.map((s) => ({ id: s, label: TASK_STATUS_LABELS[s] }));
    case "taskType":
      return [...TASK_TYPES.map((t) => ({ id: t.toLowerCase(), label: t })), { id: "", label: "(no type)" }];
    case "section":
    case "category":
      return [...inUse[field].map((v) => ({ id: v.toLowerCase(), label: v })), { id: "", label: `(no ${field})` }];
    case "actionBy":
      return [{ id: "", label: "(unassigned)" }, ...people.map((p) => ({ id: p.toLowerCase(), label: p }))];
    default:
      return [];
  }
}

/** What an active filter's button says after the field name ("before 5 Jan 2027"); null while it has no value. */
export function describeFilter(f: TaskFilter, options: readonly Option[]): string | null {
  if (!isActive(f)) return null;
  const def = opsOf(f.field).find((o) => o.op === f.op);
  const op = def?.short ?? def?.label.toLowerCase() ?? "";
  const say = (value: string) => (op ? `${op} ${value}` : value);
  switch (valueShape(f.field, f.op)) {
    case "none":
      return op;
    case "list": {
      const chosen = options.filter((o) => f.value.includes(o.id));
      // Picks no longer offered still filter, so they count here too.
      const short = (o: Option) => (f.field === "bucket" ? o.label.split(" · ")[0] : o.label);
      return say(chosen.length === f.value.length && chosen.length <= 2 ? chosen.map(short).join(", ") : `${f.value.length} selected`);
    }
    case "days": {
      const [from, to] = f.value;
      if (from && to) return `${dayLabel(from)} – ${dayLabel(to)}`;
      return from ? `from ${dayLabel(from)}` : `until ${dayLabel(to)}`;
    }
    case "period":
      return own(DATE_PERIODS, f.value[0]) ? say(DATE_PERIODS[f.value[0]].label.toLowerCase()) : null;
    case "day":
      return say(dayLabel(f.value[0]));
    default:
      return say(f.value[0].trim());
  }
}

/**
 * What a task added while filters are on starts with, so it shows in the list it was added to (as in Notion): the
 * value of each "is" filter with one pick. Nothing when any one filter is enough.
 */
export function newTaskDefaults(filters: readonly TaskFilter[], match: Match, people: readonly string[], inUse: TagsInUse = NO_TAGS): { projectId: string | null; fields: Record<string, unknown> } {
  const active = filters.filter(isActive);
  const fields: Record<string, unknown> = {};
  let projectId: string | null = null;
  if (match === "any" && active.length > 1) return { projectId, fields };
  for (const f of active) {
    if (f.op !== "is" || f.value.length !== 1 || !f.value[0]) continue;
    const v = f.value[0];
    if (f.field === "bucket") projectId = v;
    else if (f.field === "priority") fields.priority = v;
    else if (f.field === "taskType") fields.taskType = TASK_TYPES.find((t) => t.toLowerCase() === v) ?? "";
    else if (f.field === "section" || f.field === "category") fields[f.field] = inUse[f.field].find((x) => x.toLowerCase() === v) ?? "";
    else if (f.field === "actionBy") fields.actionBy = people.find((p) => p.toLowerCase() === v) ?? "";
    else if (f.field === "status" && isTaskStatus(v) && !isTaskDone(v)) fields.status = v;
  }
  return { projectId, fields };
}

// ---------------------------------------------------------------------------
// Sorting
// ---------------------------------------------------------------------------

export type SortDir = "asc" | "desc";
export interface TaskSort {
  field: FieldKey;
  dir: SortDir;
}

/** What ascending and descending mean for a field. */
export function sortHint(field: FieldKey, dir: SortDir): string {
  const [first, last] = ((): [string, string] => {
    if (field === "priority") return ["Urgent", "Low"];
    if (field === "status") return ["Open", "Cancelled"];
    if (field === "taskType") return ["To do", "Info"];
    const kind = fieldDef(field).kind;
    return kind === "date" ? ["Earliest", "Latest"] : kind === "number" ? ["Low", "High"] : ["A", "Z"];
  })();
  return dir === "asc" ? `${first} → ${last}` : `${last} → ${first}`;
}

const text = (a: string, b: string) => a.localeCompare(b, "en-GB", { numeric: true, sensitivity: "base" });
const cmp = <T>(a: T, b: T) => (a < b ? -1 : a > b ? 1 : 0);

function compareBy(a: Task, b: Task, field: FieldKey, ctx: FieldContext): number {
  switch (field) {
    case "priority":
      return PRIORITIES.indexOf(effectivePriority(a.priority)) - PRIORITIES.indexOf(effectivePriority(b.priority));
    case "status":
      return TASK_STATUSES.indexOf(a.status) - TASK_STATUSES.indexOf(b.status);
    case "taskType": {
      const at = (t: Task) => TASK_TYPES.findIndex((x) => x.toLowerCase() === t.taskType.trim().toLowerCase());
      return at(a) - at(b);
    }
    case "bucket":
      return text(ctx.projectById.get(a.projectId)?.code ?? "", ctx.projectById.get(b.projectId)?.code ?? "");
    // By the time of day too; one without a time counts as the end of its day.
    case "target":
      return cmp(a.target ?? "", b.target ?? "") || cmp(a.targetTime || "24:00", b.targetTime || "24:00");
    // To the minute, not the day a filter compares.
    case "lastModified":
      return cmp(a.lastModified, b.lastModified);
    default: {
      const va = valueOf(a, field, ctx);
      const vb = valueOf(b, field, ctx);
      return typeof va === "string" && typeof vb === "string" && fieldDef(field).kind !== "date" ? text(va, vb) : cmp(va ?? "", vb ?? "");
    }
  }
}

/** Compares tasks by the sorts, in order. Tasks without a value come last, whichever way the field is sorted. */
export function taskComparator(sorts: readonly TaskSort[], ctx: FieldContext): (a: Task, b: Task) => number {
  return (a, b) => {
    for (const s of sorts) {
      const ea = [null, ""].includes(valueOf(a, s.field, ctx) as string | null);
      const eb = [null, ""].includes(valueOf(b, s.field, ctx) as string | null);
      if (ea || eb) {
        if (ea && eb) continue;
        return ea ? 1 : -1;
      }
      const c = compareBy(a, b, s.field, ctx);
      if (c) return s.dir === "asc" ? c : -c;
    }
    return 0;
  };
}

// ---------------------------------------------------------------------------
// Saved in the browser
// ---------------------------------------------------------------------------

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((s): s is string => typeof s === "string").slice(0, 500) : []);

/** Filters as saved (anything not understood is dropped); also reads the ones saved before every field had a filter. */
export function readFilters(raw: unknown): TaskFilter[] {
  if (!isObj(raw)) return [...PINNED_FILTERS];
  if (!Array.isArray(raw.rules)) {
    const old: Partial<Record<string, unknown>> = { bucket: raw.projects, taskType: raw.taskTypes, actionBy: raw.people };
    return PINNED_FILTERS.map((f) => ({ ...f, value: strings(old[f.id]) }));
  }
  const seen = new Set<string>();
  const out: TaskFilter[] = [];
  for (const r of raw.rules.slice(0, 50)) {
    if (!isObj(r) || typeof r.id !== "string" || seen.has(r.id) || !isFieldKey(r.field)) continue;
    const op = opsOf(r.field).find((o) => o.op === r.op)?.op;
    if (!op) continue;
    seen.add(r.id);
    out.push({ id: r.id, field: r.field, op, value: strings(r.value) });
  }
  // The pinned ones are always there.
  return [...PINNED_FILTERS.filter((p) => !seen.has(p.id)), ...out];
}

export function readSorts(raw: unknown): TaskSort[] {
  const out: TaskSort[] = [];
  for (const s of Array.isArray(raw) ? raw : []) {
    if (isObj(s) && isFieldKey(s.field) && !out.some((x) => x.field === s.field)) out.push({ field: s.field, dir: s.dir === "desc" ? "desc" : "asc" });
  }
  return out;
}
