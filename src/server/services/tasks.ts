import "server-only";
/**
 * Gantt tasks (action items of projects): add, edit, move in the outline, delete (archive, with Undo) and restore.
 *
 * Every action writes one History row (type `task.*`) whose data names the task (`data.taskId`; a change to a whole
 * branch also lists `data.taskIds`), so each task's own history can be listed.
 *
 * Retries are safe per opId:
 * - add: the task carries createOp = opId, so a retry finds it instead of adding it twice; then History (once).
 * - edit, postpone, record progress, move, delete, restore: History first, then the task rows. The old values exist nowhere else, so an
 *   interrupted action must not lose them; a retry works the change out again from the rows as they are and finishes
 *   it (appendHistory never logs an opId twice).
 *
 * The WBS number is not data: it follows from the outline (parent + order). Each task keeps a copy for people browsing
 * Notion; actions that change the outline return the copies to rewrite (`wbsFixes`), which the caller writes after
 * answering (writeWbsFixes), so the screen never waits for them.
 *
 * Notion queries can lag a moment behind writes. Rows an action names (the task, its new parent, the sibling to go
 * after) are therefore read by id when a query does not return them, and results carry only the rows the action
 * changed (the screen merges them), never "the whole project as the query saw it".
 */
import {
  applyTaskRules,
  buildTaskForest,
  displayTaskField,
  isDescendant,
  MAX_TASK_DEPTH,
  newTaskFields,
  orderForPlacement,
  parsePostpone,
  parseTaskPatch,
  renumberedOrders,
  subtree,
  TASK_FIELD_KEYS,
  TASK_FIELD_LABELS,
  taskFieldsOf,
  type ProjectTasks,
  type TaskFields,
  type TaskNode,
} from "@/domain/gantt";
import { daysBetween, formatYmd } from "@/domain/dates";
import { truncate } from "@/domain/format";
import type { Project, Task } from "@/domain/types";
import type { Repo, StoredTask } from "@/server/repo/types";
import { alreadyLogged, appendHistory, AppError, EV, notFound, summaryFor, type Ctx } from "./context";
import { requireProject, settleAll } from "./projects";

/** A task as the screens get it (no storage bookkeeping). */
export type TaskDTO = Task;

export function toTaskDTO(t: StoredTask): TaskDTO {
  const { createOp: _createOp, lastOp: _lastOp, wbs: _wbs, archivedAt: _archivedAt, archiveBatch: _archiveBatch, ...rest } = t;
  return rest;
}

/** What an action changed, for the screen to merge into what it shows. */
export interface TaskChanges {
  /** Tasks the action added or changed, as they are now. */
  upserts: TaskDTO[];
  /** Tasks the action took off the chart (deleted). */
  removedIds: string[];
  /** Delete: the batch Undo restores. */
  batchId?: string;
}

/** A WBS copy in Notion that no longer matches the outline. */
export interface WbsFix {
  id: string;
  wbs: string;
}

export interface TaskActionResult extends TaskChanges {
  /** WBS copies to rewrite (best effort, after answering). */
  wbsFixes: WbsFix[];
}

const NONE: TaskActionResult = { upserts: [], removedIds: [], wbsFixes: [] };
/** Stand-in id of a task that is about to be created (its outline number is worked out before it exists). */
const NEW_ID = "\u0000new";
const ITEM_IN_SUMMARY = 60;

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

async function requireTask(ctx: Ctx, id: unknown): Promise<StoredTask> {
  if (typeof id !== "string" || !id.trim()) throw notFound("This task");
  const task = await ctx.repo.tasks.get(id);
  if (!task) throw notFound("This task");
  return task;
}

function requireLiveProject(project: Project): void {
  if (project.archived) throw new AppError("VALIDATION", `${project.code} is archived. Restore it first.`);
}

/**
 * The project's tasks (archived included), plus the named ones read by id when the query did not return them (a row
 * written moments ago may not be in a query yet).
 */
async function projectTasks(ctx: Ctx, projectId: string, known: readonly StoredTask[], ids: readonly (string | null | undefined)[]): Promise<StoredTask[]> {
  const listed = await ctx.repo.tasks.listByProject(projectId, { includeArchived: true });
  const byId = new Map(listed.map((t) => [t.id, t]));
  for (const t of known) byId.set(t.id, t);
  for (const id of ids) {
    if (!id || byId.has(id)) continue;
    const t = await ctx.repo.tasks.get(id);
    if (t && t.projectId === projectId) byId.set(t.id, t);
  }
  return [...byId.values()];
}

