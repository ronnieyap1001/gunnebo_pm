import { describe, expect, it } from "vitest";
import { addMonths, weekStart } from "../dates";
import { parsePostpone, postponeBase, postponeBlocked } from "../gantt";
import { buildTaskLog, logEntriesOf, type LogSource } from "../taskLog";

const row = (id: string, type: string, data: Record<string, unknown>, at = `2026-12-${id.padStart(2, "0")}T03:00:00.000Z`): LogSource => ({
  id: `row-${id}`,
  opId: `op-${id}`,
  type,
  actor: "Me",
  occurredAt: at,
  data,
});

describe("task log", () => {
  it("lists progress from Record progress, from edits and from when the task was added, newest first", () => {
    const rows = [
      row("9", "task.progress", { text: "Supplier confirmed" }),
      row("8", "task.updated", { changes: { progress: { old: "First call", new: "" } } }),
      row("7", "task.updated", { changes: { progress: { old: "", new: "First call" }, percent: { old: 0, new: 10 } } }),
      row("6", "task.moved", { oldWbs: "1", newWbs: "2" }),
      row("5", "task.created", { fields: { item: "x", progress: "Started" } }),
    ];
    const log = buildTaskLog(rows.flatMap(logEntriesOf));
    expect(log.progress.map((e) => e.text)).toEqual(["Supplier confirmed", "First call", "Started"]);
    expect(log.due).toEqual([]);
  });

  it("lists postponements with their reason, and typed due dates apart", () => {
    const rows = [
      row("9", "task.postponed", { from: "2026-12-12", to: "2026-12-20", reason: "Waiting for drawings", count: 1 }),
      row("8", "task.updated", { changes: { target: { old: null, new: "2026-12-12" } } }),
    ];
    expect(buildTaskLog(rows.flatMap(logEntriesOf)).due).toMatchObject([
      { kind: "postponed", from: "2026-12-12", to: "2026-12-20", reason: "Waiting for drawings" },
      { kind: "dueChanged", from: null, to: "2026-12-12" },
    ]);
  });

  it("shows an entry made just now once: before and after History has it", () => {
    const mine = { id: "op-9", kind: "progress" as const, at: "2026-12-09T03:00:01.000Z", actor: "Me", text: "Done", pending: true };
    const old = logEntriesOf(row("8", "task.progress", { text: "Earlier" }));
    expect(buildTaskLog(old, [mine]).progress.map((e) => [e.text, e.pending])).toEqual([["Done", true], ["Earlier", undefined]]);
    const saved = [...logEntriesOf(row("9", "task.progress", { text: "Done" })), ...old];
    expect(buildTaskLog(saved, [mine]).progress.map((e) => [e.text, e.pending])).toEqual([["Done", undefined], ["Earlier", undefined]]);
  });

  it("survives rows it can't read", () => {
    expect([row("1", "task.updated", {}), row("2", "task.progress", { text: 5 }), { ...row("3", "task.created", {}), data: undefined }].flatMap(logEntriesOf)).toEqual([]);
  });
});

describe("postponing", () => {
  const t = { status: "OPEN" as const, target: "2026-12-10" };
  it("needs a due date, an open task and a later date", () => {
    expect(parsePostpone(t, { target: "2026-12-17", reason: "  waiting\nfor PE " })).toEqual({ ok: true, value: { from: "2026-12-10", to: "2026-12-17", reason: "waiting for PE" } });
    expect(parsePostpone(t, { target: "2026-12-10" })).toEqual({ ok: false, error: "Choose a date after the current due date (10 Dec 2026)." });
    expect(parsePostpone(t, { target: "soon" })).toMatchObject({ ok: false });
    expect(postponeBlocked({ ...t, target: null })).toMatch(/no due date/);
    expect(postponeBlocked({ ...t, status: "CLOSED" })).toMatch(/completed/);
    expect(postponeBlocked(t)).toBeNull();
  });
  it("counts from today once the due date has passed", () => {
    expect(postponeBase("2026-12-10", "2026-12-31")).toBe("2026-12-31");
    expect(postponeBase("2027-01-10", "2026-12-31")).toBe("2027-01-10");
  });
  it("adds months and finds Mondays", () => {
    expect([addMonths("2026-12-31", 2), addMonths("2027-01-31", 1), addMonths("2026-03-31", -1), addMonths("2026-12-15", 1)]).toEqual(["2027-02-28", "2027-02-28", "2026-02-28", "2027-01-15"]);
    expect([weekStart("2026-12-31"), weekStart("2026-12-28"), weekStart("2027-01-03"), weekStart("1969-12-31")]).toEqual(["2026-12-28", "2026-12-28", "2026-12-28", "1969-12-29"]);
  });
});
