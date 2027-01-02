import { describe, expect, it } from "vitest";
import { buildColumns, gridRows } from "@/components/tasks/board-model";
import {
  DATE_PERIODS,
  describeFilter,
  distinct,
  GRID_COLUMNS,
  isActive,
  matchesFilters,
  newFilter,
  newTaskDefaults,
  opsOf,
  optionsOf,
  PINNED_FILTERS,
  readFilters,
  readSorts,
  sortHint,
  TASK_FIELDS,
  taskComparator,
  withOp,
  type FieldKey,
  type FilterOp,
  type TaskFilter,
  type TaskSort,
} from "@/components/tasks/task-fields";
import { newTaskFields } from "@/domain/gantt";
import type { Task } from "@/domain/types";
import type { GanttProjectDTO } from "@/server/queries";

const TODAY = "2026-12-31"; // a Thursday
let seq = 0;
function task(id: string, extra: Partial<Task> = {}): Task {
  seq++;
  return {
    ...newTaskFields(TODAY, `Task ${id}`),
    issueType: "Task",
    id,
    projectId: "P1",
    parentId: null,
    order: seq,
    targetTime: "",
    section: "",
    category: "",
    postponed: 0,
    lastModified: "2026-12-30T10:00:00.000Z",
    archived: false,
    createdAt: `2026-12-01T00:00:${String(seq).padStart(2, "0")}.000Z`,
    ...extra,
  };
}
const projects: GanttProjectDTO[] = [
  { id: "P1", code: "C0822", name: "Heathrow", status: "ACTIVE", customer: null },
  { id: "P2", code: "C0700", name: "Old job", status: "CLOSED", customer: null },
];
const ctx = { today: TODAY, timeZone: "Asia/Singapore", projectById: new Map(projects.map((p) => [p.id, p])) };

const tasks = [
  task("a", { item: "Chase BOM", target: "2026-12-28", priority: "Urgent", actionBy: "Alex Tan", taskType: "Follow up", postponed: 2, percent: 40, progress: "Called the factory" }),
  task("b", { item: "Book freight", target: "2027-01-04", priority: "Low", actionBy: "Logistics", projectId: "P2", status: "IN_PROGRESS" }),
  task("c", { item: "Packing list", target: null, priority: "", taskType: "Action" }),
  task("d", { item: "FAT report", target: "2026-12-31", priority: "Important", actionBy: "alex tan", status: "CLOSED", closeDate: "2026-12-31", postponed: 1, percent: 100 }),
];

let n = 0;
const f = (field: FieldKey, op: FilterOp, ...value: string[]): TaskFilter => ({ id: `f${n++}`, field, op, value });
const hits = (...filters: TaskFilter[]) => tasks.filter((t) => matchesFilters(t, filters, "all", ctx)).map((t) => t.id).join("");