function outline(projectId: string, tasks: readonly Task[]): ProjectTasks {
  return buildTaskForest(tasks).get(projectId) ?? { projectId, roots: [], byId: new Map() };
}

function height(n: TaskNode): number {
  return n.children.length ? 1 + Math.max(...n.children.map(height)) : 0;
}

const live = (tasks: readonly StoredTask[]) => tasks.filter((t) => !t.archived);

function quoted(item: string): string {
  return `"${truncate(item.replace(/\s+/g, " "), ITEM_IN_SUMMARY)}"`;
}

function levelsError(): AppError {
  return new AppError("VALIDATION", `Tasks can be nested at most ${MAX_TASK_DEPTH + 1} levels deep.`);
}

/** WBS copies that differ from the outline of `tasks` (one project's tasks as they are after an action). */
export function wbsFixesFor(projectId: string, tasks: readonly StoredTask[]): WbsFix[] {
  const active = live(tasks);
  const pt = outline(projectId, active);
  const out: WbsFix[] = [];
  for (const t of active) {
    const n = pt.byId.get(t.id);
    if (n && (t.wbs ?? "") !== n.wbs) out.push({ id: t.id, wbs: n.wbs });
  }
  return out;
}

/** Rewrites WBS copies one after another (gentle on Notion's rate limit). Copies only: failures are ignored. */
export async function writeWbsFixes(repo: Repo, fixes: readonly WbsFix[]): Promise<number> {
  let done = 0;
  for (const f of fixes) {
    try {
      await repo.tasks.update(f.id, { wbs: f.wbs });
      done++;
    } catch {
      // The next outline change rewrites it.
    }
  }
  return done;
}

/** Rewrites every WBS copy of a project that is out of date (Settings → Maintenance). */
export async function refreshTaskWbs(ctx: Ctx, projectId: string): Promise<number> {
  const tasks = await ctx.repo.tasks.listByProject(projectId);
  return writeWbsFixes(ctx.repo, wbsFixesFor(projectId, tasks));
}

// ---------------------------------------------------------------------------
// Add
// ---------------------------------------------------------------------------

export interface CreateTaskInput {
  projectId: string;
  /** The summary task to add under; null or absent: the top level of the project. */
  parentId?: string | null;
  /** Put the task right after this sibling; null: first; absent: last. */
  afterId?: string | null;
  /** Field values; Item is required. Missing fields get the defaults (start today, Open, 0 %, added today). */
  fields: unknown;
}

