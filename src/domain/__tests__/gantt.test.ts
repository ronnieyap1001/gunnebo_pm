import { describe, expect, it } from "vitest";
import {
  allNodes,
  applyTaskRules,
  buildTaskForest,
  durationText,
  headerTiers,
  indentPlacement,
  isoWeek,
  isOverdue,
  MAX_TASK_DEPTH,
  moveDownPlacement,
  moveUpPlacement,
  newTaskFields,
  orderForPlacement,
  outdentPlacement,
  parseTaskPatch,
  projectRollupKey,
  renumberedOrders,
  rollupForest,
  startOfUnit,
  nextUnit,
  taskFieldsOf,
  taskMatchesText,
  taskShape,
  timelineRange,
  visibleRows,
  weekdayOf,
  workingDays,
  type TaskFields,
  issueTypeSuggestions,
  DEFAULT_ISSUE_TYPES,
  effectivePriority,
} from "@/domain/gantt";
import type { Task } from "@/domain/types";

const TODAY = "2026-12-08"; // a Tuesday

let seq = 0;
function task(id: string, extra: Partial<Task> = {}): Task {
  seq++;
  return {
    id,
    projectId: "P1",
    parentId: null,
    order: seq,
    item: `Task ${id}`,
    issueType: "",
    progress: "",
    start: null,
    target: null,
    actionBy: "",
    percent: 0,
    status: "OPEN",
    taskType: "",
    priority: "",
    targetTime: "",
    section: "",
    category: "",
    postponed: 0,
    note: "",
    baselineRevision: "",
    version: "",
    closingNote: "",
    closeDate: null,
    dateAdded: TODAY,
    lastModified: "2026-12-08T01:00:00.000Z",
    archived: false,
    createdAt: `2026-12-01T00:00:${String(seq % 60).padStart(2, "0")}.000Z`,
    ...extra,
  };
}

function fields(extra: Partial<TaskFields> = {}): TaskFields {
  return { ...newTaskFields(TODAY, "Get drawings approved"), ...extra };
}

function rules(before: Partial<TaskFields>, patch: Partial<TaskFields>) {
  const r = applyTaskRules(fields(before), patch, TODAY);
  if (!r.ok) throw new Error(r.error);
  return r.value;
}

describe("parseTaskPatch", () => {
  it("cleans texts, rounds percent and accepts null to clear dates", () => {
    const r = parseTaskPatch({
      item: "  Send   FAT report ",
      actionBy: " Ronnie ",
      issueType: null,
      progress: "line 1\r\nline 2  ",
      percent: "37.6 %",
      target: "2026-12-24",
      start: null,
      status: "IN_PROGRESS",
    });
    expect(r).toEqual({
      ok: true,
      value: {
        item: "Send FAT report",
        actionBy: "Ronnie",
        issueType: "",
        progress: "line 1\nline 2",
        percent: 38,
        target: "2026-12-24",
        start: null,
        status: "IN_PROGRESS",
      },
    });
  });

  it.each([
    [{ item: "" }, "Item can't be empty."],
    [{ item: 3 }, "Item must be text."],
    [{ item: "x".repeat(501) }, "Item is too long (maximum 500 characters)."],
    [{ percent: 101 }, "Percent must be a number from 0 to 100."],
    [{ percent: -1 }, "Percent must be a number from 0 to 100."],
    [{ percent: "abc" }, "Percent must be a number from 0 to 100."],
    [{ target: "2026-02-30" }, "Target date must be a date."],
    [{ dateAdded: null }, "Date added must be a date."],
    [{ status: "DONE" }, "Status must be Open, In progress, On hold, Closed or Cancelled."],
    [{ wbs: "1.2" }, '"wbs" is not a task field.'],
    [{ issueType: "Risk, schedule" }, "Issue type can't contain a comma."],
  ])("refuses %j", (input, error) => {
    expect(parseTaskPatch(input)).toEqual({ ok: false, error });
  });

  it("refuses something that is not an object", () => {
    expect(parseTaskPatch(null).ok).toBe(false);
    expect(parseTaskPatch([1]).ok).toBe(false);
  });
});

