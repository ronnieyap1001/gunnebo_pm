import { PROJECT_STATUS_LABEL } from "@/domain/types";
import "server-only";
import writeXlsxFile, { type Cell, type Row, type SheetData } from "write-excel-file/node";
import { formatInstant, isValidYmd } from "@/domain/dates";
import {
  allNodes,
  buildTaskForest,
  isMilestoneType,
  isOverdue,
  projectRollupKey,
  rollupForest,
  TASK_STATUS_LABELS,
} from "@/domain/gantt";
import { TASK_STATUSES, type ProjectStatus, type State, type TaskStatus, type Ymd } from "@/domain/types";
import type { GanttData } from "@/server/queries/gantt";
import { STATE_HEX } from "./projectXlsx";

/** One line of the Gantt sheet: a task, in outline order, with its summary values rolled up. */
export interface GanttExportRow {
  wbs: string;
  depth: number;
  /** Has subtasks: start, target and percent are rolled up from them. */
  summary: boolean;
  milestone: boolean;
  issueType: string;
  item: string;
  progress: string;
  start: Ymd | null;
  target: Ymd | null;
  actionBy: string;
  percent: number;
  status: TaskStatus;
  closingNote: string;
  taskType: string;
  note: string;
  baselineRevision: string;
  version: string;
  closeDate: Ymd | null;
  dateAdded: Ymd | null;
  /** e.g. "8 Dec 2026, 10:30" in the app's time zone. */
  lastModified: string;
  overdue: boolean;
}

export interface GanttExportProject {
  code: string;
  name: string;
  customer: string | null;
  status: string;
  start: Ymd | null;
  target: Ymd | null;
  /** Rolled up from the tasks; null when no task counts towards it. */
  percent: number | null;
  counts: Record<TaskStatus, number>;
  overdue: number;
  rows: GanttExportRow[];
}

export interface GanttExportInput {
  projects: GanttExportProject[];
  /** e.g. "8 Dec 2026, 10:30 (Asia/Singapore)". */
  exportedAt: string;
}

const PROJECT_STATUS_TEXT: Record<ProjectStatus, string> = PROJECT_STATUS_LABEL;

/** Colours of the task statuses, as in the app. */
const STATUS_STATE: Record<TaskStatus, State> = {
  OPEN: "NOT_STARTED",
  IN_PROGRESS: "IN_PROGRESS",
  ON_HOLD: "WAITING",
  CLOSED: "DONE",
  CANCELLED: "NOT_APPLICABLE",
};

const OVERDUE_TEXT = STATE_HEX.BLOCKED.text;

/**
 * The export's content: the chosen projects (by code, as on screen; every project when `projectIds` is null) and all
 * their tasks in outline order. Filters of the screen other than the projects don't apply: the sheet has everything.
 */
export function ganttExportInput(data: GanttData, projectIds: readonly string[] | null, now: Date): GanttExportInput {
  const wanted = projectIds ? new Set(projectIds) : null;
  const forest = buildTaskForest(data.tasks);
  const rollups = rollupForest(forest);
  const projects = data.projects
    .filter((p) => !wanted || wanted.has(p.id))
    .map((p): GanttExportProject => {
      const pt = forest.get(p.id);
      const nodes = pt ? allNodes(pt) : [];
      const counts = Object.fromEntries(TASK_STATUSES.map((s) => [s, 0])) as Record<TaskStatus, number>;
      let overdue = 0;
      const rows = nodes.map((n): GanttExportRow => {
        const t = n.task;
        const summary = n.children.length > 0;
        const roll = summary ? rollups.get(t.id) : undefined;
        counts[t.status] += 1;
        const late = isOverdue(t, data.today);
        if (late) overdue += 1;
        return {
          wbs: n.wbs,
          depth: n.depth,
          summary,
          milestone: isMilestoneType(t.issueType),
          issueType: t.issueType,
          item: t.item,
          progress: t.progress,
          start: roll ? roll.start : t.start,
          target: roll ? roll.target : t.target,
          actionBy: t.actionBy,
          percent: roll ? roll.percent : t.percent,
          status: t.status,
          closingNote: t.closingNote,
          taskType: t.taskType,
          note: t.note,
          baselineRevision: t.baselineRevision,
          version: t.version,
          closeDate: t.closeDate,
          dateAdded: t.dateAdded || null,
          lastModified: t.lastModified ? formatInstant(t.lastModified, data.timeZone) : "",
          overdue: late,
        };
      });
      const roll = rollups.get(projectRollupKey(p.id));
      return {
        code: p.code,
        name: p.name,
        customer: p.customer,
        status: PROJECT_STATUS_TEXT[p.status] ?? p.status,
        start: roll?.start ?? null,
        target: roll?.target ?? null,
        percent: roll && roll.weighted > 0 ? roll.percent : null,
        counts,
        overdue,
        rows,
      };
    });
  return { projects, exportedAt: `${formatInstant(now.toISOString(), data.timeZone)} (${data.timeZone})` };
}

