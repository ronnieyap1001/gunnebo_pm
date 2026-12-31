"use client";

/**
 * Progress typed on a task's card but not recorded yet. Kept for this browser tab, so closing the card or reloading
 * the page does not lose it. An entry whose save failed comes back here, so it can be recorded again.
 */
import { useSyncExternalStore } from "react";
import { resolveId, type GanttApi } from "@/components/gantt/api";

const storageKey = (taskId: string) => `gpm.tasks.progress.v1:${taskId}`;
/** By the id the task had when it was typed: a task added in this tab gets its saved id later (see resolveId). */
const drafts = new Map<string, string>();
const listeners = new Set<() => void>();

function stored(taskId: string): string {
  try {
    return window.sessionStorage.getItem(storageKey(taskId)) ?? "";
  } catch {
    return ""; // Private mode: this page's memory only.
  }
}

function store(taskId: string, text: string): void {
  try {
    if (text) window.sessionStorage.setItem(storageKey(taskId), text);
    else window.sessionStorage.removeItem(storageKey(taskId));
  } catch {
    /* private mode */
  }
}

export function getDraft(taskId: string): string {
  const id = resolveId(taskId);
  for (const [key, text] of drafts) if (resolveId(key) === id) return text;
  return stored(id);
}

export function setDraft(taskId: string, text: string): void {
  const id = resolveId(taskId);
  for (const key of [...drafts.keys()]) {
    if (resolveId(key) !== id) continue;
    drafts.delete(key);
    store(key, "");
  }
  const kept = text.trim() ? text : "";
  // Spaces alone are shown while typing, but not kept.
  if (text) drafts.set(id, text);
  store(id, kept);
  for (const fn of listeners) fn();
}

export function useDraft(taskId: string): string {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    () => getDraft(taskId),
    () => "",
  );
}

/** Records what is typed and empties the box. If the save fails the text is put back, before anything typed since. */
export function recordDraft(api: Pick<GanttApi, "recordProgress">, taskId: string): boolean {
  const text = getDraft(taskId).trim();
  if (!text) return false;
  const holds = (draft: string) => draft === text || draft.startsWith(`${text}\n\n`);
  let back = false;
  const accepted = api.recordProgress(taskId, text, {
    onFailed: () => {
      back = true;
      const since = getDraft(taskId);
      if (!holds(since)) setDraft(taskId, since.trim() ? `${text}\n\n${since}` : text);
    },
    // Saved after all, with Retry in the message: take it out of the box again.
    onSaved: () => {
      const draft = getDraft(taskId);
      if (back && holds(draft)) setDraft(taskId, draft.slice(text.length).trimStart());
      back = false;
    },
  });
  if (accepted) setDraft(taskId, "");
  return accepted;
}
