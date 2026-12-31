import { describe, expect, it } from "vitest";
import { buildTaskForest, allNodes } from "@/domain/gantt";
import { buildTaskLog } from "@/domain/taskLog";
import type { StoredTask } from "@/server/repo/types";
import { getGanttData, getTaskHistory, getTaskLog } from "@/server/queries/gantt";
import { archiveTask, createTask, moveTask, moveTaskToProject, postponeTask, recordTaskProgress, restoreTaskBatch, updateTask, wbsFixesFor, writeWbsFixes } from "@/server/services/tasks";
import { allHistory, expectAppError, historyOfType, NOW, TODAY, world, type World } from "./_helpers";

async function project(w: World, code = "C0822", over: { archived?: boolean } = {}) {
  return w.repo.projects.create({
    code,
    name: "Heathrow T5 gates",
    status: "ACTIVE",
    details: {},
    flow: { nodes: {}, edges: [] },
    cells: {},
    progress: 0,
    templateRevision: 0,
    syncDismissed: {},
    setup: "READY",
    archived: over.archived ?? false,
  });
}

async function add(w: World, projectId: string, item: string, extra: { parentId?: string | null; afterId?: string | null; fields?: object } = {}) {
  const r = await createTask(w.ctx(), { projectId, parentId: extra.parentId, afterId: extra.afterId, fields: { item, ...extra.fields } });
  return r.upserts[0];
}

/** "1 Item" lines of a project's outline as the screen would number it. */
async function outlineOf(w: World, projectId: string): Promise<string[]> {
  const tasks = await w.repo.tasks.listByProject(projectId);
  const pt = buildTaskForest(tasks).get(projectId);
  return pt ? allNodes(pt).map((n) => `${n.wbs} ${n.task.item}`) : [];
}

