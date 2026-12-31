"use client";

/**
 * Every write the Gantt can make. One opId per user action, the writes of each project in that project's queue (one
 * in flight, in order), optimistic changes laid over the server data and dropped again when a write fails. Failed
 * writes are retried with the SAME opId (automatically for BUSY / network, by the Retry button otherwise).
 *
 * A task added here has a temporary id (`tmp:<opId>`) until the server answers. Writes that name it (a subtask under
 * it, an edit, a move) wait in the same project queue, so by the time they run the task is saved and the temporary id
 * is swapped for the real one (resolveId).
 */
import { toast } from "sonner";
import {
  applyTaskRules,
  buildTaskForest,
  compareSiblings,
  newTaskFields,
  orderForPlacement,
  parsePostpone,
  parseTaskPatch,
  renumberedOrders,
  subtree,
  taskFieldsOf,
  type Placement,
  type TaskPatch,
} from "@/domain/gantt";
import type { TaskLogEntry } from "@/domain/taskLog";
import type { Task, Ymd } from "@/domain/types";
import type { ActionResult } from "@/lib/action-result";
import { newOpId } from "@/lib/write-queue";
import type { GanttData } from "@/server/queries";
import type { TaskChanges } from "@/server/services";
import {
  archiveTaskAction,
  createTaskAction,
  loadGanttAction,
  moveTaskAction,
  moveTaskToProjectAction,
  postponeTaskAction,
  recordProgressAction,
  restoreTasksAction,
  updateTaskAction,
} from "@/app/(app)/gantt/actions";
import { queued, read, reportFailure, type Failure } from "@/components/project/write";
import { applyChanges, type Apply, type GanttStore, type TaskMap } from "./store";

export const UNDO_MS = 8000;
const TMP = "tmp:";

export function isTempId(id: string | null | undefined): boolean {
  return typeof id === "string" && id.startsWith(TMP);
}

/** Temporary ids of tasks added in this tab → their saved ids (a saved id never changes, so this is module-wide). */
const savedIds = new Map<string, string>();

/** The saved id of a task added in this tab, or the id itself. */
export function resolveId(id: string): string {
  return savedIds.get(id) ?? id;
}

const nowIso = () => new Date().toISOString();

/** Long items shortened for toasts. */
function short(text: string, max = 48): string {
  const chars = Array.from(text);
  return chars.length > max ? `${chars.slice(0, max - 1).join("")}…` : text;
}

/** A write that names a task added in this tab whose save failed. Its own toast was shown already. */
const UNSAVED = "UNSAVED";
function unsaved(): Promise<ActionResult<TaskChanges>> {
  return Promise.resolve({ ok: false, error: "The task wasn't saved, so this change can't be saved either.", code: UNSAVED });
}

interface RunSpec {
  projectId: string;
  optimistic?: Apply;
  call: (opId: string) => Promise<ActionResult<TaskChanges>>;
  /** What it adds to the task's log: listed at once, and until the log read from History has it. */
  entry?: (opId: string) => TaskLogEntry;
  taskId?: string;
  /** Default: lay the server's answer over the optimistic change. */
  onOk?: (data: TaskChanges, opId: string) => void;
  /** Not saved, and the change is off the screen (a Retry may still save it). Not for an expired session: that keeps it. */
  onFailed?: () => void;
}

export interface NewTask {
  projectId: string;
  /** Under this task (null = top level of the project). */
  parentId: string | null;
  /** Right after this sibling; null = first; undefined = last. */
  afterId?: string | null;
  /** Field values typed so far (item at least). */
  fields: Record<string, unknown>;
}

export interface GanttApiDeps {
  store: GanttStore;
  /** Today in the app's time zone (rules such as "closing fills Close date with today"). */
  today: () => Ymd;
  /** Who acts, as History will name them (log entries shown before they are saved). */
  actor?: string;
}

export type GanttApi = ReturnType<typeof createGanttApi>;