describe("filters on every field", () => {
  it("offers every grid column and the task name, each with conditions that work", () => {
    expect(TASK_FIELDS.map((x) => x.key)).toEqual(["item", ...GRID_COLUMNS.map((c) => c.key)]);
    for (const field of TASK_FIELDS) {
      expect(opsOf(field.key).length, field.key).toBeGreaterThan(1);
      for (const { op } of opsOf(field.key)) {
        // Without a value a filter filters nothing (except "is empty").
        if (op !== "empty" && op !== "notEmpty") expect(hits(f(field.key, op)), `${field.key} ${op}`).toBe("abcd");
      }
    }
  });

  it("text: contains, is, starts and ends with, empty", () => {
    expect(hits(f("item", "contains", "FREIGHT"))).toBe("b");
    expect(hits(f("item", "notContains", "o"))).toBe("c");
    expect(hits(f("item", "is", "fat report"))).toBe("d");
    expect(hits(f("item", "startsWith", "ch"))).toBe("a");
    expect(hits(f("item", "endsWith", "list"))).toBe("c");
    expect(hits(f("progress", "notEmpty"))).toBe("a");
    expect(hits(f("progress", "empty"))).toBe("bcd");
  });

  it("choices and people: any of the picks, none of them, or empty; letter case of names is ignored", () => {
    expect(hits(f("bucket", "is", "P2"))).toBe("b");
    expect(hits(f("priority", "is", "Medium"))).toBe("c"); // unset counts as Medium
    expect(hits(f("priority", "isNot", "Urgent", "Low"))).toBe("cd");
    expect(hits(f("actionBy", "is", "alex tan"))).toBe("ad");
    expect(hits(f("actionBy", "is", "", "logistics"))).toBe("bc");
    expect(hits(f("actionBy", "empty"))).toBe("c");
    expect(hits(f("status", "isNot", "CLOSED"))).toBe("abc");
    expect(hits(f("taskType", "is", "follow up"))).toBe("a");
  });

  it("dates: exact, relative to today, between, within a period, empty", () => {
    expect(hits(f("target", "on", "today"))).toBe("d");
    expect(hits(f("target", "before", "today"))).toBe("a");
    expect(hits(f("target", "onOrBefore", "today"))).toBe("ad");
    expect(hits(f("target", "after", "2026-12-31"))).toBe("b");
    expect(hits(f("target", "onOrAfter", "2026-12-31"))).toBe("bd");
    expect(hits(f("target", "between", "2026-12-28", "2026-12-31"))).toBe("ad");
    expect(hits(f("target", "between", "2026-12-31", "2026-12-28"))).toBe("ad");
    expect(hits(f("target", "between", "", "2026-12-30"))).toBe("a");
    expect(hits(f("target", "within", "thisWeek"))).toBe("ad");
    expect(hits(f("target", "within", "nextWeek"))).toBe("b");
    expect(hits(f("target", "within", "next7"))).toBe("bd");
    expect(hits(f("target", "empty"))).toBe("c");
    expect(DATE_PERIODS.lastMonth.range(TODAY)).toEqual(["2026-11-01", "2026-11-30"]);
    expect(DATE_PERIODS.nextMonth.range(TODAY)).toEqual(["2027-01-01", "2027-01-31"]);
    expect(DATE_PERIODS.thisWeek.range(TODAY)).toEqual(["2026-12-28", "2027-01-03"]);
  });

  it("Last modified is the day in the app's time zone", () => {
    const late = task("x", { lastModified: "2026-12-30T17:00:00.000Z" }); // 31 Dec, 01:00 in Singapore
    expect(matchesFilters(late, [f("lastModified", "on", "today")], "all", ctx)).toBe(true);
  });

  it("numbers, with a comma or a percent sign too", () => {
    expect(hits(f("postponed", "gte", "1"))).toBe("ad");
    expect(hits(f("postponed", "eq", "0"))).toBe("bc");
    expect(hits(f("percent", "gt", "39,5 %"))).toBe("ad");
    expect(hits(f("percent", "lt", "abc"))).toBe("abcd");
  });

  it("match all or any", () => {
    const two = [f("priority", "is", "Low"), f("postponed", "gt", "1")];
    expect(hits(...two)).toBe("");
    expect(tasks.filter((t) => matchesFilters(t, two, "any", ctx)).map((t) => t.id)).toEqual(["a", "b"]);
    // An empty filter must not let everything through.
    expect(tasks.filter((t) => matchesFilters(t, [...two, f("note", "contains")], "any", ctx)).map((t) => t.id)).toEqual(["a", "b"]);
  });

  it("says what a filter does, and keeps its value when the condition changes only if it fits", () => {
    const opts = optionsOf("bucket", projects, []);
    expect(describeFilter(f("bucket", "is", "P1", "P2"), opts)).toBe("C0822, C0700");
    expect(describeFilter(f("bucket", "isNot", "P1"), opts)).toBe("not C0822");
    expect(describeFilter(f("bucket", "is", "P1", "gone"), opts)).toBe("2 selected");
    expect(describeFilter(f("target", "before", "2027-01-05"), [])).toBe("before 5 Jan 2027");
    expect(describeFilter(f("target", "within", "nextWeek"), [])).toBe("next week");
    expect(describeFilter(f("target", "between", "", "today"), [])).toBe("until today");
    expect(describeFilter(f("target", "empty"), [])).toBe("is empty");
    expect(describeFilter(newFilter("target", "n"), [])).toBeNull();
    const due = f("target", "before", "2027-01-05");
    expect(withOp(due, "after").value).toEqual(["2027-01-05"]);
    expect(withOp(due, "within").value).toEqual([]);
    expect(isActive(withOp(due, "empty"))).toBe(true);
  });

  it("gives a new task the filtered values, so it shows in the list", () => {
    const rules = [f("bucket", "is", "P2"), f("actionBy", "is", "alex tan"), f("taskType", "is", "follow up"), f("priority", "isNot", "Low"), f("status", "is", "CLOSED")];
    expect(newTaskDefaults(rules, "all", ["Alex Tan"])).toEqual({ projectId: "P2", fields: { actionBy: "Alex Tan", taskType: "Follow up" } });
    expect(newTaskDefaults(rules, "any", ["Alex Tan"])).toEqual({ projectId: null, fields: {} });
  });

  it("section and category: the ones in use, or none", () => {
    const some = [task("x", { section: "Civil works", category: "email" }), task("y", { section: "civil works", category: "Meeting" }), task("z")];
    const inUse = { section: distinct(some.map((t) => t.section)), category: distinct(some.map((t) => t.category)) };
    expect(inUse).toEqual({ section: ["Civil works"], category: ["email", "Meeting"] });
    expect(optionsOf("category", projects, [], inUse)).toEqual([{ id: "email", label: "email" }, { id: "meeting", label: "Meeting" }, { id: "", label: "(no category)" }]);
    const ids = (x: TaskFilter) => some.filter((t) => matchesFilters(t, [x], "all", ctx)).map((t) => t.id).join("");
    expect([ids(f("section", "is", "civil works")), ids(f("category", "is", "meeting")), ids(f("category", "is", "")), ids(f("category", "isNot", "email"))]).toEqual(["xy", "y", "z", "yz"]);
    expect(newTaskDefaults([f("section", "is", "civil works"), f("category", "is", "email")], "all", [], inUse).fields).toEqual({ section: "Civil works", category: "email" });
  });
});