/** Adds a task (History `task.created`). A retry with the same opId finds the task it created. */
export async function createTask(ctx: Ctx, input: CreateTaskInput): Promise<TaskActionResult> {
  const parsed = parseTaskPatch(input.fields ?? {});
  if (!parsed.ok) throw new AppError("VALIDATION", parsed.error);
  if (!parsed.value.item) throw new AppError("VALIDATION", "Item can't be empty.");
  const project = await requireProject(ctx.repo, input.projectId);
  requireLiveProject(project);

  const parentId = input.parentId ?? null;
  const afterId = input.afterId;
  let all = await projectTasks(ctx, project.id, [], [parentId, afterId]);
  let task = all.find((t) => t.createOp === ctx.opId);
  const renumbered: StoredTask[] = [];

  if (!task) {
    const pt = outline(project.id, live(all));
    const parent = parentId ? pt.byId.get(parentId) : null;
    if (parentId && !parent) throw notFound("The task to add under");
    if (parent && parent.depth + 1 > MAX_TASK_DEPTH) throw levelsError();
    const siblings = (parent ? parent.children : pt.roots).map((n) => n.task);
    const after = afterId === undefined ? (siblings.at(-1)?.id ?? null) : afterId;
    if (after && !siblings.some((s) => s.id === after)) throw notFound("The task to add after");

    const base = newTaskFields(ctx.day.today, parsed.value.item);
    const rules = applyTaskRules(base, parsed.value, ctx.day.today);
    if (!rules.ok) throw new AppError("VALIDATION", rules.error);
    const fields: TaskFields = { ...base, ...rules.value };

    let order = orderForPlacement(siblings, after);
    if (order === null) {
      // No room between the neighbours: renumber the siblings 1, 2, 3, … first (a retry then finds room).
      const orders = renumberedOrders(siblings, NEW_ID, after);
      order = orders.get(NEW_ID)!;
      const changed = siblings.filter((s) => orders.get(s.id) !== s.order);
      renumbered.push(...(await settleAll(changed.map((s) => () => ctx.repo.tasks.update(s.id, { order: orders.get(s.id)! })))));
      const byId = new Map(renumbered.map((t) => [t.id, t]));
      all = all.map((t) => byId.get(t.id) ?? t);
    }
    const draft: StoredTask = {
      id: NEW_ID,
      projectId: project.id,
      parentId: parent ? parent.task.id : null,
      order,
      ...fields,
      postponed: 0,
      lastModified: ctx.now,
      archived: false,
      createdAt: ctx.now,
    };
    const wbs = outline(project.id, [...live(all), draft]).byId.get(NEW_ID)?.wbs ?? "";
    const { id: _id, createdAt: _createdAt, ...input2 } = draft;
    task = await ctx.repo.tasks.create({ ...input2, createOp: ctx.opId, lastOp: ctx.opId, wbs });
    all = [...all, task];
  }

  const node = outline(project.id, live(all)).byId.get(task.id);
  const wbs = node?.wbs ?? "";
  await appendHistory(ctx, {
    type: EV.taskCreated,
    summary: summaryFor(project.code, `Added task ${wbs ? `${wbs} ` : ""}${quoted(task.item)}`),
    projectId: project.id,
    newDisplay: task.item,
    data: { taskId: task.id, wbs, item: task.item, parentId: task.parentId, fields: taskFieldsOf(task) },
  });
  return {
    upserts: [task, ...renumbered].map(toTaskDTO),
    removedIds: [],
    wbsFixes: wbsFixesFor(project.id, all),
  };
}

// ---------------------------------------------------------------------------
// Edit
// ---------------------------------------------------------------------------

export interface UpdateTaskInput {
  taskId: string;
  /** Only the fields to change (see parseTaskPatch); null or "" clears a date or a text. */
  patch: unknown;
}

const LONG_TEXT: ReadonlySet<keyof TaskFields> = new Set(["progress", "closingNote", "note"]);

function changeText(key: keyof TaskFields, before: TaskFields, after: TaskFields): string {
  const label = TASK_FIELD_LABELS[key];
  if (key === "item") return `renamed to ${quoted(after.item)}`;
  if (LONG_TEXT.has(key)) return after[key] ? `${label} updated` : `${label} cleared`;
  return `${label} ${displayTaskField(key, before[key])} → ${displayTaskField(key, after[key])}`;
}

/**
 * Changes fields of a task (History `task.updated` with every changed field, old → new). The rules between fields
 * apply (closing sets 100 % and the close date, 100 % closes, a target before the start moves the start, …), so the
 * result may change more fields than were sent: the screen takes the returned task as it is.
 */
export async function updateTask(ctx: Ctx, input: UpdateTaskInput): Promise<TaskActionResult> {
  const parsed = parseTaskPatch(input.patch);
  if (!parsed.ok) throw new AppError("VALIDATION", parsed.error);
  const task = await requireTask(ctx, input.taskId);
  if (task.lastOp === ctx.opId) return { upserts: [toTaskDTO(task)], removedIds: [], wbsFixes: [] };
  if (task.archived) throw new AppError("VALIDATION", "This task is deleted. Restore it first.");
  const before = taskFieldsOf(task);
  const rules = applyTaskRules(before, parsed.value, ctx.day.today);
  if (!rules.ok) throw new AppError("VALIDATION", rules.error);
  const diff = rules.value;
  const keys = TASK_FIELD_KEYS.filter((k) => k in diff);
  if (keys.length === 0) return { upserts: [toTaskDTO(task)], removedIds: [], wbsFixes: [] };
  const project = await requireProject(ctx.repo, task.projectId);
  const after: TaskFields = { ...before, ...diff };
  const changes = Object.fromEntries(keys.map((k) => [k, { old: before[k], new: after[k] }]));
  const single = keys.length === 1 ? keys[0] : null;
  // The WBS copy is right unless an outline change is still being copied: it only labels the History row, so an edit
  // does not pay for reading the whole project to work it out.
  const wbs = task.wbs ?? "";
  await appendHistory(ctx, {
    type: EV.taskUpdated,
    summary: summaryFor(project.code, `Task ${wbs ? `${wbs} ` : ""}${quoted(before.item)}: ${keys.map((k) => changeText(k, before, after)).join("; ")}`),
    projectId: project.id,
    oldDisplay: single ? displayTaskField(single, before[single]) : keys.map((k) => `${TASK_FIELD_LABELS[k]}: ${displayTaskField(k, before[k])}`).join(" · "),
    newDisplay: single ? displayTaskField(single, after[single]) : keys.map((k) => `${TASK_FIELD_LABELS[k]}: ${displayTaskField(k, after[k])}`).join(" · "),
    data: { taskId: task.id, wbs, item: after.item, changes },
  });
  const updated = await ctx.repo.tasks.update(task.id, { ...diff, lastModified: ctx.now, lastOp: ctx.opId });
  return { upserts: [toTaskDTO(updated)], removedIds: [], wbsFixes: [] };
}

