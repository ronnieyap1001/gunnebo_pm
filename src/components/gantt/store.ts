"use client";

/**
 * The Gantt's client store. `server` holds the tasks as the server last sent them (the page data); `ops` are changes
 * laid over it: optimistic ones still in flight, and confirmed ones (now applying the server's answer) kept for a
 * while so a reload that started before a write finished can't make the screen jump back. Rolling back a failed write
 * is dropping its op. `tasks` = ops applied in order over `server`.
 *
 * Tasks added in this tab have a temporary id (`tmp:<opId>`) until the server answers; appliers look ids up through
 * `resolve`, so changes made to a new task before it was saved land on the saved task.
 */
import { createStore, type StoreApi } from "zustand/vanilla";
import type { Task } from "@/domain/types";

export type TaskMap = Readonly<Record<string, Task>>;
export type Apply = (tasks: TaskMap) => TaskMap;

export interface Op {
  id: string;
  /** When the op was confirmed (ms); undefined while in flight. */
  doneAt?: number;
  apply: Apply;
}

/** How long a confirmed op is still laid over fresh server data. */
const KEEP_MS = 20_000;

export interface GanttStoreState {
  server: TaskMap;
  readAt: string;
  ops: Op[];
  tasks: TaskMap;
  /** Fresh data from the server (a reload). Older reads than the current one are ignored. */
  setServer: (tasks: readonly Task[], readAt: string) => void;
  /** Adds (or replaces) an in-flight op. */
  push: (id: string, apply: Apply) => void;
  /** Marks an op confirmed, optionally replacing what it applies with the server's answer. */
  settle: (id: string, apply?: Apply) => void;
  /** Rolls an op back. */
  drop: (id: string) => void;
}

export type GanttStore = StoreApi<GanttStoreState>;

export function toTaskMap(tasks: readonly Task[]): TaskMap {
  const out: Record<string, Task> = {};
  for (const t of tasks) out[t.id] = t;
  return out;
}

function compute(server: TaskMap, ops: readonly Op[]): TaskMap {
  let r = server;
  for (const op of ops) {
    try {
      r = op.apply(r);
    } catch {
      // A stale op must never break the screen.
    }
  }
  return r;
}

const expired = (o: Op, now: number) => o.doneAt !== undefined && now - o.doneAt >= KEEP_MS;

/** Folds confirmed ops older than KEEP_MS into the server data (in order) and keeps the rest laid on top. */
function fold(server: TaskMap, ops: readonly Op[], now: number): { server: TaskMap; ops: Op[] } {
  let next = server;
  const kept: Op[] = [];
  for (const o of ops) {
    if (!expired(o, now)) {
      kept.push(o);
      continue;
    }
    try {
      next = o.apply(next);
    } catch {
      // A stale op must never break the screen.
    }
  }
  return { server: next, ops: kept };
}

export function createGanttStore(tasks: readonly Task[], readAt: string): GanttStore {
  const initial = toTaskMap(tasks);
  return createStore<GanttStoreState>()((set, get) => ({
    server: initial,
    readAt,
    ops: [],
    tasks: initial,
    setServer: (list, at) => {
      if (at < get().readAt) return;
      const server = toTaskMap(list);
      const now = Date.now();
      const ops = get().ops.filter((o) => !expired(o, now));
      set({ server, readAt: at, ops, tasks: compute(server, ops) });
    },
    push: (id, apply) => {
      const folded = fold(get().server, get().ops, Date.now());
      const ops = [...folded.ops.filter((o) => o.id !== id), { id, apply }];
      set({ server: folded.server, ops, tasks: compute(folded.server, ops) });
    },
    settle: (id, apply) => {
      const ops = get().ops.map((o) => (o.id === id ? { id, apply: apply ?? o.apply, doneAt: Date.now() } : o));
      if (!ops.some((o) => o.id === id) && apply) ops.push({ id, apply, doneAt: Date.now() });
      set({ ops, tasks: compute(get().server, ops) });
    },
    drop: (id) => {
      const ops = get().ops.filter((o) => o.id !== id);
      set({ ops, tasks: compute(get().server, ops) });
    },
  }));
}

// ---------------------------------------------------------------------------
// Appliers (idempotent: applying one twice, or over data that already has it, changes nothing)
// ---------------------------------------------------------------------------

/** The server's answer: these tasks as they are now, and these ids gone (temporary ids are dropped too). */
export function applyChanges(upserts: readonly Task[], removedIds: readonly string[], dropIds: readonly string[] = []): Apply {
  return (m) => {
    const out: Record<string, Task> = { ...m };
    for (const id of dropIds) delete out[id];
    for (const id of removedIds) delete out[id];
    for (const t of upserts) out[t.id] = t;
    return out;
  };
}