describe("sorting by every field", () => {
  const order = (...sorts: TaskSort[]) => gridRows(tasks, taskComparator(sorts, ctx)).map((t) => t.id).join("");

  it("sorts each kind of field, empty ones last both ways, ties in the order added", () => {
    expect(order()).toBe("abcd");
    expect(order({ field: "target", dir: "asc" })).toBe("adbc");
    expect(order({ field: "target", dir: "desc" })).toBe("bdac");
    expect(order({ field: "priority", dir: "asc" })).toBe("adcb");
    expect(order({ field: "item", dir: "asc" })).toBe("badc");
    expect(order({ field: "bucket", dir: "asc" })).toBe("bacd");
    expect(order({ field: "postponed", dir: "desc" })).toBe("adbc");
    expect(order({ field: "status", dir: "asc" })).toBe("acbd");
    expect(order({ field: "taskType", dir: "asc" })).toBe("acbd");
    for (const { key } of TASK_FIELDS) expect(order({ field: key, dir: "asc" }), key).toHaveLength(4);
  });

  it("sorts tasks due on the same day by their time, those without one last", () => {
    const due = [task("x", { target: "2027-01-04" }), task("y", { target: "2027-01-04", targetTime: "15:00" }), task("z", { target: "2027-01-04", targetTime: "09:30" })];
    expect(gridRows(due, taskComparator([{ field: "target", dir: "asc" }], ctx)).map((t) => t.id)).toEqual(["z", "y", "x"]);
    expect(buildColumns(due, "status", projects)[0].tasks.map((t) => t.id)).toEqual(["z", "y", "x"]);
  });

  it("applies several sorts in order", () => {
    expect(order({ field: "actionBy", dir: "asc" }, { field: "target", dir: "desc" })).toBe("dabc");
  });

  it("sorts the cards of each board column the same way (default: by due date)", () => {
    const col = (compare?: ReturnType<typeof taskComparator>) => buildColumns(tasks.slice(0, 3), "taskType", projects, compare).flatMap((c) => c.tasks.map((t) => t.id));
    expect(col()).toEqual(["a", "c", "b"]);
    const all = [task("x", { target: "2027-01-01", priority: "Low" }), task("y", { target: "2027-02-01", priority: "Urgent" })];
    const ids = (compare?: ReturnType<typeof taskComparator>) => buildColumns(all, "status", projects, compare)[0].tasks.map((t) => t.id);
    expect(ids()).toEqual(["x", "y"]);
    expect(ids(taskComparator([{ field: "priority", dir: "asc" }], ctx))).toEqual(["y", "x"]);
  });

  it("names the directions", () => {
    expect([sortHint("target", "asc"), sortHint("priority", "desc"), sortHint("item", "asc")]).toEqual(["Earliest → Latest", "Low → Urgent", "A → Z"]);
  });
});

describe("what the browser remembers", () => {
  it("reads the filters saved before every field had one", () => {
    expect(readFilters({ search: "", projects: ["P1"], taskTypes: [""], people: [], lateOnly: true })).toEqual([
      { ...PINNED_FILTERS[0], value: ["P1"] },
      { ...PINNED_FILTERS[1], value: [""] },
      PINNED_FILTERS[2],
    ]);
    expect(readFilters(undefined)).toEqual(PINNED_FILTERS);
  });

  it("drops what it does not understand and keeps the pinned filters", () => {
    const due = f("target", "before", "today");
    expect(readFilters({ rules: [due, { id: "x", field: "owner", op: "is" }, { id: "y", field: "note", op: "gt" }, null, { ...due }] })).toEqual([...PINNED_FILTERS, due]);
    expect(readSorts([{ field: "target", dir: "desc" }, { field: "target", dir: "asc" }, { field: "nope" }, { field: "item" }])).toEqual([
      { field: "target", dir: "desc" },
      { field: "item", dir: "asc" },
    ]);
    expect(readSorts(null)).toEqual([]);
  });
});