// ---------------------------------------------------------------------------
// Postpone the due date, record progress (the task's log)
// ---------------------------------------------------------------------------

const unchanged = (t: StoredTask): TaskActionResult => ({ upserts: [toTaskDTO(t)], removedIds: [], wbsFixes: [] });

export interface PostponeTaskInput {
  taskId: string;
  /** The new due date, later than the current one. */
  target: string;
  /** Why (optional, one line). */
  reason?: string;
}

/** How many pages of 100 History rows are looked through for a task's postponements (newest first). */
const POSTPONED_PAGES = 5;

/** Postponements of the task in History, without the one this action may have written before it was interrupted. */
async function loggedPostponements(ctx: Ctx, taskId: string): Promise<number> {
  let n = 0;
  let cursor: string | null = null;
  for (let i = 0; i < POSTPONED_PAGES; i++) {
    const page: Awaited<ReturnType<Ctx["repo"]["history"]["listByTask"]>> = await ctx.repo.history.listByTask(taskId, { cursor, limit: 100 });
    n += page.items.filter((e) => e.type === EV.taskPostponed && e.opId !== ctx.opId).length;
    cursor = page.nextCursor;
    if (!cursor) break;
  }
  return n;
}

/**
 * Puts the due date off and counts it (History `task.postponed` with the old and new date and the reason). A due date
 * typed over with updateTask is a correction: it is in History too, but not counted.
 */
export async function postponeTask(ctx: Ctx, input: PostponeTaskInput): Promise<TaskActionResult> {
  const task = await requireTask(ctx, input.taskId);
  if (task.lastOp === ctx.opId) return unchanged(task);
  if (task.archived) throw new AppError("VALIDATION", "This task is deleted. Restore it first.");
  // Retried after it was saved and something else changed the task since: it must not count twice.
  if (task.target && task.target >= input.target && (await alreadyLogged(ctx))) return unchanged(task);
  const parsed = parsePostpone(task, input);
  if (!parsed.ok) throw new AppError("VALIDATION", parsed.error);
  const { from, to, reason } = parsed.value;
  const rules = applyTaskRules(taskFieldsOf(task), { target: to }, ctx.day.today);
  if (!rules.ok) throw new AppError("VALIDATION", rules.error);
  const project = await requireProject(ctx.repo, task.projectId);
  // Notion can't add 1 in one step: two people postponing at the same moment both write the same number. Every
  // postponement has its own History row, so the next one puts the count right.
  const count = Math.max(task.postponed, await loggedPostponements(ctx, task.id)) + 1;
  const wbs = task.wbs ?? "";
  await appendHistory(ctx, {
    type: EV.taskPostponed,
    summary: summaryFor(
      project.code,
      `Task ${wbs ? `${wbs} ` : ""}${quoted(task.item)}: postponed (${count}×) from ${formatYmd(from)} to ${formatYmd(to)}${reason ? `. ${reason}` : ""}`,
    ),
    projectId: project.id,
    oldDisplay: formatYmd(from),
    newDisplay: formatYmd(to),
    data: { taskId: task.id, wbs, item: task.item, from, to, days: daysBetween(from, to), count, reason: reason || undefined },
  });
  return unchanged(await ctx.repo.tasks.update(task.id, { ...rules.value, postponed: count, lastModified: ctx.now, lastOp: ctx.opId }));
}