describe("createTask", () => {
  it("adds a task with the defaults, its WBS copy and one History row", async () => {
    const w = world();
    const p = await project(w);
    const r = await createTask(w.ctx(), { projectId: p.id, fields: { item: "  Submit shop drawings " } });
    expect(r.upserts).toHaveLength(1);
    const t = r.upserts[0];
    expect(t).toMatchObject({
      projectId: p.id,
      parentId: null,
      item: "Submit shop drawings",
      start: TODAY,
      target: null,
      status: "OPEN",
      percent: 0,
      dateAdded: TODAY,
      lastModified: NOW,
      archived: false,
    });
    expect((await w.repo.tasks.get(t.id))?.wbs).toBe("1");
    const [h] = await historyOfType(w, "task.created");
    expect(h.summary).toBe('C0822 · Added task 1 "Submit shop drawings"');
    expect(h.data).toMatchObject({ taskId: t.id, wbs: "1", item: "Submit shop drawings" });
    expect((await w.repo.history.listByTask(t.id)).items).toHaveLength(1);
  });

  it("applies the field rules on creation (closed → 100 % and closed today; a past target moves the start)", async () => {
    const w = world();
    const p = await project(w);
    const closed = await add(w, p.id, "Old item", { fields: { status: "CLOSED" } });
    expect(closed).toMatchObject({ status: "CLOSED", percent: 100, closeDate: TODAY });
    const late = await add(w, p.id, "Late item", { fields: { target: "2026-10-01" } });
    expect(late).toMatchObject({ start: "2026-10-01", target: "2026-10-01" });
  });

  it("adds subtasks under a task, after a given sibling or first, and numbers the outline", async () => {
    const w = world();
    const p = await project(w);
    const a = await add(w, p.id, "Design");
    const b = await add(w, p.id, "Install");
    const a1 = await add(w, p.id, "Drawings", { parentId: a.id });
    await add(w, p.id, "Approval", { parentId: a.id });
    await add(w, p.id, "Survey", { parentId: a.id, afterId: null });
    await add(w, p.id, "Review", { parentId: a.id, afterId: a1.id });
    await add(w, p.id, "Commission", { afterId: b.id });
    expect(await outlineOf(w, p.id)).toEqual([
      "1 Design",
      "1.1 Survey",
      "1.2 Drawings",
      "1.3 Review",
      "1.4 Approval",
      "2 Install",
      "3 Commission",
    ]);
  });

  it("renumbers the siblings when there is no room left between two orders", async () => {
    const w = world();
    const p = await project(w);
    const a = await add(w, p.id, "A");
    const b = await add(w, p.id, "B");
    await w.repo.tasks.update(b.id, { order: a.order + 1e-9 });
    const r = await createTask(w.ctx(), { projectId: p.id, afterId: a.id, fields: { item: "Between" } });
    expect(r.upserts.map((t) => t.item).sort()).toEqual(["B", "Between"]);
    expect(await outlineOf(w, p.id)).toEqual(["1 A", "2 Between", "3 B"]);
  });

  it("is safe to retry: the same opId adds the task and logs it once", async () => {
    const w = world();
    const p = await project(w);
    const ctx = w.ctx();
    w.repo.beforeWrite = (op) => {
      if (op === "history.append") throw new Error("crash");
    };
    await expect(createTask(ctx, { projectId: p.id, fields: { item: "Once" } })).rejects.toThrow("crash");
    w.repo.beforeWrite = null;
    const r = await createTask(ctx, { projectId: p.id, fields: { item: "Once" } });
    const again = await createTask(ctx, { projectId: p.id, fields: { item: "Once" } });
    expect(again.upserts[0].id).toBe(r.upserts[0].id);
    expect(await w.repo.tasks.listByProject(p.id)).toHaveLength(1);
    expect(await historyOfType(w, "task.created")).toHaveLength(1);
  });

  it("refuses an empty item, bad fields, an unknown parent, an archived project and too deep an outline", async () => {
    const w = world();
    const p = await project(w);
    await expectAppError(createTask(w.ctx(), { projectId: p.id, fields: {} }), "VALIDATION", /Item can't be empty/);
    await expectAppError(createTask(w.ctx(), { projectId: p.id, fields: { item: "x", percent: 120 } }), "VALIDATION", /Percent/);
    await expectAppError(createTask(w.ctx(), { projectId: p.id, parentId: "nope", fields: { item: "x" } }), "NOT_FOUND");
    const gone = await project(w, "C0001", { archived: true });
    await expectAppError(createTask(w.ctx(), { projectId: gone.id, fields: { item: "x" } }), "VALIDATION", /archived/);
    let parent = await add(w, p.id, "L0");
    for (let i = 1; i <= 7; i++) parent = await add(w, p.id, `L${i}`, { parentId: parent.id });
    await expectAppError(createTask(w.ctx(), { projectId: p.id, parentId: parent.id, fields: { item: "L8" } }), "VALIDATION", /8 levels/);
    expect(w.repo.store.history.filter((h) => h.type === "task.created")).toHaveLength(8);
  });
});

describe("updateTask", () => {
  it("logs every changed field old → new, then writes the task with Last modified", async () => {
    const w = world();
    const p = await project(w);
    const t = await add(w, p.id, "Submit drawings");
    const ctx = w.ctx({ now: "2026-10-26T03:00:00.000Z", today: "2026-10-26" });
    const r = await updateTask(ctx, { taskId: t.id, patch: { status: "CLOSED", closingNote: "Approved by customer" } });
    expect(r.upserts[0]).toMatchObject({
      status: "CLOSED",
      percent: 100,
      closeDate: "2026-10-26",
      closingNote: "Approved by customer",
      lastModified: "2026-10-26T03:00:00.000Z",
    });
    const [h] = await historyOfType(w, "task.updated");
    expect(h.summary).toBe('C0822 · Task 1 "Submit drawings": Percent 0 % → 100 %; Status Open → Closed; Closing note updated; Close date — → 26 Oct 2026');
    expect(h.data).toMatchObject({
      taskId: t.id,
      changes: {
        status: { old: "OPEN", new: "CLOSED" },
        percent: { old: 0, new: 100 },
        closeDate: { old: null, new: "2026-10-26" },
        closingNote: { old: "", new: "Approved by customer" },
      },
    });
    expect(h.oldDisplay).toContain("Status: Open");
  });

  it("does nothing (no History) when nothing changes, and keeps one field's display simple", async () => {
    const w = world();
    const p = await project(w);
    const t = await add(w, p.id, "Item");
    await updateTask(w.ctx(), { taskId: t.id, patch: { item: "Item", actionBy: "" } });
    expect(await historyOfType(w, "task.updated")).toHaveLength(0);
    await updateTask(w.ctx(), { taskId: t.id, patch: { actionBy: "PE team" } });
    const [h] = await historyOfType(w, "task.updated");
    expect([h.oldDisplay, h.newDisplay]).toEqual(["—", "PE team"]);
  });

  it("writes History before the task, so a retry after a crash finishes with one row", async () => {
    const w = world();
    const p = await project(w);
    const t = await add(w, p.id, "Item");
    const ctx = w.ctx();
    w.repo.beforeWrite = (op) => {
      if (op === "tasks.update") throw new Error("crash");
    };
    await expect(updateTask(ctx, { taskId: t.id, patch: { percent: 40 } })).rejects.toThrow("crash");
    expect(await historyOfType(w, "task.updated")).toHaveLength(1);
    expect((await w.repo.tasks.get(t.id))?.percent).toBe(0);
    w.repo.beforeWrite = null;
    const r = await updateTask(ctx, { taskId: t.id, patch: { percent: 40 } });
    expect(r.upserts[0]).toMatchObject({ percent: 40, status: "IN_PROGRESS" });
    await updateTask(ctx, { taskId: t.id, patch: { percent: 40 } });
    expect(await historyOfType(w, "task.updated")).toHaveLength(1);
  });

  it("refuses invalid changes and edits of deleted tasks", async () => {
    const w = world();
    const p = await project(w);
    const t = await add(w, p.id, "Item");
    await expectAppError(updateTask(w.ctx(), { taskId: t.id, patch: { start: "2026-11-10", target: "2026-11-01" } }), "VALIDATION", /start date is after/);
    await expectAppError(updateTask(w.ctx(), { taskId: t.id, patch: { owner: "x" } }), "VALIDATION", /not a task field/);
    await expectAppError(updateTask(w.ctx(), { taskId: "missing", patch: { item: "x" } }), "NOT_FOUND");
    await archiveTask(w.ctx(), { taskId: t.id });
    await expectAppError(updateTask(w.ctx(), { taskId: t.id, patch: { item: "x" } }), "VALIDATION", /deleted/);
  });
});

describe("postponeTask", () => {
  it("moves the due date, counts it and keeps old and new date and the reason in History", async () => {
    const w = world();
    const p = await project(w);
    const t = await add(w, p.id, "Submit drawings", { fields: { target: "2026-10-30" } });
    expect(t.postponed).toBe(0);
    const r = await postponeTask(w.ctx(), { taskId: t.id, target: "2026-11-06", reason: "Waiting for SITA" });
    expect(r.upserts[0]).toMatchObject({ target: "2026-11-06", postponed: 1, start: TODAY, status: "OPEN" });
    await postponeTask(w.ctx(), { taskId: t.id, target: "2026-11-20" });
    expect(await w.repo.tasks.get(t.id)).toMatchObject({ target: "2026-11-20", postponed: 2 });
    const [two, one] = await historyOfType(w, "task.postponed");
    expect(one.summary).toBe('C0822 · Task 1 "Submit drawings": postponed (1×) from 30 Oct 2026 to 6 Nov 2026. Waiting for SITA');
    expect(one.data).toMatchObject({ taskId: t.id, from: "2026-10-30", to: "2026-11-06", days: 7, count: 1, reason: "Waiting for SITA" });
    expect([two.oldDisplay, two.newDisplay]).toEqual(["6 Nov 2026", "20 Nov 2026"]);
  });

  it("does not count a due date typed over, and lists both in the log", async () => {
    const w = world();
    const p = await project(w);
    const t = await add(w, p.id, "Item", { fields: { target: "2026-10-30" } });
    await postponeTask(w.ctx({ now: "2026-10-26T01:00:00.000Z" }), { taskId: t.id, target: "2026-11-06" });
    await updateTask(w.ctx({ now: "2026-10-27T01:00:00.000Z" }), { taskId: t.id, patch: { target: "2026-11-05" } });
    expect((await w.repo.tasks.get(t.id))?.postponed).toBe(1);
    const log = buildTaskLog((await getTaskLog(w.repo, t.id)).entries);
    expect(log.due.map((e) => [e.kind, e.from, e.to])).toEqual([
      ["dueChanged", "2026-11-06", "2026-11-05"],
      ["postponed", "2026-10-30", "2026-11-06"],
    ]);
  });

  it("puts the count right after two people postponed at the same moment", async () => {
    const w = world();
    const p = await project(w);
    const t = await add(w, p.id, "Item", { fields: { target: "2026-10-30" } });
    await postponeTask(w.ctx(), { taskId: t.id, target: "2026-11-06" });
    await postponeTask(w.ctx(), { taskId: t.id, target: "2026-11-13" });
    // Both had read "0 so far": two rows in History, but the number says 1.
    await w.repo.tasks.update(t.id, { postponed: 1 });
    const r = await postponeTask(w.ctx(), { taskId: t.id, target: "2026-11-20" });
    expect(r.upserts[0].postponed).toBe(3);
  });

  it("counts once when retried: after a crash, after an answer that got lost, and after another change", async () => {
    const w = world();
    const p = await project(w);
    const t = await add(w, p.id, "Item", { fields: { target: "2026-10-30" } });
    const ctx = w.ctx();
    w.repo.beforeWrite = (op) => {
      if (op === "tasks.update") throw new Error("crash");
    };
    await expect(postponeTask(ctx, { taskId: t.id, target: "2026-11-06" })).rejects.toThrow("crash");
    w.repo.beforeWrite = null;
    await postponeTask(ctx, { taskId: t.id, target: "2026-11-06" });
    await postponeTask(ctx, { taskId: t.id, target: "2026-11-06" });
    await updateTask(w.ctx(), { taskId: t.id, patch: { actionBy: "PE team" } });
    const again = await postponeTask(ctx, { taskId: t.id, target: "2026-11-06" });
    expect(again.upserts[0]).toMatchObject({ target: "2026-11-06", postponed: 1, actionBy: "PE team" });
    expect(await historyOfType(w, "task.postponed")).toHaveLength(1);
  });

  it("refuses an earlier date, a task without a due date, a completed and a deleted one", async () => {
    const w = world();
    const p = await project(w);
    const t = await add(w, p.id, "Item", { fields: { target: "2026-10-30" } });
    await expectAppError(postponeTask(w.ctx(), { taskId: t.id, target: "2026-10-29" }), "VALIDATION", /after the current due date/);
    await expectAppError(postponeTask(w.ctx(), { taskId: t.id, target: "later" }), "VALIDATION", /new due date/);
    await expectAppError(postponeTask(w.ctx(), { taskId: (await add(w, p.id, "No date")).id, target: "2026-11-01" }), "VALIDATION", /no due date/);
    await updateTask(w.ctx(), { taskId: t.id, patch: { status: "CLOSED" } });
    await expectAppError(postponeTask(w.ctx(), { taskId: t.id, target: "2026-11-01" }), "VALIDATION", /completed/);
    await archiveTask(w.ctx(), { taskId: t.id });
    await expectAppError(postponeTask(w.ctx(), { taskId: t.id, target: "2026-11-01" }), "VALIDATION", /deleted/);
    expect(await historyOfType(w, "task.postponed")).toHaveLength(0);
  });
});

describe("recordTaskProgress", () => {
  it("keeps every entry in the log, the same text twice too, and shows the last one as Progress", async () => {
    const w = world();
    const p = await project(w);
    const t = await add(w, p.id, "Item", { fields: { progress: "Started" } });
    const texts = ["Called the factory\nNo answer", "Chased again", "Chased again"];
    for (const [i, text] of texts.entries()) await recordTaskProgress(w.ctx({ now: `2026-10-2${6 + i}T01:00:00.000Z` }), { taskId: t.id, text });
    await updateTask(w.ctx({ now: "2026-10-29T01:00:00.000Z" }), { taskId: t.id, patch: { progress: "Typed in the grid" } });
    expect(await w.repo.tasks.get(t.id)).toMatchObject({ progress: "Typed in the grid", status: "OPEN" });
    const log = await getTaskLog(w.repo, t.id);
    expect(log.more).toBe(false);
    expect(buildTaskLog(log.entries).progress.map((e) => e.text)).toEqual(["Typed in the grid", "Chased again", "Chased again", "Called the factory\nNo answer", "Started"]);
    const rows = await historyOfType(w, "task.progress");
    expect(rows[2].summary).toBe('C0822 · Task 1 "Item": Called the factory No answer');
  });

  it("is safe to retry and refuses an empty text or a deleted task", async () => {
    const w = world();
    const p = await project(w);
    const t = await add(w, p.id, "Item");
    const ctx = w.ctx();
    w.repo.beforeWrite = (op) => {
      if (op === "tasks.update") throw new Error("crash");
    };
    await expect(recordTaskProgress(ctx, { taskId: t.id, text: "Once" })).rejects.toThrow("crash");
    w.repo.beforeWrite = null;
    await recordTaskProgress(ctx, { taskId: t.id, text: "Once" });
    await recordTaskProgress(ctx, { taskId: t.id, text: "Once" });
    expect(await historyOfType(w, "task.progress")).toHaveLength(1);
    expect((await w.repo.tasks.get(t.id))?.progress).toBe("Once");
    await expectAppError(recordTaskProgress(w.ctx(), { taskId: t.id, text: "  \n" }), "VALIDATION", /what happened/);
    await archiveTask(w.ctx(), { taskId: t.id });
    await expectAppError(recordTaskProgress(w.ctx(), { taskId: t.id, text: "x" }), "VALIDATION", /deleted/);
  });
});

describe("moveTask", () => {
  async function tree(w: World) {
    const p = await project(w);
    const a = await add(w, p.id, "A");
    const b = await add(w, p.id, "B");
    const b1 = await add(w, p.id, "B1", { parentId: b.id });
    const b2 = await add(w, p.id, "B2", { parentId: b.id });
    const c = await add(w, p.id, "C");
    return { p, a, b, b1, b2, c };
  }

  it("indents, outdents and reorders with the subtasks, logging old → new WBS", async () => {
    const w = world();
    const { p, a, b, b2, c } = await tree(w);
    await moveTask(w.ctx(), { taskId: c.id, parentId: b.id, afterId: b2.id });
    expect(await outlineOf(w, p.id)).toEqual(["1 A", "2 B", "2.1 B1", "2.2 B2", "2.3 C"]);
    const [h] = await historyOfType(w, "task.moved");
    expect(h.summary).toBe('C0822 · Moved task 3 "C" to 2.3');
    await moveTask(w.ctx(), { taskId: b.id, parentId: a.id, afterId: null });
    expect(await outlineOf(w, p.id)).toEqual(["1 A", "1.1 B", "1.1.1 B1", "1.1.2 B2", "1.1.3 C"]);
    await moveTask(w.ctx(), { taskId: b.id, parentId: null, afterId: null });
    expect(await outlineOf(w, p.id)).toEqual(["1 B", "1.1 B1", "1.2 B2", "1.3 C", "2 A"]);
  });

  it("does nothing when the task is already there, refuses loops, unknown targets and too deep outlines", async () => {
    const w = world();
    const { a, b, b1 } = await tree(w);
    expect(await moveTask(w.ctx(), { taskId: b.id, parentId: null, afterId: a.id })).toMatchObject({ upserts: [], removedIds: [] });
    expect(await historyOfType(w, "task.moved")).toHaveLength(0);
    await expectAppError(moveTask(w.ctx(), { taskId: b.id, parentId: b1.id, afterId: null }), "CYCLE");
    await expectAppError(moveTask(w.ctx(), { taskId: b.id, parentId: b.id, afterId: null }), "CYCLE");
    await expectAppError(moveTask(w.ctx(), { taskId: b.id, parentId: "nope", afterId: null }), "NOT_FOUND");
    await expectAppError(moveTask(w.ctx(), { taskId: b.id, parentId: null, afterId: b1.id }), "NOT_FOUND");
  });

  it("returns the WBS copies to rewrite and writes them", async () => {
    const w = world();
    const { p, a, c } = await tree(w);
    const r = await moveTask(w.ctx(), { taskId: c.id, parentId: null, afterId: null });
    // Every number shifts: C 3 → 1, A 1 → 2, B 2 → 3 and its subtasks with it.
    expect(r.wbsFixes.map((f) => f.wbs).sort()).toEqual(["1", "2", "3", "3.1", "3.2"]);
    expect(await writeWbsFixes(w.repo, r.wbsFixes)).toBe(5);
    const stored = await w.repo.tasks.listByProject(p.id);
    expect(wbsFixesFor(p.id, stored)).toEqual([]);
    expect(stored.find((t) => t.id === a.id)?.wbs).toBe("2");
  });
});

describe("archiveTask / restoreTaskBatch", () => {
  it("deletes a task with its subtasks as one batch, and Undo restores exactly them", async () => {
    const w = world();
    const p = await project(w);
    const a = await add(w, p.id, "A");
    const a1 = await add(w, p.id, "A1", { parentId: a.id });
    const a11 = await add(w, p.id, "A11", { parentId: a1.id });
    await add(w, p.id, "B");
    const del = await archiveTask(w.ctx(), { taskId: a.id });
    expect(del.removedIds.sort()).toEqual([a.id, a1.id, a11.id].sort());
    expect(await outlineOf(w, p.id)).toEqual(["1 B"]);
    const [h] = await historyOfType(w, "task.archived");
    expect(h.summary).toBe('C0822 · Deleted task 1 "A" and 2 subtasks');
    expect((await w.repo.history.listByTask(a11.id)).items.map((e) => e.type)).toEqual(["task.archived", "task.created"]);

    const undo = await restoreTaskBatch(w.ctx(), { projectId: p.id, batchId: del.batchId!, taskIds: del.removedIds });
    expect(undo.upserts.map((t) => t.id).sort()).toEqual(del.removedIds.sort());
    expect(await outlineOf(w, p.id)).toEqual(["1 A", "1.1 A1", "1.1.1 A11", "2 B"]);
    const [r] = await historyOfType(w, "task.restored");
    expect(r.summary).toBe('C0822 · Restored task "A" and 2 subtasks');
    const restored = (await w.repo.tasks.get(a1.id)) as StoredTask;
    expect(restored.archiveBatch).toBeUndefined();
    expect(restored.archivedAt).toBeUndefined();
  });

  it("keeps an earlier delete's batch, and finishes an interrupted delete on retry", async () => {
    const w = world();
    const p = await project(w);
    const a = await add(w, p.id, "A");
    const a1 = await add(w, p.id, "A1", { parentId: a.id });
    const ctx = w.ctx();
    let writes = 0;
    w.repo.beforeWrite = (op) => {
      if (op === "tasks.update" && ++writes === 2) throw new Error("crash");
    };
    await expect(archiveTask(ctx, { taskId: a.id })).rejects.toThrow("crash");
    w.repo.beforeWrite = null;
    const r = await archiveTask(ctx, { taskId: a.id });
    expect(r.removedIds.sort()).toEqual([a.id, a1.id].sort());
    expect(await w.repo.tasks.listByProject(p.id)).toEqual([]);
    expect(await historyOfType(w, "task.archived")).toHaveLength(1);
    const other = await archiveTask(w.ctx(), { taskId: a1.id });
    expect(other).toMatchObject({ removedIds: [a1.id], batchId: ctx.opId });
  });

  it("restores nothing for an unknown batch, and is safe to retry", async () => {
    const w = world();
    const p = await project(w);
    const a = await add(w, p.id, "A");
    expect(await restoreTaskBatch(w.ctx(), { projectId: p.id, batchId: "nope" })).toMatchObject({ upserts: [] });
    const del = await archiveTask(w.ctx(), { taskId: a.id });
    const ctx = w.ctx();
    await restoreTaskBatch(ctx, { projectId: p.id, batchId: del.batchId! });
    const again = await restoreTaskBatch(ctx, { projectId: p.id, batchId: del.batchId!, taskIds: [a.id] });
    expect(again.upserts.map((t) => t.id)).toEqual([a.id]);
    expect(await historyOfType(w, "task.restored")).toHaveLength(1);
    expect((await allHistory(w)).map((e) => e.type)).toEqual(["task.restored", "task.archived", "task.created"]);
  });
});

describe("getGanttData", () => {
  it("lists live projects by code with their tasks, issue types and people to suggest", async () => {
    const w = world();
    const b = await project(w, "C0002");
    const a = await project(w, "C0001");
    const gone = await project(w, "C0003");
    await add(w, a.id, "One", { fields: { issueType: "Punch item", actionBy: "Supplier" } });
    const two = await add(w, b.id, "Two", { fields: { issueType: "risk", actionBy: "pe team" } });
    await add(w, b.id, "Three", { fields: { actionBy: "PE team" } });
    await add(w, gone.id, "Hidden");
    await w.repo.projects.update(gone.id, { archived: true });
    const deleted = await add(w, a.id, "Deleted");
    await archiveTask(w.ctx(), { taskId: deleted.id });

    const g = await getGanttData(w.repo, { today: TODAY, timeZone: "Asia/Singapore" }, {}, new Date(NOW));
    expect(g.projects.map((p) => p.code)).toEqual(["C0001", "C0002"]);
    expect(g.tasks.map((t) => t.item).sort()).toEqual(["One", "Three", "Two"]);
    expect(g.tasks[0]).not.toHaveProperty("createOp");
    expect(g.issueTypes).toEqual(["Issue", "Risk", "Milestone", "Change request", "Decision", "Info", "Event", "Punch item", "Task"]);
    expect(g.people).toEqual(["pe team", "Supplier"]);
    expect(g).toMatchObject({ today: TODAY, readAt: NOW });

    await updateTask(w.ctx(), { taskId: two.id, patch: { percent: 10 } });
    expect((await getTaskHistory(w.repo, two.id)).items.map((e) => e.type)).toEqual(["task.updated", "task.created"]);
  });
});

describe("moveTaskToProject", () => {
  it("moves a task with its subtasks to the end of another project, logging both projects", async () => {
    const w = world();
    const a = await project(w, "C0822");
    const b = await project(w, "C0900");
    const x = await add(w, a.id, "Design");
    const x1 = await add(w, a.id, "Drawings", { parentId: x.id });
    await add(w, a.id, "Install");
    await add(w, b.id, "Survey");
    const r = await moveTaskToProject(w.ctx(), { taskId: x.id, projectId: b.id });
    expect(r.upserts.map((t) => t.id).sort()).toEqual([x.id, x1.id].sort());
    expect(await outlineOf(w, a.id)).toEqual(["1 Install"]);
    expect(await outlineOf(w, b.id)).toEqual(["1 Survey", "2 Design", "2.1 Drawings"]);
    expect(r.wbsFixes).toEqual(expect.arrayContaining([expect.objectContaining({ wbs: "1" }), expect.objectContaining({ id: x.id, wbs: "2" })]));
    const [h] = await historyOfType(w, "task.moved");
    expect(h.summary).toBe('C0900 · Moved task "Design" and 1 subtask from C0822 (1) to C0900 (2)');
    expect(h.projectId).toBe(b.id);
  });

  it("does nothing for the same project, is safe to retry, and refuses archived projects", async () => {
    const w = world();
    const a = await project(w, "C0822");
    const b = await project(w, "C0900");
    const old = await project(w, "C0100", { archived: true });
    const x = await add(w, a.id, "Design");
    expect(await moveTaskToProject(w.ctx(), { taskId: x.id, projectId: a.id })).toMatchObject({ upserts: [] });
    const ctx = w.ctx();
    await moveTaskToProject(ctx, { taskId: x.id, projectId: b.id });
    const again = await moveTaskToProject(ctx, { taskId: x.id, projectId: b.id });
    expect(again.upserts.map((t) => t.id)).toEqual([x.id]);
    expect(await historyOfType(w, "task.moved")).toHaveLength(1);
    await expectAppError(moveTaskToProject(w.ctx(), { taskId: x.id, projectId: old.id }), "VALIDATION");
  });
});