/** Download filename: "Gantt C0822 Heathrow T5 eGates 2026-12-08.xlsx" for one project, else "Gantt 2026-12-08.xlsx". */
export function ganttFileName(input: GanttExportInput, ymd: Ymd): string {
  const one = input.projects.length === 1 ? input.projects[0] : null;
  const base = (one ? `Gantt ${one.code} ${one.name}` : "Gantt").replace(/[\\/:*?"<>|\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
  return `${base} ${ymd}.xlsx`;
}

// ---------------------------------------------------------------------------
// The workbook
// ---------------------------------------------------------------------------

const DATE_FORMAT = "d mmm yyyy";

const header = (labels: string[]): Row => labels.map((l) => ({ value: l, fontWeight: "bold", backgroundColor: "#E5E7EB" }) as Cell);
const text = (v: string | null | undefined, style: Partial<Exclude<Cell, null | undefined | string | number | boolean | Date>> = {}): Cell =>
  v === null || v === undefined || v === "" ? (Object.keys(style).length ? ({ ...style } as Cell) : null) : ({ value: v, type: String, ...style } as Cell);

/** An Excel date (a real date, so the column sorts and filters), or an empty cell. */
function date(ymd: Ymd | null, style: Record<string, unknown> = {}): Cell {
  if (!ymd || !isValidYmd(ymd)) return Object.keys(style).length ? ({ ...style } as Cell) : null;
  const [y, m, d] = ymd.split("-").map(Number);
  // Midnight UTC: the library turns it into exactly that day's Excel serial number.
  return { value: new Date(Date.UTC(y, m - 1, d)), type: Date, format: DATE_FORMAT, ...style } as Cell;
}

function percent(n: number | null, style: Record<string, unknown> = {}): Cell {
  if (n === null) return Object.keys(style).length ? ({ ...style } as Cell) : null;
  return { value: Math.max(0, Math.min(100, n)) / 100, type: Number, format: "0%", ...style } as Cell;
}

function status(s: TaskStatus): Cell {
  const hex = STATE_HEX[STATUS_STATE[s]];
  return { value: TASK_STATUS_LABELS[s], type: String, backgroundColor: hex.fill, textColor: hex.text };
}

const PROJECT_FILL = "#EEF0F3";

export const GANTT_COLUMNS = [
  "WBS",
  "Issue type",
  "Item",
  "Progress",
  "Start",
  "Target date",
  "Action by",
  "Percent",
  "Status",
  "Closing note",
  "Task type",
  "Note",
  "Baseline revision",
  "Version",
  "Close date",
  "Date added",
  "Last modified",
  "Project",
] as const;

export async function buildGanttXlsx(input: GanttExportInput): Promise<Buffer> {
  const gantt: SheetData = [header([...GANTT_COLUMNS])];
  for (const p of input.projects) {
    const band = { fontWeight: "bold", backgroundColor: PROJECT_FILL } as const;
    const title = [p.code, p.name].filter(Boolean).join(" · ") + (p.customer ? ` (${p.customer})` : "");
    gantt.push([
      text("", band),
      text("", band),
      text(title, band),
      text("", band),
      date(p.start, band),
      date(p.target, band),
      text("", band),
      percent(p.percent, band),
      text(p.status, { ...band, fontWeight: undefined, textColor: "#4A5361" }),
      text("", band),
      text("", band),
      text("", band),
      text("", band),
      text("", band),
      text("", band),
      text("", band),
      text("", band),
      text(p.code, band),
    ]);
    for (const r of p.rows) {
      const strong = r.summary ? ({ fontWeight: "bold" } as const) : {};
      gantt.push([
        text(r.wbs),
        text(r.issueType),
        text(r.milestone ? `◆ ${r.item}` : r.item, { ...strong, indent: Math.min(r.depth, 15) }),
        text(r.progress, { wrap: true }),
        date(r.start, strong),
        date(r.target, r.overdue ? { textColor: OVERDUE_TEXT, fontWeight: "bold" } : strong),
        text(r.actionBy),
        percent(r.percent, strong),
        status(r.status),
        text(r.closingNote, { wrap: true }),
        text(r.taskType),
        text(r.note, { wrap: true }),
        text(r.baselineRevision),
        text(r.version),
        date(r.closeDate),
        date(r.dateAdded),
        text(r.lastModified),
        text(p.code),
      ]);
    }
  }

  const projects: SheetData = [
    header(["Code", "Project", "Customer", "Status", "Start", "Target date", "Percent", "Tasks", "Open", "In progress", "On hold", "Closed", "Cancelled", "Overdue"]),
    ...input.projects.map(
      (p) =>
        [
          text(p.code),
          text(p.name),
          text(p.customer),
          text(p.status),
          date(p.start),
          date(p.target),
          percent(p.percent),
          { value: p.rows.length, type: Number },
          ...TASK_STATUSES.map((s) => ({ value: p.counts[s], type: Number }) as Cell),
          p.overdue ? ({ value: p.overdue, type: Number, textColor: OVERDUE_TEXT, fontWeight: "bold" } as Cell) : ({ value: 0, type: Number } as Cell),
        ] as Row,
    ),
    [null],
    [text("Exported"), text(input.exportedAt)],
    [text("Dates, percent and status colours as on the Gantt; summary tasks (bold) show the dates and percent of their subtasks.")],
  ];

  const result = writeXlsxFile([
    {
      data: gantt,
      sheet: "Gantt",
      stickyRowsCount: 1,
      stickyColumnsCount: 3,
      columns: [
        { width: 8 },
        { width: 12 },
        { width: 48 },
        { width: 40 },
        { width: 12 },
        { width: 12 },
        { width: 16 },
        { width: 8 },
        { width: 12 },
        { width: 36 },
        { width: 12 },
        { width: 36 },
        { width: 14 },
        { width: 10 },
        { width: 12 },
        { width: 12 },
        { width: 18 },
        { width: 12 },
      ],
    },
    {
      data: projects,
      sheet: "Projects",
      stickyRowsCount: 1,
      columns: [{ width: 12 }, { width: 40 }, { width: 20 }, { width: 10 }, { width: 12 }, { width: 12 }, { width: 8 }, { width: 7 }, { width: 7 }, { width: 11 }, { width: 8 }, { width: 7 }, { width: 10 }, { width: 8 }],
    },
  ]);
  return result.toBuffer();
}