const PROGRESS_IN_SUMMARY = 120;

/**
 * Records a progress entry: it is added to the task's log (History `task.progress` with the whole text) and becomes
 * the task's latest progress. The same text recorded again is a new entry.
 */
export async function recordTaskProgress(ctx: Ctx, input: { taskId: string; text: string }): Promise<TaskActionResult> {
  const parsed = parseTaskPatch({ progress: input.text });
  if (!parsed.ok) throw new AppError("VALIDATION", parsed.error);
  const text = parsed.value.progress ?? "";
  if (!text) throw new AppError("VALIDATION", "Write what happened first.");
  const task = await requireTask(ctx, input.taskId);
  if (task.lastOp === ctx.opId) return unchanged(task);
  if (task.archived) throw new AppError("VALIDATION", "This task is deleted. Restore it first.");
  const project = await requireProject(ctx.repo, task.projectId);
  const wbs = task.wbs ?? "";
  await appendHistory(ctx, {
    type: EV.taskProgress,
    summary: summaryFor(project.code, `Task ${wbs ? `${wbs} ` : ""}${quoted(task.item)}: ${truncate(text.replace(/\s+/g, " "), PROGRESS_IN_SUMMARY)}`),
    projectId: project.id,
    data: { taskId: task.id, wbs, item: task.item, text },
  });
  return unchanged(await ctx.repo.tasks.update(task.id, { progress: text, lastModified: ctx.now, lastOp: ctx.opId }));
}

// ---------------------------------------------------------------------------
// Move in the outline (indent, outdent, up, down, drag)
// ---------------------------------------------------------------------------

export interface MoveTaskInput {
  taskId: string;
  /** The new summary task; null: the top level of the project. */
  parentId: string | null;
  /** Right after this sibling; null: first. */
  afterId: string | null;
}

/** Moves a task (with its subtasks) in its project's outline. History `task.moved` with the old and new WBS. */
export async function moveTask(ctx: Ctx, input: MoveTaskInput): Promise<TaskActionResult> {
  const task = await requireTask(ctx, input.taskId);
  if (task.archived) throw new AppError("VALIDATION", "This task is deleted. Restore it first.");
  const project = await requireProject(ctx.repo, task.projectId);
  requireLiveProject(project);
  const parentId = input.parentId ?? null;
  const afterId = input.afterId ?? null;
  const all = await projectTasks(ctx, project.id, [task], [parentId, afterId]);
  const pt = outline(project.id, live(all));
  const node = pt.byId.get(task.id);
  if (!node) throw notFound("This task");
  const parent = parentId ? pt.byId.get(parentId) : null;
  if (parentId && !parent) throw notFound("The task to move under");
  if (parent && isDescendant(node, parent)) throw new AppError("CYCLE", "A task can't be moved under itself or one of its subtasks.");
  if ((parent ? parent.depth + 1 : 0) + height(node) > MAX_TASK_DEPTH) throw levelsError();
  const siblings = (parent ? parent.children : pt.roots).map((n) => n.task).filter((t) => t.id !== task.id);
  if (afterId && !siblings.some((s) => s.id === afterId)) throw notFound("The task to move after");

  const nowSiblings = node.parent ? node.parent.children : pt.roots;
  const i = nowSiblings.indexOf(node);
  const nowAfter = i > 0 ? nowSiblings[i - 1].task.id : null;
  if ((node.parent?.task.id ?? null) === parentId && nowAfter === afterId) return NONE;

  let order = orderForPlacement(siblings, afterId);
  const orders = order === null ? renumberedOrders(siblings, task.id, afterId) : null;
  if (orders) order = orders.get(task.id)!;
  const moved = all.map((t) => {
    if (t.id === task.id) return { ...t, parentId, order: order! };
    const o = orders?.get(t.id);
    return o === undefined ? t : { ...t, order: o };
  });
  const newWbs = outline(project.id, live(moved)).byId.get(task.id)?.wbs ?? "";
  await appendHistory(ctx, {
    type: EV.taskMoved,
    summary: summaryFor(project.code, `Moved task ${node.wbs} ${quoted(task.item)} to ${newWbs}`),
    projectId: project.id,
    oldDisplay: node.wbs,
    newDisplay: newWbs,
    data: { taskId: task.id, item: task.item, oldWbs: node.wbs, newWbs, oldParentId: node.parent?.task.id ?? null, parentId, afterId },
  });
  const changed = orders ? siblings.filter((s) => orders.get(s.id) !== s.order) : [];
  const renumbered = await settleAll(changed.map((s) => () => ctx.repo.tasks.update(s.id, { order: orders!.get(s.id)! })));
  const updated = await ctx.repo.tasks.update(task.id, { parentId, order: order!, lastOp: ctx.opId });
  const byId = new Map([updated, ...renumbered].map((t) => [t.id, t]));
  return {
    upserts: [updated, ...renumbered].map(toTaskDTO),
    removedIds: [],
    wbsFixes: wbsFixesFor(project.id, all.map((t) => byId.get(t.id) ?? t)),
  };
}