describe("applyTaskRules", () => {
  it("a due time goes with the due date", () => {
    expect(rules({ target: "2026-12-24", targetTime: "15:00" }, { target: null })).toEqual({ target: null, targetTime: "" });
    expect(rules({ target: null }, { targetTime: "15:00" })).toEqual({});
    expect(rules({ target: null }, { target: "2026-12-24", targetTime: "15:00" })).toEqual({ target: "2026-12-24", targetTime: "15:00" });
    expect(rules({ target: "2026-12-24", targetTime: "15:00" }, { target: "2026-12-28" })).toEqual({ target: "2026-12-28" });
  });

  it("closing fills the close date with today and sets 100 %", () => {
    expect(rules({ percent: 40 }, { status: "CLOSED" })).toEqual({ status: "CLOSED", percent: 100, closeDate: TODAY });
  });

  it("closing keeps a close date that is already there and a percent typed with it", () => {
    expect(rules({ closeDate: "2026-12-01" }, { status: "CLOSED", percent: 80 })).toEqual({ status: "CLOSED", percent: 80 });
  });

  it("cancelling fills the close date but keeps the percent", () => {
    expect(rules({ percent: 30 }, { status: "CANCELLED" })).toEqual({ status: "CANCELLED", closeDate: TODAY });
  });

  it("reopening clears the close date", () => {
    expect(rules({ status: "CLOSED", percent: 100, closeDate: "2026-12-01" }, { status: "IN_PROGRESS" })).toEqual({
      status: "IN_PROGRESS",
      closeDate: null,
    });
    expect(rules({ status: "CANCELLED", closeDate: "2026-12-01" }, { status: "OPEN" })).toEqual({ status: "OPEN", closeDate: null });
  });

  it("100 % closes an open task", () => {
    expect(rules({ status: "IN_PROGRESS", percent: 60 }, { percent: 100 })).toEqual({ percent: 100, status: "CLOSED", closeDate: TODAY });
    expect(rules({ status: "ON_HOLD" }, { percent: 100 })).toEqual({ percent: 100, status: "CLOSED", closeDate: TODAY });
  });

  it("some progress moves an Open task to In progress, but not an On hold one", () => {
    expect(rules({}, { percent: 25 })).toEqual({ percent: 25, status: "IN_PROGRESS" });
    expect(rules({ status: "ON_HOLD" }, { percent: 25 })).toEqual({ percent: 25 });
  });

  it("less than 100 % reopens a closed task", () => {
    expect(rules({ status: "CLOSED", percent: 100, closeDate: "2026-12-01" }, { percent: 90 })).toEqual({
      percent: 90,
      status: "IN_PROGRESS",
      closeDate: null,
    });
  });

  it("back to 0 % leaves an In progress task alone", () => {
    expect(rules({ status: "IN_PROGRESS", percent: 50 }, { percent: 0 })).toEqual({ percent: 0 });
  });

  it("a close date typed on an open task closes it", () => {
    expect(rules({ percent: 20 }, { closeDate: "2026-12-05" })).toEqual({ closeDate: "2026-12-05", status: "CLOSED", percent: 100 });
  });

  it("changing the close date of a closed task keeps it closed", () => {
    expect(rules({ status: "CLOSED", percent: 100, closeDate: "2026-12-01" }, { closeDate: "2026-12-02" })).toEqual({
      closeDate: "2026-12-02",
    });
  });

  it("a target before the start moves the start to it", () => {
    expect(rules({ start: "2026-12-08", target: "2026-12-20" }, { target: "2026-12-03" })).toEqual({
      target: "2026-12-03",
      start: "2026-12-03",
    });
  });

  it("a start after the target moves the target with it (the task keeps its length)", () => {
    expect(rules({ start: "2026-12-08", target: "2026-12-10" }, { start: "2026-12-20" })).toEqual({
      start: "2026-12-20",
      target: "2026-12-22",
    });
  });

  it("refuses a start after the target when both are typed", () => {
    expect(applyTaskRules(fields(), { start: "2026-12-20", target: "2026-12-10" }, TODAY)).toEqual({
      ok: false,
      error: "The start date is after the target date.",
    });
  });

  it("drops fields that do not change anything", () => {
    expect(rules({ actionBy: "Ronnie" }, { actionBy: "Ronnie", item: "Get drawings approved" })).toEqual({});
  });

  it("leaves dates that were already the wrong way round alone when they are not touched", () => {
    expect(rules({ start: "2026-12-20", target: "2026-12-10" }, { actionBy: "PE" })).toEqual({ actionBy: "PE" });
  });
});

