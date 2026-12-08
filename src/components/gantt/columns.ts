/**
 * The task sheet's columns (left of the chart), in the order of the classic tracker: WBS, Issue type, Item, Progress,
 * Start, Target date, Action by, Percent, Status, Closing note, Close date, Date added, Last modified, Project.
 */
import type { TaskFields } from "@/domain/gantt";

export type ColKey = "wbs" | keyof TaskFields | "lastModified" | "project";

export type Editor = "text" | "longText" | "date" | "percent" | "status" | "suggest" | null;

export interface ColDef {
  key: ColKey;
  label: string;
  /** Default width (px). */
  width: number;
  min: number;
  align?: "right" | "center";
  /** How a cell is edited (null = shown only). */
  editor: Editor;
  /** Always shown (can't be hidden). */
  fixed?: boolean;
  /** Tooltip of the header. */
  hint?: string;
}

export const COLUMNS: readonly ColDef[] = [
  { key: "wbs", label: "WBS", width: 58, min: 40, editor: null, fixed: true, hint: "Outline number, kept by the app" },
  { key: "issueType", label: "Issue type", width: 96, min: 60, editor: "suggest" },
  { key: "item", label: "Item", width: 300, min: 140, editor: "text", fixed: true },
  { key: "progress", label: "Progress", width: 200, min: 80, editor: "longText", hint: "Latest progress notes" },
  { key: "start", label: "Start", width: 96, min: 76, editor: "date" },
  { key: "target", label: "Target date", width: 96, min: 76, editor: "date" },
  { key: "actionBy", label: "Action by", width: 112, min: 70, editor: "suggest" },
  { key: "percent", label: "Percent", width: 66, min: 52, align: "right", editor: "percent" },
  { key: "status", label: "Status", width: 100, min: 76, editor: "status" },
  { key: "closingNote", label: "Closing note", width: 180, min: 80, editor: "longText" },
  { key: "closeDate", label: "Close date", width: 96, min: 76, editor: "date" },
  { key: "dateAdded", label: "Date added", width: 96, min: 76, editor: "date" },
  { key: "lastModified", label: "Last modified", width: 116, min: 80, editor: null, hint: "Last change to the task's fields" },
  { key: "project", label: "Project", width: 84, min: 56, editor: null },
];

export const COLUMN_BY_KEY: Readonly<Record<ColKey, ColDef>> = Object.fromEntries(COLUMNS.map((c) => [c.key, c])) as Record<
  ColKey,
  ColDef
>;

export function isColKey(k: unknown): k is ColKey {
  return typeof k === "string" && k in COLUMN_BY_KEY;
}

/** Fields rolled up from subtasks on a summary task (shown, not typed). */
export const ROLLED_UP: ReadonlySet<ColKey> = new Set<ColKey>(["start", "target", "percent"]);