// ---------------------------------------------------------------------------
// Move to another project (the Tasks screen's Bucket)
// ---------------------------------------------------------------------------

export interface MoveTaskToProjectInput {
  taskId: string;
  /** The project (bucket) the task goes to. */
  projectId: string;
}

/**
 * Moves a task with its subtasks to another project, as the last top-level task there. The subtasks keep their outline
 * under it. History `task.moved` in the new project, naming both projects. Safe to retry: a task already in the new
 * project by this opId is answered as it is.
 */
export async function moveTaskToProject(ctx: Ctx, input: MoveTaskToProjectInput): Promise<TaskActionResult> {
  const task = await requireTask(ctx, input.taskId);
  if (task.archived) throw new AppError("VALIDATION", "This task is deleted. Restore it first.");
  const target = await requireProject(ctx.repo, input.projectId);
  if (task.projectId === target.id) {
    if (task.lastOp !== ctx.opId) return NONE;
    const there = live(await projectTasks(ctx, target.id, [task], []));
    return { upserts: there.filter((t) => t.lastOp === ctx.opId).map(toTaskDTO), removedIds: [], wbsFixes: wbsFixesFor(target.id, there) };
  }
  requireLiveProject(target);
  const source = await requireProject(ctx.repo, task.projectId);
  requireLiveProject(source);

  const fromAll = await projectTasks(ctx, source.id, [task], []);
  const node = outline(source.id, live(fromAll)).byId.get(task.id);
  if (!node) throw notFound("This task");
  const branch = subtree(node).map((n) => n.task as StoredTask);
  const ids = new Set(branch.map((t) => t.id));
  const toAll = await projectTasks(ctx, target.id, [], []);
  const roots = outline(target.id, live(toAll)).roots.map((n) => n.task);
  const order = orderForPlacement(roots, roots.at(-1)?.id ?? null) ?? (roots.at(-1)?.order ?? 0) + 1;
  const newWbs = String(roots.length + 1);
  const more = branch.length - 1;

  await appendHistory(ctx, {
    type: EV.taskMoved,
    summary: summaryFor(
      target.code,
      `Moved task ${quoted(task.item)}${more ? ` and ${more} ${more === 1 ? "subtask" : "subtasks"}` : ""} from ${source.code} (${node.wbs}) to ${target.code} (${newWbs})`,
    ),
    projectId: target.id,
    oldDisplay: `${source.code} ${node.wbs}`,
    newDisplay: `${target.code} ${newWbs}`,
    data: {
      taskId: task.id,
      taskIds: [...ids],
      item: task.item,
      oldProjectId: source.id,
      projectId: target.id,
      oldWbs: node.wbs,
      newWbs,
      oldParentId: node.parent?.task.id ?? null,
    },
  });
  // Subtasks first, the task itself last: a retry finds the task still in the old project and finishes the move.
  const subs = await settleAll(
    branch.filter((t) => t.id !== task.id).map((t) => () => ctx.repo.tasks.update(t.id, { projectId: target.id, lastOp: ctx.opId })),
  );
  const moved = await ctx.repo.tasks.update(task.id, { projectId: target.id, parentId: null, order, lastModified: ctx.now, lastOp: ctx.opId });
  const upserts = [moved, ...subs];
  return {
    upserts: upserts.map(toTaskDTO),
    removedIds: [],
    wbsFixes: [...wbsFixesFor(source.id, fromAll.filter((t) => !ids.has(t.id))), ...wbsFixesFor(target.id, [...new Map([...toAll, ...upserts].map((t) => [t.id, t])).values()])],
  };
}