describe("isOverdue", () => {
  it("is open with a target before today", () => {
    expect(isOverdue({ status: "OPEN", target: "2026-12-07" }, TODAY)).toBe(true);
    expect(isOverdue({ status: "IN_PROGRESS", target: TODAY }, TODAY)).toBe(false);
    expect(isOverdue({ status: "CLOSED", target: "2026-12-01" }, TODAY)).toBe(false);
    expect(isOverdue({ status: "CANCELLED", target: "2026-12-01" }, TODAY)).toBe(false);
    expect(isOverdue({ status: "OPEN", target: null }, TODAY)).toBe(false);
  });
});

describe("buildTaskForest", () => {
  it("numbers the outline per project and sorts siblings by order", () => {
    const tasks = [
      task("b", { order: 2 }),
      task("a", { order: 1 }),
      task("a2", { parentId: "a", order: 2 }),
      task("a1", { parentId: "a", order: 1 }),
      task("a1x", { parentId: "a1", order: 5 }),
      task("q", { projectId: "P2", order: 1 }),
    ];
    const forest = buildTaskForest(tasks);
    const p1 = forest.get("P1")!;
    expect(allNodes(p1).map((n) => `${n.wbs} ${n.task.id} d${n.depth}`)).toEqual(["1 a d0", "1.1 a1 d1", "1.1.1 a1x d2", "1.2 a2 d1", "2 b d0"]);
    expect(forest.get("P2")!.roots.map((n) => n.wbs)).toEqual(["1"]);
  });

  it("keeps equal orders stable by creation time", () => {
    const tasks = [task("x", { order: 1, createdAt: "2026-12-02T00:00:00.000Z" }), task("y", { order: 1, createdAt: "2026-12-01T00:00:00.000Z" })];
    expect(allNodes(buildTaskForest(tasks).get("P1")!).map((n) => n.task.id)).toEqual(["y", "x"]);
  });

  it("puts tasks with a missing, archived or foreign parent at the top level", () => {
    const tasks = [
      task("gone-parent", { parentId: "nope" }),
      task("arch", { archived: true }),
      task("child-of-archived", { parentId: "arch" }),
      task("foreign", { projectId: "P2" }),
      task("child-of-foreign", { parentId: "foreign" }),
      task("self", { parentId: "self" }),
    ];
    const p1 = buildTaskForest(tasks).get("P1")!;
    expect(p1.roots.map((n) => n.task.id).sort()).toEqual(["child-of-archived", "child-of-foreign", "gone-parent", "self"]);
    expect(p1.byId.has("arch")).toBe(false);
  });

  it("breaks parent loops instead of hiding the tasks", () => {
    const tasks = [task("a", { parentId: "b", order: 1 }), task("b", { parentId: "a", order: 2 }), task("c", { parentId: "b", order: 3 })];
    const p1 = buildTaskForest(tasks).get("P1")!;
    expect(allNodes(p1).map((n) => `${n.wbs} ${n.task.id}`)).toEqual(["1 a", "1.1 b", "1.1.1 c"]);
  });
});

describe("rollupForest", () => {
  it("spans the subtasks and weights percent by duration, leaving cancelled tasks out", () => {
    const tasks = [
      task("s", { start: "2027-01-01", target: "2027-03-01", percent: 0 }),
      task("l1", { parentId: "s", start: "2026-12-01", target: "2026-12-10", percent: 100 }), // 10 days
      task("l2", { parentId: "s", start: "2026-12-11", target: "2026-12-30", percent: 25 }), // 20 days
      task("l3", { parentId: "s", target: "2027-01-15", percent: 0, status: "CANCELLED" }),
    ];
    const forest = buildTaskForest(tasks);
    const r = rollupForest(forest);
    expect(r.get("s")).toEqual({ start: "2026-12-01", target: "2027-01-15", percent: 50, weighted: 2 });
    expect(r.get(projectRollupKey("P1"))).toEqual({ start: "2026-12-01", target: "2027-01-15", percent: 50, weighted: 2 });
    expect(r.has("l1")).toBe(false);
  });

  it("falls back to the summary's own dates when no subtask has one", () => {
    const tasks = [task("s", { start: "2027-01-01", target: "2027-01-05", percent: 10 }), task("c", { parentId: "s", percent: 40 })];
    const r = rollupForest(buildTaskForest(tasks));
    expect(r.get("s")).toEqual({ start: "2027-01-01", target: "2027-01-05", percent: 40, weighted: 1 });
  });
});

