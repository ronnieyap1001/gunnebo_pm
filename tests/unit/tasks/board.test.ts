import { describe, expect, it } from "vitest";
import { boardTasks, buildColumns, dropPatch, gridRows, initials, NO_FILTERS } from "@/components/tasks/board-model";
import { PINNED_FILTERS } from "@/components/tasks/task-fields";
import { newTaskFields } from "@/domain/gantt";
import type { Task } from "@/domain/types";
import type { GanttProjectDTO } from "@/server/queries";

const TODAY = "2026-12-14";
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
    lastModified: "2026-12-14T01:00:00.000Z",
    targetTime: "",
    section: "",
    category: "",
    postponed: 0,
    archived: false,
    createdAt: `2026-12-01T00:00:${String(seq).padStart(2, "0")}.000Z`,
    ...extra,
  };
}

const projects: GanttProjectDTO[] = [
  { id: "P1", code: "C0822", name: "Heathrow", status: "ACTIVE", customer: null },
  { id: "P2", code: "C0700", name: "Old job", status: "CLOSED", customer: null },
  { id: "P3", code: "C0815", name: "Changi", status: "ON_HOLD", customer: null },
];

const tasks: Task[] = [
  task("a", { taskType: "Follow up", actionBy: "Alex Tan", target: "2026-12-10" }),
  task("b", { taskType: "Action", status: "IN_PROGRESS", target: "2026-12-20" }),
  task("c", { taskType: "Info", status: "CLOSED", closeDate: "2026-12-12" }),
  task("d", { status: "CANCELLED", projectId: "P3" }),
  task("risk", { issueType: "Risk" }),
  task("gone", { archived: true }),
  task("orphan", { projectId: "P9" }),
];

const ctx = { today: TODAY, timeZone: "Asia/Singapore", projectById: new Map(projects.map((p) => [p.id, p])) };

describe("Tasks board", () => {
  it("shows only live tasks of issue type Task in listed projects", () => {
    expect(boardTasks(tasks, NO_FILTERS, ctx).map((t) => t.id)).toEqual(["a", "b", "c", "d"]);
    expect(boardTasks(tasks, { ...NO_FILTERS, lateOnly: true }, ctx).map((t) => t.id)).toEqual(["a"]);
    expect(boardTasks(tasks, { ...NO_FILTERS, rules: [{ ...PINNED_FILTERS[1], value: [""] }] }, ctx).map((t) => t.id)).toEqual(["d"]);
    expect(boardTasks(tasks, { ...NO_FILTERS, search: "changi" }, ctx).map((t) => t.id)).toEqual(["d"]);
  });

  it("groups by progress like Planner, cancelled with completed", () => {
    const cols = buildColumns(boardTasks(tasks, NO_FILTERS, ctx), "status", projects);
    expect(cols.map((c) => [c.label, c.tasks.map((t) => t.id)])).toEqual([
      ["Not started", ["a"]],
      ["In progress", ["b"]],
      ["On hold", []],
      ["Completed", ["c", "d"]],
    ]);
  });

  it("groups by task type with completed tasks apart, and by person and project", () => {
    const shown = boardTasks(tasks, NO_FILTERS, ctx);
    const byType = buildColumns(shown, "taskType", projects);
    expect(byType.map((c) => [c.label, c.tasks.map((t) => t.id), c.done.map((t) => t.id)])).toEqual([
      ["To do", [], []],
      ["Follow up", ["a"], []],
      ["Action", ["b"], []],
      ["Info", [], ["c"]],
      ["No type", [], ["d"]],
    ]);
    expect(buildColumns(shown, "actionBy", projects).map((c) => c.label)).toEqual(["Unassigned", "Alex Tan"]);
    const byProject = buildColumns(shown, "project", projects);
    expect(byProject.map((c) => c.label)).toEqual(["C0822 · Heathrow", "C0815 · Changi"]);
    expect(byProject[0].patch).toBeNull();
  });

  it("turns a drop into the change of the grouped field", () => {
    const [notStarted, , , completed] = buildColumns([], "status", projects);
    expect(dropPatch(tasks[0], completed)).toEqual({ status: "CLOSED" });
    expect(dropPatch(tasks[0], notStarted)).toBeNull();
    expect(dropPatch(tasks[3], completed)).toBeNull();
    const byType = buildColumns([], "taskType", projects);
    expect(dropPatch(tasks[0], byType[3])).toEqual({ taskType: "Info" });
    expect(dropPatch(tasks[3], byType[4])).toBeNull();
  });

  it("shows initials", () => {
    expect([initials("Alex Tan"), initials("PE team"), initials("Logistics"), initials(" ")]).toEqual(["AT", "PT", "LO", "?"]);
  });

  it("lists Grid rows in the order the tasks were added, completed ones in place", () => {
    const a = task("a");
    const b = task("b", { status: "CLOSED" });
    const c = task("c", { target: "2026-12-01" });
    expect(gridRows([c, b, a]).map((t) => t.id)).toEqual(["a", "b", "c"]);
  });
});