// ---------------------------------------------------------------------------
// Delete (archive) and restore
// ---------------------------------------------------------------------------

/**
 * Deletes a task and its subtasks (archived together as one batch, the action's opId, so Undo restores exactly them).
 * History `task.archived` lists every task of the branch.
 */
export async function archiveTask(ctx: Ctx, input: { taskId: string }): Promise<TaskActionResult> {
  const task = await requireTask(ctx, input.taskId);
  const batchId = ctx.opId;
  if (task.archived && task.archiveBatch !== batchId) {
    return { upserts: [], removedIds: [task.id], batchId: task.archiveBatch, wbsFixes: [] };
  }
  const project = await requireProject(ctx.repo, task.projectId);
  const all = await projectTasks(ctx, project.id, [task], []);
  // A retry treats the rows this batch already archived as still there, so it finds the same branch.
  const rows = all.filter((t) => !t.archived || t.archiveBatch === batchId).map((t) => ({ ...t, archived: false }));
  const node = outline(project.id, rows).byId.get(task.id);
  if (!node) throw notFound("This task");
  const branch = subtree(node).map((n) => n.task);
  const ids = branch.map((t) => t.id);
  const more = branch.length - 1;
  await appendHistory(ctx, {
    type: EV.taskArchived,
    summary: summaryFor(
      project.code,
      `Deleted task ${node.wbs} ${quoted(task.item)}${more ? ` and ${more} ${more === 1 ? "subtask" : "subtasks"}` : ""}`,
    ),
    projectId: project.id,
    oldDisplay: task.item,
    data: { taskId: task.id, taskIds: ids, batchId, wbs: node.wbs, item: task.item, items: branch.map((t) => t.item) },
  });
  const stored = new Map(all.map((t) => [t.id, t]));
  await settleAll(
    branch
      .filter((t) => !stored.get(t.id)?.archived)
      .map((t) => () => ctx.repo.tasks.update(t.id, { archived: true, archivedAt: ctx.now, archiveBatch: batchId, lastOp: ctx.opId })),
  );
  const gone = new Set(ids);
  return {
    upserts: [],
    removedIds: ids,
    batchId,
    wbsFixes: wbsFixesFor(project.id, all.filter((t) => !gone.has(t.id))),
  };
}

export interface RestoreTasksInput {
  projectId: string;
  batchId: string;
  /** The batch's task ids when known (Undo): read by id, so a restore right after the delete finds them. */
  taskIds?: string[];
}

/** Restores the tasks a delete archived together (Undo, or the Archive screen). History `task.restored`. */
export async function restoreTaskBatch(ctx: Ctx, input: RestoreTasksInput): Promise<TaskActionResult> {
  const project = await requireProject(ctx.repo, input.projectId);
  requireLiveProject(project);
  const batchId = input.batchId;
  if (!batchId) return NONE;
  const all = await projectTasks(ctx, project.id, [], (input.taskIds ?? []).slice(0, 500));
  const batch = all.filter((t) => t.archived && t.archiveBatch === batchId);
  const done = all.filter((t) => !t.archived && t.lastOp === ctx.opId);
  if (batch.length === 0) return { upserts: done.map(toTaskDTO), removedIds: [], wbsFixes: [] };
  const inBatch = new Set(batch.map((t) => t.id));
  const root = batch.find((t) => !t.parentId || !inBatch.has(t.parentId)) ?? batch[0];
  const more = batch.length + done.length - 1;
  await appendHistory(ctx, {
    type: EV.taskRestored,
    summary: summaryFor(project.code, `Restored task ${quoted(root.item)}${more > 0 ? ` and ${more} ${more === 1 ? "subtask" : "subtasks"}` : ""}`),
    projectId: project.id,
    newDisplay: root.item,
    data: { taskId: root.id, taskIds: [...batch, ...done].map((t) => t.id), batchId, item: root.item },
  });
  const restored = await settleAll(
    batch.map((t) => () => ctx.repo.tasks.update(t.id, { archived: false, archivedAt: undefined, archiveBatch: undefined, lastOp: ctx.opId })),
  );
  const byId = new Map(restored.map((t) => [t.id, t]));
  return {
    upserts: [...restored, ...done].map(toTaskDTO),
    removedIds: [],
    wbsFixes: wbsFixesFor(project.id, all.map((t) => byId.get(t.id) ?? t)),
  };
}