describe("visibleRows", () => {
  const tasks = [
    task("a", { order: 1 }),
    task("a1", { parentId: "a", order: 1, actionBy: "PE team" }),
    task("a2", { parentId: "a", order: 2 }),
    task("b", { order: 2, status: "CLOSED" }),
  ];
  const forest = buildTaskForest(tasks);

  it("lists each project, its tasks in outline order and its add row", () => {
    const rows = visibleRows({ projectIds: ["P1", "P2"], forest, collapsed: new Set(), addRows: true });
    expect(rows.map((r) => r.key)).toEqual(["p:P1", "a", "a1", "a2", "b", "add:P1", "p:P2", "add:P2"]);
  });

  it("hides the subtasks of collapsed rows and the tasks of collapsed projects", () => {
    expect(visibleRows({ projectIds: ["P1"], forest, collapsed: new Set(["a"]) }).map((r) => r.key)).toEqual(["p:P1", "a", "b"]);
    expect(visibleRows({ projectIds: ["P1"], forest, collapsed: new Set(["p:P1"]), addRows: true }).map((r) => r.key)).toEqual(["p:P1"]);
  });

  it("with a filter, keeps the matches and the summary tasks above them", () => {
    const rows = visibleRows({ projectIds: ["P1"], forest, collapsed: new Set(), match: (t) => taskMatchesText(t, "pe team") });
    expect(rows.map((r) => r.key)).toEqual(["p:P1", "a", "a1"]);
  });
});

describe("moves in the outline", () => {
  const tasks = [
    task("a", { order: 1 }),
    task("b", { order: 2 }),
    task("b1", { parentId: "b", order: 1 }),
    task("b2", { parentId: "b", order: 2 }),
    task("c", { order: 3 }),
  ];
  const pt = buildTaskForest(tasks).get("P1")!;

  it("indent makes the task the last subtask of the one above", () => {
    expect(indentPlacement(pt, "c")).toEqual({ parentId: "b", afterId: "b2" });
    expect(indentPlacement(pt, "b")).toEqual({ parentId: "a", afterId: null });
    expect(indentPlacement(pt, "a")).toBeNull();
    expect(indentPlacement(pt, "b1")).toBeNull();
  });

  it("outdent moves the task right after its summary task", () => {
    expect(outdentPlacement(pt, "b1")).toEqual({ parentId: null, afterId: "b" });
    expect(outdentPlacement(pt, "a")).toBeNull();
  });

  it("move up and down swap with the neighbouring sibling", () => {
    expect(moveUpPlacement(pt, "c")).toEqual({ parentId: null, afterId: "a" });
    expect(moveUpPlacement(pt, "b")).toEqual({ parentId: null, afterId: null });
    expect(moveUpPlacement(pt, "a")).toBeNull();
    expect(moveDownPlacement(pt, "a")).toEqual({ parentId: null, afterId: "b" });
    expect(moveDownPlacement(pt, "b1")).toEqual({ parentId: "b", afterId: "b2" });
    expect(moveDownPlacement(pt, "c")).toBeNull();
  });

  it("stops indenting at the deepest outline level", () => {
    const chain: Task[] = [task("r0", { order: 1 })];
    for (let i = 1; i <= MAX_TASK_DEPTH; i++) chain.push(task(`r${i}`, { parentId: `r${i - 1}`, order: 1 }));
    chain.push(task("next", { parentId: `r${MAX_TASK_DEPTH - 1}`, order: 2 }));
    const deep = buildTaskForest(chain).get("P1")!;
    expect(indentPlacement(deep, "next")).toBeNull();
  });

  it("orders between neighbours, at the ends, and asks for a renumber when the gap is gone", () => {
    const sibs = [
      { id: "a", order: 1 },
      { id: "b", order: 2 },
    ];
    expect(orderForPlacement(sibs, null)).toBe(0);
    expect(orderForPlacement(sibs, "a")).toBe(1.5);
    expect(orderForPlacement(sibs, "b")).toBe(3);
    expect(orderForPlacement(sibs, "unknown")).toBe(3);
    expect(orderForPlacement([], null)).toBe(1);
    expect(orderForPlacement([{ id: "a", order: 1 }, { id: "b", order: 1 }], "a")).toBeNull();
    expect([...renumberedOrders(sibs, "m", "a")]).toEqual([["a", 1], ["m", 2], ["b", 3]]);
    expect([...renumberedOrders([...sibs, { id: "m" }], "m", null)]).toEqual([["m", 1], ["a", 2], ["b", 3]]);
  });
});

