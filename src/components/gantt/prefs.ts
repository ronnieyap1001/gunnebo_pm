"use client";

/** The Gantt's (and the Tasks page's) view settings (zoom, columns, widths, filters, collapsed rows), kept in this browser. */
import { useEffect, useRef, useState } from "react";
import { GANTT_SCALES, isTaskStatus, type GanttScale } from "@/domain/gantt";
import { PROJECT_STATUSES, type ProjectStatus, type TaskStatus } from "@/domain/types";
import { COLUMNS, isColKey, type ColKey } from "./columns";

export const GANTT_PREFS_KEY = "gpm.gantt.v1";
export const TASKS_PREFS_KEY = "gpm.tasks.v1";

export interface GanttPrefs {
  scale: GanttScale;
  hidden: ColKey[];
  widths: Partial<Record<ColKey, number>>;
  gridWidth: number;
  /** Collapsed task ids and project row keys. */
  collapsed: string[];
  /** Task statuses shown ([] = all). */
  statuses: TaskStatus[];
  /** Action by names shown, lower case ([] = everyone). */
  people: string[];
  /** Projects shown ([] = all). */
  projects: string[];
  /** Project statuses shown. */
  projectStatuses: ProjectStatus[];
  overdueOnly: boolean;
  hideClosed: boolean;
  hideEmpty: boolean;
  /** Task types shown ([] = all; "" = no type). */
  taskTypes: string[];
}

export const DEFAULT_PREFS: GanttPrefs = {
  scale: "week",
  hidden: ["taskType", "progress", "closingNote", "closeDate", "dateAdded", "lastModified", "project"],
  widths: {},
  gridWidth: 640,
  collapsed: [],
  statuses: [],
  people: [],
  projects: [],
  projectStatuses: ["ACTIVE", "ON_HOLD"],
  overdueOnly: false,
  hideClosed: false,
  hideEmpty: false,
  taskTypes: [],
};

/** The Tasks page: Task type instead of Issue type (always Task there), the Note shown. */
export const DEFAULT_TASKS_PREFS: GanttPrefs = {
  ...DEFAULT_PREFS,
  hidden: ["issueType", "progress", "closingNote", "baselineRevision", "version", "closeDate", "dateAdded", "lastModified", "project"],
};

/** The columns there were before settings remembered which columns they had seen (Dec 2026). */
const LEGACY_COLUMNS: readonly ColKey[] = [
  "wbs",
  "issueType",
  "item",
  "progress",
  "start",
  "target",
  "actionBy",
  "percent",
  "status",
  "closingNote",
  "closeDate",
  "dateAdded",
  "lastModified",
  "project",
];

export const GRID_MIN = 220;

const strings = (v: unknown, max = 5000): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length <= 500).slice(0, max) : [];

/** Reads stored settings, keeping only what is still valid. */
export function parsePrefs(raw: string | null, defaults: GanttPrefs = DEFAULT_PREFS): GanttPrefs {
  if (!raw) return defaults;
  let v: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return defaults;
    v = parsed as Record<string, unknown>;
  } catch {
    return defaults;
  }
  const widths: Partial<Record<ColKey, number>> = {};
  if (v.widths && typeof v.widths === "object") {
    for (const [k, w] of Object.entries(v.widths as Record<string, unknown>)) {
      if (isColKey(k) && typeof w === "number" && Number.isFinite(w)) widths[k] = Math.min(1200, Math.max(30, Math.round(w)));
    }
  }
  const projectStatuses = strings(v.projectStatuses).filter((s): s is ProjectStatus => (PROJECT_STATUSES as readonly string[]).includes(s));
  return {
    scale: (GANTT_SCALES as readonly unknown[]).includes(v.scale) ? (v.scale as GanttScale) : defaults.scale,
    hidden: Array.isArray(v.hidden) ? hiddenOf(strings(v.hidden), v.seen, defaults.hidden) : defaults.hidden,
    widths,
    gridWidth: typeof v.gridWidth === "number" && Number.isFinite(v.gridWidth) ? Math.max(GRID_MIN, Math.round(v.gridWidth)) : defaults.gridWidth,
    collapsed: strings(v.collapsed),
    statuses: strings(v.statuses).filter(isTaskStatus),
    people: strings(v.people).map((s) => s.toLowerCase()),
    projects: strings(v.projects),
    projectStatuses: projectStatuses.length ? projectStatuses : defaults.projectStatuses,
    overdueOnly: v.overdueOnly === true,
    hideClosed: v.hideClosed === true,
    hideEmpty: typeof v.hideEmpty === "boolean" ? v.hideEmpty : defaults.hideEmpty,
    taskTypes: strings(v.taskTypes, 10),
  };
}

/** Hidden columns as stored; a column added since they were saved is shown or hidden as by default. */
function hiddenOf(stored: string[], seenRaw: unknown, defaults: readonly ColKey[]): ColKey[] {
  const seen = new Set<string>(Array.isArray(seenRaw) ? strings(seenRaw) : LEGACY_COLUMNS);
  const out = stored.filter((k): k is ColKey => isColKey(k) && !COLUMNS.find((c) => c.key === k)?.fixed);
  for (const k of defaults) if (!seen.has(k) && !out.includes(k)) out.push(k);
  return out;
}

/** What is stored: the settings and the columns they know about. */
export function serializePrefs(p: GanttPrefs): string {
  return JSON.stringify({ ...p, seen: COLUMNS.map((c) => c.key) });
}

/**
 * The settings, read after mount (so server and browser render the same first HTML) and saved on every change.
 * `ready` is false until they were read.
 */
export function useGanttPrefs(
  key: string = GANTT_PREFS_KEY,
  defaults: GanttPrefs = DEFAULT_PREFS,
): [GanttPrefs, (change: (p: GanttPrefs) => GanttPrefs) => void, boolean] {
  const [prefs, setPrefs] = useState<GanttPrefs>(defaults);
  const [ready, setReady] = useState(false);
  const loaded = useRef(false);

  useEffect(() => {
    let raw: string | null = null;
    try {
      raw = window.localStorage.getItem(key);
    } catch {
      /* private mode */
    }
    loaded.current = true;
    setPrefs(parsePrefs(raw, defaults));
    setReady(true);
    // Read once on mount: the page's key and defaults never change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!loaded.current) return;
    try {
      window.localStorage.setItem(key, serializePrefs(prefs));
    } catch {
      /* private mode or full */
    }
  }, [prefs, key]);

  return [prefs, setPrefs, ready];
}
