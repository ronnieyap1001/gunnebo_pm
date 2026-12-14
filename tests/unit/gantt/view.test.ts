import { describe, expect, it } from "vitest";
import { buildView, DRAFT_KEY, type Draft, type Row, type ViewFilters } from "@/components/gantt/model";
import { DEFAULT_PREFS, DEFAULT_TASKS_PREFS, parsePrefs, serializePrefs } from "@/components/gantt/prefs";
import type { GanttProjectDTO } from "@/server/queries";
import type { Task } from "@/domain/types";

const TODAY = "2026-12-08";

let seq = 0;
function task(id: string, projectId: string, extra: Partial<Task> = {}): Task {
  seq++;
  return {
    id,
    projectId,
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

const projects: GanttProjectDTO[] = [
  { id: "P1", code: "C0822", name: "Heathrow T5 eGates", status: "ACTIVE", customer: "SITA" },
  { id: "P2", code: "C0700", name: "Old job", status: "CLOSED", customer: null },
  { id: "P3", code: "C0815", name: "Changi T4 ABCS", status: "ON_HOLD", customer: "IDEMIA" },
];

const tasks: Task[] = [
  task("eng", "P1", { item: "Engineering" }),
  task("bom", "P1", { parentId: "eng", item: "BOM release", start: "2026-11-23", target: "2026-12-11", actionBy: "PE team", status: "IN_PROGRESS" }),
  task("dwg", "P1", { parentId: "eng", item: "Customer drawings", start: "2026-11-30", target: "2026-12-04", actionBy: "Alex Tan" }),
  task("inv", "P1", { item: "Pre-delivery invoice", target: "2026-12-04", actionBy: "Finance", status: "CLOSED", percent: 100 }),
  task("old", "P2", { item: "Close-out", target: "2026-01-10" }),
];

const filters = (f: Partial<ViewFilters> = {}): ViewFilters => ({
  search: "",
  statuses: [],
  people: [],
  projects: [],
  projectStatuses: ["ACTIVE", "ON_HOLD"],
  overdueOnly: false,
  hideClosed: false,
  hideEmpty: false,
  ...f,
});

const keys = (rows: Row[]) => rows.map((r) => r.key);

function view(f: Partial<ViewFilters> = {}, extra: { draft?: Draft; sticky?: Set<string>; collapsed?: Set<string> } = {}) {
  return buildView({ tasks, projects, filters: filters(f), collapsed: extra.collapsed ?? new Set(), today: TODAY, sticky: extra.sticky, draft: extra.draft });
}

describe("Gantt view model", () => {
  it("shows the projects of the chosen statuses, each with its tasks in outline order and an add row", () => {
    const v = view();
    expect(v.projects.map((p) => p.code)).toEqual(["C0822", "C0815"]);
    expect(keys(v.rows)).toEqual(["p:P1", "eng", "bom", "dwg", "inv", "add:P1", "p:P3", "add:P3"]);
    expect(v.counts).toEqual({ tasks: 4, shown: 4, overdue: 1 });
    expect(v.filtered).toBe(false);
    // The summary rolls up its subtasks.
    expect(v.rollups.get("eng")).toMatchObject({ start: "2026-11-23", target: "2026-12-11" });
  });

  it("a project picked by name shows whatever its status", () => {
    expect(view({ projects: ["P2"] }).projects.map((p) => p.code)).toEqual(["C0700"]);
  });

  it("a search keeps the matching tasks with the summary tasks above them, and counts against all tasks", () => {
    const v = view({ search: "bom" });
    expect(keys(v.rows)).toEqual(["p:P1", "eng", "bom", "add:P1"]);
    expect(v.counts).toMatchObject({ tasks: 4, shown: 2 });
    expect(v.filtered).toBe(true);
    // A search for the project's own name or customer shows the whole project.
    expect(keys(view({ search: "changi" }).rows)).toEqual(["p:P3", "add:P3"]);
  });

  it("filters by overdue, status, person and hides closed tasks", () => {
    expect(keys(view({ overdueOnly: true }).rows)).toEqual(["p:P1", "eng", "dwg", "add:P1"]);
    expect(keys(view({ statuses: ["IN_PROGRESS"] }).rows)).toEqual(["p:P1", "eng", "bom", "add:P1"]);
    expect(keys(view({ people: ["alex tan"] }).rows)).toEqual(["p:P1", "eng", "dwg", "add:P1"]);
    expect(keys(view({ people: [""] }).rows)).toEqual(["p:P1", "eng", "add:P1"]);
    // Hide closed keeps the projects.
    expect(keys(view({ hideClosed: true }).rows)).toEqual(["p:P1", "eng", "bom", "dwg", "add:P1", "p:P3", "add:P3"]);
  });

  it("keeps a task just added or changed on screen while a filter would hide it", () => {
    expect(keys(view({ statuses: ["IN_PROGRESS"] }, { sticky: new Set(["inv"]) }).rows)).toEqual(["p:P1", "eng", "bom", "inv", "add:P1"]);
  });

  it("hides projects without tasks when asked", () => {
    expect(view({ hideEmpty: true }).projects.map((p) => p.code)).toEqual(["C0822"]);
  });

  it("collapsing a summary or a project hides what is under it", () => {
    expect(keys(view({}, { collapsed: new Set(["eng"]) }).rows)).toEqual(["p:P1", "eng", "inv", "add:P1", "p:P3", "add:P3"]);
    expect(keys(view({}, { collapsed: new Set(["p:P1"]) }).rows)).not.toContain("bom");
  });

  it("places the new-task row where the task will go", () => {
    const sub = view({}, { draft: { projectId: "P1", parentId: "eng", seq: 1 } });
    expect(keys(sub.rows)).toEqual(["p:P1", "eng", "bom", "dwg", DRAFT_KEY, "inv", "add:P1", "p:P3", "add:P3"]);
    expect(sub.rows[4]).toMatchObject({ kind: "draft", depth: 1 });

    const below = view({}, { draft: { projectId: "P1", parentId: null, afterId: "eng", seq: 2 } });
    expect(keys(below.rows).slice(0, 6)).toEqual(["p:P1", "eng", "bom", "dwg", DRAFT_KEY, "inv"]);

    const first = view({}, { draft: { projectId: "P1", parentId: null, afterId: null, seq: 3 } });
    expect(keys(first.rows).slice(0, 3)).toEqual(["p:P1", DRAFT_KEY, "eng"]);

    const last = view({}, { draft: { projectId: "P3", parentId: null, seq: 4, start: "2026-12-14", target: "2026-12-24" } });
    expect(keys(last.rows).slice(-3)).toEqual(["p:P3", DRAFT_KEY, "add:P3"]);
    // Drawn dates widen the chart.
    expect(last.dates).toContain("2026-12-24");
  });

  it("shows the draft's project even when a filter would hide it", () => {
    const v = view({ search: "bom" }, { draft: { projectId: "P3", parentId: null, seq: 5 } });
    expect(v.projects.map((p) => p.code)).toEqual(["C0822", "C0815"]);
  });
});

describe("Gantt view settings", () => {
  it("falls back to the defaults for missing or broken settings", () => {
    expect(parsePrefs(null)).toEqual(DEFAULT_PREFS);
    expect(parsePrefs("not json")).toEqual(DEFAULT_PREFS);
    expect(parsePrefs("[1,2]")).toEqual(DEFAULT_PREFS);
  });

  it("keeps only valid values", () => {
    const p = parsePrefs(
      JSON.stringify({
        scale: "year",
        hidden: ["item", "progress", "nope"],
        widths: { item: 5, status: 140.4, nope: 100, percent: "wide" },
        gridWidth: 10,
        statuses: ["OPEN", "DONE"],
        people: ["Alex Tan", ""],
        projectStatuses: ["SOMETHING"],
        overdueOnly: true,
        hideClosed: "yes",
      }),
    );
    expect(p.scale).toBe("week");
    // Settings saved before Task type existed: it comes in hidden, as by default.
    expect(p.hidden).toEqual(["progress", "taskType"]);
    expect(p.widths).toEqual({ item: 30, status: 140 });
    expect(p.gridWidth).toBe(220);
    expect(p.statuses).toEqual(["OPEN"]);
    expect(p.people).toEqual(["alex tan", ""]);
    expect(p.projectStatuses).toEqual(["ACTIVE", "ON_HOLD"]);
    expect(p.overdueOnly).toBe(true);
    expect(p.hideClosed).toBe(false);
  });
});

describe("Tasks page", () => {
  const mixed: Task[] = [
    task("t1", "P1", { item: "Chase drawings", issueType: "Task", taskType: "Follow up" }),
    task("t2", "P1", { item: "Book freight", issueType: "task", taskType: "Action" }),
    task("r1", "P1", { item: "Lead time risk", issueType: "Risk" }),
    task("ev", "P3", { item: "Customer visit", issueType: "Event" }),
  ];
  const tv = (f: Partial<ViewFilters> = {}) =>
    buildView({ tasks: mixed, projects, filters: filters({ issueType: "Task", ...f }), collapsed: new Set(), today: TODAY });

  it("shows only the tasks of issue type Task, and keeps the projects so a first task can be added", () => {
    const v = tv();
    expect(keys(v.rows)).toEqual(["p:P1", "t1", "t2", "add:P1", "p:P3", "add:P3"]);
    expect(v.counts).toMatchObject({ tasks: 2, shown: 2 });
  });

  it("filters by Task type", () => {
    expect(keys(tv({ taskTypes: ["action"] }).rows)).toEqual(["p:P1", "t2", "add:P1"]);
    expect(keys(tv({ taskTypes: [""] }).rows)).toEqual([]);
  });

  it("has its own default columns and remembers which columns it has seen", () => {
    expect(DEFAULT_TASKS_PREFS.hidden).toContain("issueType");
    expect(DEFAULT_TASKS_PREFS.hidden).not.toContain("taskType");
    const saved = serializePrefs({ ...DEFAULT_TASKS_PREFS, hidden: [] });
    expect(parsePrefs(saved, DEFAULT_TASKS_PREFS).hidden).toEqual([]);
    expect(parsePrefs(JSON.stringify({ hidden: [] }), DEFAULT_TASKS_PREFS).hidden).toEqual(["baselineRevision", "version"]);
  });
});