describe("calendar helpers", () => {
  it("knows weekdays and ISO weeks", () => {
    expect(weekdayOf("2026-12-07")).toBe(0); // Monday
    expect(weekdayOf("2026-12-13")).toBe(6); // Sunday
    expect(isoWeek("2026-12-08")).toBe(50);
    expect(isoWeek("2027-01-01")).toBe(53); // 2026 has 53 ISO weeks
    expect(isoWeek("2027-01-04")).toBe(1);
  });

  it("counts working days", () => {
    expect(workingDays("2026-12-07", "2026-12-13")).toBe(5);
    expect(workingDays("2026-12-12", "2026-12-13")).toBe(0);
    expect(workingDays("2026-12-07", "2026-12-20")).toBe(10);
    expect(durationText("2026-12-07", "2026-12-18")).toBe("12 days (10 working days)");
    expect(durationText("2026-12-08", "2026-12-08")).toBe("1 day");
  });

  it("finds unit starts and the next unit", () => {
    expect(startOfUnit("2026-12-10", "week")).toBe("2026-12-07");
    expect(startOfUnit("2026-12-10", "quarter")).toBe("2026-10-01");
    expect(nextUnit("2026-12-10", "month")).toBe("2027-01-01");
    expect(nextUnit("2026-11-10", "quarter")).toBe("2027-01-01");
  });
});

describe("timeline", () => {
  it("covers today and every date with room around them, aligned to the zoom level's units", () => {
    const r = timelineRange(["2027-02-10", null, "2026-12-20"], TODAY, "week");
    expect(r.start).toBe("2026-11-23"); // a Monday 14+ days before today
    expect(r.end >= "2027-04-21").toBe(true);
    expect(weekdayOf(r.end)).toBe(0);
    expect(r.days % 7).toBe(0);
  });

  it("stretches to fill the screen", () => {
    const r = timelineRange([], TODAY, "day", 400);
    expect(r.days).toBeGreaterThanOrEqual(400);
  });

  it("aligns month and quarter zoom to whole months and quarters", () => {
    const m = timelineRange([], TODAY, "month");
    expect(m.start.endsWith("-01")).toBe(true);
    const q = timelineRange([], TODAY, "quarter");
    expect(q.start).toBe("2026-07-01");
  });

  it("builds two header tiers that add up to the range", () => {
    const range = timelineRange(["2027-01-20"], TODAY, "day");
    const { top, bottom } = headerTiers(range, "day");
    expect(bottom).toHaveLength(range.days);
    expect(top.reduce((s, c) => s + c.days, 0)).toBe(range.days);
    expect(top[0].label).toMatch(/^(November|December) 2026$/);
    expect(bottom.find((c) => c.start === TODAY)).toMatchObject({ label: "8", title: "Tue 8 Dec 2026" });
    const weeks = headerTiers(timelineRange([], TODAY, "week"), "week").bottom;
    expect(weeks.find((c) => c.start === "2026-12-07")).toMatchObject({ label: "7 Dec", title: "Week 50: 7 Dec 2026 – 13 Dec 2026" });
  });
});

