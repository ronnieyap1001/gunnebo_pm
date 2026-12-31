/**
 * A task's log on its card: every progress entry, and every change of its due date with the postponements counted.
 * It is read from the task's History rows (nothing is stored twice), so entries typed anywhere count: with Record
 * progress, in the Grid, on the Gantt, or when the task was added. Pure: no React, no Notion, no clock.
 */
import { isValidYmd } from "./dates";
import type { Iso, Ymd } from "./types";

interface EntryBase {
  /** The action that wrote it (stable from the moment the person clicks, before it is saved). */
  id: string;
  at: Iso;
  actor: string;
  /** Not saved yet. */
  pending?: boolean;
}

export interface ProgressEntry extends EntryBase {
  kind: "progress";
  text: string;
}

export interface DueEntry extends EntryBase {
  /** "postponed": with the Postpone button (counted). "dueChanged": the due date was typed over. */
  kind: "postponed" | "dueChanged";
  from: Ymd | null;
  to: Ymd | null;
  reason?: string;
}

export type TaskLogEntry = ProgressEntry | DueEntry;

export interface TaskLog {
  /** Newest first. */
  progress: ProgressEntry[];
  /** Newest first. */
  due: DueEntry[];
}

/** The parts of a History row the log is read from. */
export interface LogSource {
  id: string;
  opId?: string;
  type: string;
  actor: string;
  occurredAt: Iso;
  data?: Record<string, unknown>;
}

const obj = (v: unknown): Record<string, unknown> => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");
const day = (v: unknown): Ymd | null => (typeof v === "string" && isValidYmd(v) ? v : null);

/** What one History row adds to the log (nothing for most rows). */
export function logEntriesOf(e: LogSource): TaskLogEntry[] {
  const base = { id: e.opId || e.id, at: e.occurredAt, actor: e.actor };
  const data = obj(e.data);
  const out: TaskLogEntry[] = [];
  const progress = (v: unknown) => {
    const t = text(v);
    if (t) out.push({ ...base, kind: "progress", text: t });
  };
  switch (e.type) {
    case "task.progress":
      progress(data.text);
      break;
    case "task.created":
      progress(obj(data.fields).progress);
      break;
    case "task.postponed": {
      const reason = text(data.reason);
      out.push({ ...base, kind: "postponed", from: day(data.from), to: day(data.to), ...(reason ? { reason } : {}) });
      break;
    }
    case "task.updated": {
      const changes = obj(data.changes);
      if ("progress" in changes) progress(obj(changes.progress).new);
      if ("target" in changes) {
        const c = obj(changes.target);
        out.push({ ...base, kind: "dueChanged", from: day(c.old), to: day(c.new) });
      }
      break;
    }
  }
  return out;
}

/**
 * The log from a task's History rows (newest first, as they are listed) and the entries this browser just made, which
 * a query may not show yet. An entry that is in both is listed once.
 */
export function buildTaskLog(saved: readonly TaskLogEntry[], recent: readonly TaskLogEntry[] = []): TaskLog {
  const known = new Set(saved.map((e) => `${e.id}:${e.kind}`));
  const all = [...recent.filter((e) => !known.has(`${e.id}:${e.kind}`)), ...saved];
  // Stable: rows written in the same millisecond keep the order they are listed in.
  all.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  return {
    progress: all.filter((e): e is ProgressEntry => e.kind === "progress"),
    due: all.filter((e): e is DueEntry => e.kind !== "progress"),
  };
}
