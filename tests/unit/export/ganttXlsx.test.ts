import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { buildGanttXlsx, ganttExportInput, ganttFileName } from "@/server/export/ganttXlsx";
import type { GanttData } from "@/server/queries/gantt";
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
    dateAdded: "2026-11-01",
    lastModified: "2026-12-08T02:30:00.000Z",
    archived: false,
    createdAt: `2026-12-01T00:00:${String(seq % 60).padStart(2, "0")}.000Z`,
    ...extra,
  };
}

const data: GanttData = {
  today: TODAY,
  timeZone: "Asia/Singapore",
  projects: [
    { id: "P1", code: "C0822", name: "Heathrow T5 eGates", status: "ACTIVE", customer: "SITA" },
    { id: "P2", code: "C0815", name: "Changi T4 ABCS", status: "ON_HOLD", customer: null },
  ],
  tasks: [
    task("eng", "P1", { item: "Engineering" }),
    task("bom", "P1", { parentId: "eng", item: "BOM release", start: "2026-11-23", target: "2026-12-11", percent: 50, status: "IN_PROGRESS", actionBy: "PE team" }),
    task("dwg", "P1", { parentId: "eng", item: "Customer drawings 中文", start: "2026-11-30", target: "2026-12-04", percent: 0, status: "OPEN" }),
    task("fat", "P1", { item: "FAT at factory", issueType: "Milestone", target: "2027-01-12" }),
    task("cr", "P1", { item: "CR-02", status: "CLOSED", percent: 100, closeDate: "2026-11-20", closingNote: "Agreed" }),
    task("gone", "P1", { item: "Deleted", archived: true }),
    task("ship", "P2", { item: "Freight booking", start: "2026-12-07", target: "2026-12-10" }),
  ],
  issueTypes: [],
  people: [],
  readAt: "2026-12-08T02:00:00.000Z",
};

describe("Gantt Excel export", () => {
  it("lists every task of the chosen projects in outline order, summaries rolled up", () => {
    const input = ganttExportInput(data, ["P1"], new Date("2026-12-08T02:30:00.000Z"));
    expect(input.projects.map((p) => p.code)).toEqual(["C0822"]);
    const [p] = input.projects;
    expect(p.rows.map((r) => `${r.wbs} ${r.item}`)).toEqual(["1 Engineering", "1.1 BOM release", "1.2 Customer drawings 中文", "2 FAT at factory", "3 CR-02"]);

    const eng = p.rows[0];
    expect(eng).toMatchObject({ summary: true, depth: 0, start: "2026-11-23", target: "2026-12-11" });
    expect(p.rows[1]).toMatchObject({ depth: 1, summary: false, percent: 50, actionBy: "PE team", lastModified: "8 Dec 2026, 10:30" });
    expect(p.rows[2].overdue).toBe(true);
    expect(p.rows[3]).toMatchObject({ milestone: true, target: "2027-01-12" });
    expect(p.rows[4]).toMatchObject({ status: "CLOSED", closeDate: "2026-11-20", closingNote: "Agreed", overdue: false });

    expect(p.counts).toEqual({ OPEN: 3, IN_PROGRESS: 1, ON_HOLD: 0, CLOSED: 1, CANCELLED: 0 });
    expect(p.overdue).toBe(1);
    expect(p.start).toBe("2026-11-23");
    expect(p.target).toBe("2027-01-12");
    expect(p.customer).toBe("SITA");
    expect(input.exportedAt).toBe("8 Dec 2026, 10:30 (Asia/Singapore)");
  });

  it("takes every project when none are named", () => {
    const input = ganttExportInput(data, null, new Date());
    expect(input.projects.map((p) => p.code)).toEqual(["C0822", "C0815"]);
    expect(input.projects[1]).toMatchObject({ status: "On hold", customer: null });
  });

  it("writes a workbook with the Gantt and Projects sheets", async () => {
    const buf = await buildGanttXlsx(ganttExportInput(data, null, new Date()));
    expect(buf.subarray(0, 2).toString("latin1")).toBe("PK");
    const files = unzipSync(new Uint8Array(buf));
    const workbook = strFromU8(files["xl/workbook.xml"]);
    expect(workbook).toContain('name="Gantt"');
    expect(workbook).toContain('name="Projects"');
    const all =
      (files["xl/sharedStrings.xml"] ? strFromU8(files["xl/sharedStrings.xml"]) : "") +
      Object.keys(files)
        .filter((f) => f.startsWith("xl/worksheets/"))
        .map((f) => strFromU8(files[f]))
        .join("");
    for (const s of ["WBS", "Issue type", "Target date", "Closing note", "Last modified", "BOM release", "Customer drawings 中文", "In progress", "C0815"]) {
      expect(all).toContain(s);
    }
    // A real date: 11 Dec 2026 is serial 46367.
    expect(all).toContain("<v>46367</v>");
  });

  it("names the file after the project when there is one", () => {
    expect(ganttFileName(ganttExportInput(data, ["P1"], new Date()), TODAY)).toBe("Gantt C0822 Heathrow T5 eGates 2026-12-08.xlsx");
    expect(ganttFileName(ganttExportInput(data, null, new Date()), TODAY)).toBe("Gantt 2026-12-08.xlsx");
  });
});