describe("taskShape", () => {
  it("draws bars, diamonds and stubs", () => {
    expect(taskShape({ start: "2026-12-01", target: "2026-12-05", issueType: "" })).toEqual({ kind: "bar", start: "2026-12-01", end: "2026-12-05" });
    expect(taskShape({ start: null, target: "2026-12-05", issueType: "" })).toEqual({ kind: "milestone", start: "2026-12-05", end: "2026-12-05" });
    expect(taskShape({ start: "2026-12-01", target: "2026-12-05", issueType: " milestone " })).toEqual({
      kind: "milestone",
      start: "2026-12-05",
      end: "2026-12-05",
    });
    expect(taskShape({ start: "2026-12-01", target: null, issueType: "" })).toEqual({ kind: "stub", start: "2026-12-01", end: "2026-12-01" });
    expect(taskShape({ start: null, target: null, issueType: "" })).toBeNull();
    expect(taskShape({ start: "2026-12-05", target: "2026-12-01", issueType: "" })).toEqual({ kind: "bar", start: "2026-12-01", end: "2026-12-05" });
  });
});

describe("taskFieldsOf / newTaskFields", () => {
  it("starts today with no target and copies the editable fields", () => {
    const f = newTaskFields(TODAY, "Kick-off");
    expect(f).toMatchObject({ item: "Kick-off", start: TODAY, target: null, dateAdded: TODAY, status: "OPEN", percent: 0 });
    const t = task("z", { ...f, actionBy: "Me" });
    expect(taskFieldsOf(t)).toEqual({ ...f, actionBy: "Me" });
  });
});

describe("issue and task types", () => {
  it("suggests the issue types without Action, with Info and Event, and Task last", () => {
    expect(DEFAULT_ISSUE_TYPES).not.toContain("Action");
    expect(issueTypeSuggestions(["action", "Punch item", "punch item", "Risk", "task", ""])).toEqual([
      "Issue",
      "Risk",
      "Milestone",
      "Change request",
      "Decision",
      "Info",
      "Event",
      "Punch item",
      "Task",
    ]);
  });

  it("checks the Priority (empty counts as Medium)", () => {
    expect(parseTaskPatch({ priority: " urgent " })).toEqual({ ok: true, value: { priority: "Urgent" } });
    expect(parseTaskPatch({ priority: null })).toEqual({ ok: true, value: { priority: "" } });
    expect(parseTaskPatch({ priority: "High" })).toEqual({ ok: false, error: "Priority must be Urgent, Important, Medium or Low." });
    expect([effectivePriority(""), effectivePriority(undefined), effectivePriority("low")]).toEqual(["Medium", "Medium", "Low"]);
  });

  it("checks the Due time, Section and Category", () => {
    expect(parseTaskPatch({ targetTime: " 9:05 ", section: " Civil  works ", category: "email" })).toEqual({ ok: true, value: { targetTime: "09:05", section: "Civil works", category: "email" } });
    expect(parseTaskPatch({ targetTime: null, section: null, category: "" })).toEqual({ ok: true, value: { targetTime: "", section: "", category: "" } });
    expect(parseTaskPatch({ targetTime: "25:00" })).toEqual({ ok: false, error: "Due time must be a time such as 15:00." });
    expect(parseTaskPatch({ category: "x".repeat(101) })).toEqual({ ok: false, error: "Category is too long (maximum 100 characters)." });
    expect(parseTaskPatch({ taskType: "TODO" })).toEqual({ ok: true, value: { taskType: "To do" } });
  });

  it("checks the Task type, Note, Baseline revision and Version", () => {
    expect(parseTaskPatch({ taskType: "follow-up" })).toEqual({ ok: true, value: { taskType: "Follow up" } });
    expect(parseTaskPatch({ taskType: " ACTION " })).toEqual({ ok: true, value: { taskType: "Action" } });
    expect(parseTaskPatch({ taskType: null })).toEqual({ ok: true, value: { taskType: "" } });
    expect(parseTaskPatch({ taskType: "Risk" })).toEqual({ ok: false, error: "Task type must be To do, Follow up, Action or Info." });
    expect(parseTaskPatch({ note: " a\r\nb ", baselineRevision: " Rev  B ", version: "v2" })).toEqual({
      ok: true,
      value: { note: "a\nb", baselineRevision: "Rev B", version: "v2" },
    });
    expect(parseTaskPatch({ version: "x".repeat(101) })).toEqual({ ok: false, error: "Version is too long (maximum 100 characters)." });
  });
});

