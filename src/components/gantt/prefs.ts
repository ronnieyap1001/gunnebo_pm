"use client";

/** The Gantt's view settings (zoom, columns, widths, filters, collapsed rows), kept in this browser. */
import { useEffect, useRef, useState } from "react";
import { GANTT_SCALES, isTaskStatus, type GanttScale } from "@/domain/gantt";
import { PROJECT_STATUSES, type ProjectStatus, type TaskStatus } from "@/domain/types";
import { COLUMNS, isColKey, type ColKey } from "./columns";

const KEY = "gpm.gantt.v1";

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
}

export const DEFAULT_PREFS: GanttPrefs = {
  scale: "week",
  hidden: ["progress", "closingNote", "closeDate", "dateAdded", "lastModified", "project"],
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
};

export const GRID_MIN = 220;

const strings = (v: unknown, max = 5000): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.length <= 500).slice(0, max) : [];

/** Reads stored settings, keeping only what is still valid. */
export function parsePrefs(raw: string | null): GanttPrefs {
  if (!raw) return DEFAULT_PREFS;
  let v: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return DEFAULT_PREFS;
    v = parsed as Record<string, unknown>;
  } catch {
    return DEFAULT_PREFS;
  }
  const widths: Partial<Record<ColKey, number>> = {};
  if (v.widths && typeof v.widths === "object") {
    for (const [k, w] of Object.entries(v.widths as Record<string, unknown>)) {
      if (isColKey(k) && typeof w === "number" && Number.isFinite(w)) widths[k] = Math.min(1200, Math.max(30, Math.round(w)));
    }
  }
  const projectStatuses = strings(v.projectStatuses).filter((s): s is ProjectStatus => (PROJECT_STATUSES as readonly string[]).includes(s));
  return {
    scale: (GANTT_SCALES as readonly unknown[]).includes(v.scale) ? (v.scale as GanttScale) : DEFAULT_PREFS.scale,
    hidden: Array.isArray(v.hidden)
      ? strings(v.hidden).filter((k): k is ColKey => isColKey(k) && !COLUMNS.find((c) => c.key === k)?.fixed)
      : DEFAULT_PREFS.hidden,
    widths,
    gridWidth: typeof v.gridWidth === "number" && Number.isFinite(v.gridWidth) ? Math.max(GRID_MIN, Math.round(v.gridWidth)) : DEFAULT_PREFS.gridWidth,
    collapsed: strings(v.collapsed),
    statuses: strings(v.statuses).filter(isTaskStatus),
    people: strings(v.people).map((s) => s.toLowerCase()),
    projects: strings(v.projects),
    projectStatuses: projectStatuses.length ? projectStatuses : DEFAULT_PREFS.projectStatuses,
    overdueOnly: v.overdueOnly === true,
    hideClosed: v.hideClosed === true,
    hideEmpty: v.hideEmpty === true,
  };
}

/**
 * The settings, read after mount (so server and browser render the same first HTML) and saved on every change.
 * `ready` is false until they were read.
 */
export function useGanttPrefs(): [GanttPrefs, (change: (p: GanttPrefs) => GanttPrefs) => void, boolean] {
  const [prefs, setPrefs] = useState<GanttPrefs>(DEFAULT_PREFS);
  const [ready, setReady] = useState(false);
  const loaded = useRef(false);

  useEffect(() => {
    let raw: string | null = null;
    try {
      raw = window.localStorage.getItem(KEY);
    } catch {
      /* private mode */
    }
    loaded.current = true;
    setPrefs(parsePrefs(raw));
    setReady(true);
  }, []);

  useEffect(() => {
    if (!loaded.current) return;
    try {
      window.localStorage.setItem(KEY, JSON.stringify(prefs));
    } catch {
      /* private mode or full */
    }
  }, [prefs]);

  return [prefs, setPrefs, ready];
}
