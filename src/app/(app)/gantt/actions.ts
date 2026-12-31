"use server";

/**
 * Gantt writes and lazy reads. Every write: sign-in check + context with the browser's opId (runAction) → zod-parse →
 * service → plain-English ActionResult. Retrying with the same opId is safe (the services are idempotent per opId).
 * Writes answer with the tasks they changed (`upserts`) and removed (`removedIds`); the browser merges them.
 */
import { z } from "zod";
import type { ActionResult } from "@/lib/action-result";
import { runAction, runQuery } from "@/server/actions/run";
import { getGanttData, getTaskHistory, getTaskLog, scheduleWbsFixes, type GanttData, type HistoryPageDTO, type TaskLogDTO } from "@/server/queries";
import {
  AppError,
  archiveTask,
  createTask,
  moveTask,
  moveTaskToProject,
  postponeTask,
  recordTaskProgress,
  restoreTaskBatch,
  updateTask,
  type TaskActionResult,
  type TaskChanges,
} from "@/server/services";

const Id = z.string().min(1).max(200);
/** Field values are checked by the service (parseTaskPatch), with friendlier messages. */
const Fields = z.record(z.string(), z.unknown());

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const r = schema.safeParse(input);
  if (!r.success) throw new AppError("VALIDATION", "Some of the input was not valid. Reload the page and try again.");
  return r.data;
}

/** The browser gets the changes; the WBS copies in Notion are rewritten after answering. */
function changes(r: TaskActionResult): TaskChanges {
  scheduleWbsFixes(r.wbsFixes);
  const out: TaskChanges = { upserts: r.upserts, removedIds: r.removedIds };
  if (r.batchId) out.batchId = r.batchId;
  return out;
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export async function loadGanttAction(): Promise<ActionResult<GanttData>> {
  return runQuery(() => getGanttData());
}

export async function taskHistoryAction(taskId: string, cursor: string | null, limit?: number): Promise<ActionResult<HistoryPageDTO>> {
  return runQuery(() =>
    getTaskHistory(parse(Id, taskId), cursor ? parse(z.string().max(500), cursor) : null, limit ? parse(z.number().int().min(1).max(100), limit) : undefined),
  );
}

export async function taskLogAction(taskId: string): Promise<ActionResult<TaskLogDTO>> {
  return runQuery(() => getTaskLog(parse(Id, taskId)));
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

export async function createTaskAction(
  opId: string,
  input: { projectId: string; parentId?: string | null; afterId?: string | null; fields: Record<string, unknown> },
): Promise<ActionResult<TaskChanges>> {
  return runAction(opId, async (ctx) => {
    const i = parse(
      z.object({ projectId: Id, parentId: Id.nullable().optional(), afterId: Id.nullable().optional(), fields: Fields }),
      input,
    );
    return changes(await createTask(ctx, i));
  });
}

export async function updateTaskAction(opId: string, input: { taskId: string; patch: Record<string, unknown> }): Promise<ActionResult<TaskChanges>> {
  return runAction(opId, async (ctx) => {
    const i = parse(z.object({ taskId: Id, patch: Fields }), input);
    return changes(await updateTask(ctx, i));
  });
}

export async function postponeTaskAction(opId: string, input: { taskId: string; target: string; reason?: string }): Promise<ActionResult<TaskChanges>> {
  return runAction(opId, async (ctx) => {
    const i = parse(z.object({ taskId: Id, target: z.string().max(20), reason: z.string().max(2000).optional() }), input);
    return changes(await postponeTask(ctx, i));
  });
}

export async function recordProgressAction(opId: string, input: { taskId: string; text: string }): Promise<ActionResult<TaskChanges>> {
  return runAction(opId, async (ctx) => {
    const i = parse(z.object({ taskId: Id, text: z.string() }), input);
    return changes(await recordTaskProgress(ctx, i));
  });
}

export async function moveTaskAction(
  opId: string,
  input: { taskId: string; parentId: string | null; afterId: string | null },
): Promise<ActionResult<TaskChanges>> {
  return runAction(opId, async (ctx) => {
    const i = parse(z.object({ taskId: Id, parentId: Id.nullable(), afterId: Id.nullable() }), input);
    return changes(await moveTask(ctx, i));
  });
}

export async function archiveTaskAction(opId: string, input: { taskId: string }): Promise<ActionResult<TaskChanges>> {
  return runAction(opId, async (ctx) => {
    const i = parse(z.object({ taskId: Id }), input);
    return changes(await archiveTask(ctx, i));
  });
}

export async function restoreTasksAction(
  opId: string,
  input: { projectId: string; batchId: string; taskIds?: string[] },
): Promise<ActionResult<TaskChanges>> {
  return runAction(opId, async (ctx) => {
    const i = parse(z.object({ projectId: Id, batchId: z.string().min(1).max(200), taskIds: z.array(Id).max(500).optional() }), input);
    return changes(await restoreTaskBatch(ctx, i));
  });
}

export async function moveTaskToProjectAction(opId: string, input: { taskId: string; projectId: string }): Promise<ActionResult<TaskChanges>> {
  return runAction(opId, async (ctx) => {
    const i = parse(z.object({ taskId: Id, projectId: Id }), input);
    return changes(await moveTaskToProject(ctx, i));
  });
}