export function createGanttApi({ store, today, actor = "" }: GanttApiDeps) {
  const state = () => store.getState();
  const task = (id: string): Task | undefined => state().tasks[resolveId(id)];

  // In-flight writes (for "Saving…" and the leave-page warning).
  let inFlight = 0;
  const listeners = new Set<() => void>();
  const changed = (delta: number) => {
    inFlight += delta;
    for (const fn of listeners) fn();
  };

  // Log entries made in this tab, by task id (as given: a temporary id until the task is saved). Immutable snapshots.
  let recent: Readonly<Record<string, readonly TaskLogEntry[]>> = {};
  const logListeners = new Set<() => void>();
  const setRecent = (taskId: string, change: (list: readonly TaskLogEntry[]) => readonly TaskLogEntry[]) => {
    const key = resolveId(taskId);
    recent = { ...recent, [key]: change(recent[key] ?? []) };
    for (const fn of logListeners) fn();
  };
  const putEntry = (taskId: string, e: TaskLogEntry) => setRecent(taskId, (list) => [e, ...list.filter((x) => x.id !== e.id)]);

  function siblingsIn(m: TaskMap, projectId: string, parentId: string | null, exceptId?: string): Task[] {
    return Object.values(m)
      .filter((t) => t.projectId === projectId && !t.archived && (t.parentId ?? null) === parentId && t.id !== exceptId)
      .sort(compareSiblings);
  }

  async function reload(): Promise<GanttData | null> {
    const r = await read(() => loadGanttAction());
    if (r.ok) {
      state().setServer(r.data.tasks, r.data.readAt);
      return r.data;
    }
    reportFailure(r);
    return null;
  }

  async function run(spec: RunSpec, opId: string = newOpId()): Promise<ActionResult<TaskChanges>> {
    if (spec.optimistic) state().push(opId, spec.optimistic);
    const entry = spec.taskId && spec.entry ? { taskId: spec.taskId, value: spec.entry(opId) } : null;
    if (entry) putEntry(entry.taskId, { ...entry.value, pending: true });
    changed(1);
    let r: ActionResult<TaskChanges>;
    try {
      r = await queued(spec.projectId, () => spec.call(opId));
    } finally {
      changed(-1);
    }
    if (r.ok) {
      if (entry) putEntry(entry.taskId, entry.value);
      if (spec.onOk) spec.onOk(r.data, opId);
      else state().settle(opId, applyChanges(r.data.upserts, r.data.removedIds));
      return r;
    }
    if (r.code === "SESSION") {
      // Keep the change on screen; Retry re-sends it with the same opId after signing in.
      reportFailure(r, () => void run(spec, opId), opId);
      return r;
    }
    state().drop(opId);
    if (entry) setRecent(entry.taskId, (list) => list.filter((x) => x.id !== opId));
    spec.onFailed?.();
    if (r.code === UNSAVED) return r;
    reportFailure(r, () => void run(spec, opId));
    // Someone else deleted or moved it: catch up so the screen shows what is really there.
    if (r.code === "NOT_FOUND" || r.code === "VALIDATION" || r.code === "CYCLE") void reload();
    return r;
  }

  /**
   * Adds a task (shown at once). Returns its temporary id, or null when the input was refused (a toast says why).
   */
  function createTask(input: NewTask): string | null {
    const parsed = parseTaskPatch(input.fields);
    if (!parsed.ok) {
      toast.error(parsed.error);
      return null;
    }
    const base = newTaskFields(today());
    const ruled = applyTaskRules(base, parsed.value, today());
    if (!ruled.ok) {
      toast.error(ruled.error);
      return null;
    }
    if (!(ruled.value.item ?? "").trim()) {
      toast.error("Item can't be empty.");
      return null;
    }
    const opId = newOpId();
    const tmpId = `${TMP}${opId}`;
    const parentAt = input.parentId ? resolveId(input.parentId) : null;
    const sibs = siblingsIn(state().tasks, input.projectId, parentAt);
    const afterAt = input.afterId === undefined ? (sibs[sibs.length - 1]?.id ?? null) : input.afterId ? resolveId(input.afterId) : null;
    const order = orderForPlacement(sibs, afterAt);
    const renumber = order === null ? renumberedOrders(sibs, tmpId, afterAt) : null;
    const now = nowIso();
    const temp: Task = {
      id: tmpId,
      projectId: input.projectId,
      parentId: parentAt,
      order: order ?? renumber?.get(tmpId) ?? 1,
      ...base,
      ...ruled.value,
      postponed: 0,
      lastModified: now,
      archived: false,
      createdAt: now,
    };

    const optimistic: Apply = (m) => {
      const out: Record<string, Task> = { ...m };
      if (renumber) {
        for (const [id, o] of renumber) {
          const key = resolveId(id);
          if (out[key] && key !== tmpId) out[key] = { ...out[key], order: o };
        }
      }
      // The parent may have been saved meanwhile: follow it to its real id.
      out[tmpId] = { ...temp, parentId: input.parentId ? resolveId(input.parentId) : null };
      return out;
    };

    void run({
      projectId: input.projectId,
      optimistic,
      call: (op) => {
        const parentId = input.parentId ? resolveId(input.parentId) : null;
        const afterId = input.afterId === undefined ? undefined : input.afterId ? resolveId(input.afterId) : null;
        if (isTempId(parentId) || isTempId(afterId)) return unsaved();
        return createTaskAction(op, {
          projectId: input.projectId,
          parentId,
          ...(afterId === undefined ? {} : { afterId }),
          fields: input.fields,
        });
      },
      onOk: (data, op) => {
        // The new task comes first in the answer; siblings renumbered to make room follow it.
        const created = data.upserts[0];
        if (created) savedIds.set(tmpId, created.id);
        state().settle(op, applyChanges(data.upserts, data.removedIds, [tmpId]));
      },
    }, opId);
    return tmpId;
  }

  /**
   * Changes fields of a task. The rules between fields (closing sets 100 % and the close date, a target before the
   * start moves the start…) are applied on screen at once and again by the server. False when refused.
   */
  function updateTask(taskId: string, raw: Record<string, unknown>): boolean {
    const t = task(taskId);
    if (!t) return false;
    const parsed = parseTaskPatch(raw);
    if (!parsed.ok) {
      toast.error(parsed.error);
      return false;
    }
    const ruled = applyTaskRules(taskFieldsOf(t), parsed.value, today());
    if (!ruled.ok) {
      toast.error(ruled.error);
      return false;
    }
    const diff: TaskPatch = ruled.value;
    if (Object.keys(diff).length === 0) return true;
    const patch: Partial<Task> = { ...diff, lastModified: nowIso() };
    void run({
      projectId: t.projectId,
      optimistic: (m) => {
        const key = resolveId(taskId);
        const cur = m[key];
        return cur ? { ...m, [key]: { ...cur, ...patch, id: cur.id } } : m;
      },
      call: (op) => {
        const id = resolveId(taskId);
        if (isTempId(id)) return unsaved();
        // The typed values, not the ruled ones: the server applies the rules to what it has.
        return updateTaskAction(op, { taskId: id, patch: parsed.value as Record<string, unknown> });
      },
    });
    return true;
  }

  /** Puts the due date off to a later date and counts it. False when refused (a toast says why). */
  function postponeTask(taskId: string, target: Ymd, reason = ""): boolean {
    const t = task(taskId);
    if (!t) return false;
    const parsed = parsePostpone(t, { target, reason });
    if (!parsed.ok) {
      toast.error(parsed.error);
      return false;
    }
    const { from, to } = parsed.value;
    const at = nowIso();
    void run({
      projectId: t.projectId,
      taskId,
      entry: (id) => ({ id, at, actor, kind: "postponed", from, to, ...(parsed.value.reason ? { reason: parsed.value.reason } : {}) }),
      optimistic: (m) => {
        const key = resolveId(taskId);
        const cur = m[key];
        return cur ? { ...m, [key]: { ...cur, target: to, postponed: t.postponed + 1, lastModified: at } } : m;
      },
      call: (op) => {
        const id = resolveId(taskId);
        if (isTempId(id)) return unsaved();
        return postponeTaskAction(op, { taskId: id, target: to, reason: parsed.value.reason });
      },
    });
    return true;
  }

  /** Adds a progress entry to the task's log; it becomes the latest progress. False when refused. */
  function recordProgress(taskId: string, raw: string, on: { onSaved?: () => void; onFailed?: () => void } = {}): boolean {
    const t = task(taskId);
    if (!t) return false;
    const parsed = parseTaskPatch({ progress: raw });
    if (!parsed.ok) {
      toast.error(parsed.error);
      return false;
    }
    const text = parsed.value.progress ?? "";
    if (!text) return false;
    const at = nowIso();
    void run({
      projectId: t.projectId,
      taskId,
      entry: (id) => ({ id, at, actor, kind: "progress", text }),
      optimistic: (m) => {
        const key = resolveId(taskId);
        const cur = m[key];
        return cur ? { ...m, [key]: { ...cur, progress: text, lastModified: at } } : m;
      },
      call: (op) => {
        const id = resolveId(taskId);
        if (isTempId(id)) return unsaved();
        return recordProgressAction(op, { taskId: id, text });
      },
      onOk: (data, op) => {
        state().settle(op, applyChanges(data.upserts, data.removedIds));
        on.onSaved?.();
      },
      onFailed: on.onFailed,
    });
    return true;
  }

  /** Moves a task (and its subtasks) in the outline. */
  function moveTask(taskId: string, to: Placement): void {
    const t = task(taskId);
    if (!t) return;
    const id = t.id;
    const parentAt = to.parentId ? resolveId(to.parentId) : null;
    const afterAt = to.afterId ? resolveId(to.afterId) : null;
    const sibs = siblingsIn(state().tasks, t.projectId, parentAt, id);
    const order = orderForPlacement(sibs, afterAt);
    const renumber = order === null ? renumberedOrders(sibs, id, afterAt) : null;
    void run({
      projectId: t.projectId,
      optimistic: (m) => {
        const key = resolveId(taskId);
        if (!m[key]) return m;
        const out: Record<string, Task> = { ...m };
        if (renumber) {
          for (const [sid, o] of renumber) {
            const k = resolveId(sid);
            if (out[k]) out[k] = { ...out[k], order: o };
          }
        }
        out[key] = {
          ...out[key],
          parentId: to.parentId ? resolveId(to.parentId) : null,
          ...(order !== null ? { order } : {}),
        };
        return out;
      },
      call: (op) => {
        const tid = resolveId(taskId);
        const parentId = to.parentId ? resolveId(to.parentId) : null;
        const afterId = to.afterId ? resolveId(to.afterId) : null;
        if (isTempId(tid) || isTempId(parentId) || isTempId(afterId)) return unsaved();
        return moveTaskAction(op, { taskId: tid, parentId, afterId });
      },
    });
  }

  /** Moves a task (and its subtasks) to another project, as its last top-level task (the Tasks screen's Bucket). */
  function moveTaskToProject(taskId: string, projectId: string): void {
    const t = task(taskId);
    if (!t || t.projectId === projectId) return;
    const m0 = state().tasks;
    const node = buildTaskForest(Object.values(m0).filter((x) => x.projectId === t.projectId)).get(t.projectId)?.byId.get(t.id);
    const ids = new Set((node ? subtree(node).map((n) => n.task.id) : [t.id]));
    const roots = siblingsIn(m0, projectId, null);
    const order = (roots.at(-1)?.order ?? 0) + 1;
    void run({
      projectId: t.projectId,
      optimistic: (m) => {
        const out: Record<string, Task> = { ...m };
        for (const id of ids) {
          const k = resolveId(id);
          if (!out[k]) continue;
          out[k] = id === t.id ? { ...out[k], projectId, parentId: null, order, lastModified: nowIso() } : { ...out[k], projectId };
        }
        return out;
      },
      call: (op) => {
        const tid = resolveId(taskId);
        if (isTempId(tid)) return unsaved();
        return moveTaskToProjectAction(op, { taskId: tid, projectId });
      },
    });
  }

  /** Deletes a task and its subtasks (archived in Notion; Undo for a few seconds, Archive screen after that). */
  function archiveTask(taskId: string, label: { wbs: string }): void {
    const t = task(taskId);
    if (!t) return;
    const m = state().tasks;
    const pt = buildTaskForest(Object.values(m).filter((x) => x.projectId === t.projectId)).get(t.projectId);
    const node = pt?.byId.get(t.id);
    const removed = node ? subtree(node).map((n) => n.task) : [t];
    const ids = removed.map((x) => x.id);
    const subtasks = removed.length - 1;
    const what = `${label.wbs ? `${label.wbs} ` : ""}“${short(t.item)}”${subtasks ? ` and ${subtasks} ${subtasks === 1 ? "subtask" : "subtasks"}` : ""}`;

    void run({
      projectId: t.projectId,
      optimistic: (mm) => {
        const out: Record<string, Task> = { ...mm };
        for (const x of ids) delete out[resolveId(x)];
        return out;
      },
      call: (op) => {
        const tid = resolveId(taskId);
        // Never saved (its own save failed): nothing to delete.
        if (isTempId(tid)) return Promise.resolve({ ok: true as const, data: { upserts: [], removedIds: [] } });
        return archiveTaskAction(op, { taskId: tid });
      },
      onOk: (data, op) => {
        state().settle(op, applyChanges(data.upserts, [...data.removedIds, ...ids.map(resolveId)]));
        const batchId = data.batchId;
        if (!batchId) return;
        const restoreIds = data.removedIds.length ? data.removedIds : ids.map(resolveId).filter((x) => !isTempId(x));
        toast(`Deleted ${what}`, {
          duration: UNDO_MS,
          action: { label: "Undo", onClick: () => restore(t.projectId, batchId, restoreIds, removed) },
        });
      },
    });
  }

  /** Brings back tasks deleted together (Undo). `snapshot` shows them again at once. */
  function restore(projectId: string, batchId: string, taskIds: string[], snapshot: readonly Task[] = []): void {
    void run({
      projectId,
      optimistic: (m) => {
        const out: Record<string, Task> = { ...m };
        for (const s of snapshot) {
          const key = resolveId(s.id);
          if (!isTempId(key)) out[key] = { ...s, id: key, parentId: s.parentId ? resolveId(s.parentId) : null };
        }
        return out;
      },
      call: (op) => restoreTasksAction(op, { projectId, batchId, taskIds }),
      onOk: (data, op) => {
        state().settle(op, applyChanges(data.upserts, data.removedIds));
        const n = data.upserts.length;
        toast.success(n === 1 ? "Task restored" : `${n} tasks restored`);
      },
    });
  }

  return {
    reload,
    createTask,
    updateTask,
    postponeTask,
    recordProgress,
    moveTask,
    moveTaskToProject,
    archiveTask,
    restore,
    /** Log entries made in this tab, by task id (see buildTaskLog). */
    recentLog: () => recent,
    subscribeLog: (fn: () => void) => {
      logListeners.add(fn);
      return () => {
        logListeners.delete(fn);
      };
    },
    /** Writes not answered yet. */
    pending: () => inFlight,
    subscribePending: (fn: () => void) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };
}

export type { Failure };
