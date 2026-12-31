import "server-only";
/**
 * The multi-project Gantt: every project that is not archived, with all its tasks, read in two paginated queries
 * (projects and tasks), never one request per project.
 */
import { issueTypeSuggestions } from "@/domain/gantt";
import { logEntriesOf, type TaskLogEntry } from "@/domain/taskLog";
import type { DayContext, Iso, Project, ProjectField, ProjectStatus, Task, Ymd } from "@/domain/types";
import type { Page, Repo, StoredHistoryEvent } from "@/server/repo/types";
import { toTaskDTO } from "@/server/services/tasks";
import { projectFieldsOf, type ReadDeps } from "./common";
import { historyItemDTO, HISTORY_PAGE_SIZE, type HistoryPageDTO } from "./history";
import { choiceIdsOf } from "./projects";

export interface GanttProjectDTO {
  id: string;
  code: string;
  name: string;
  status: ProjectStatus;
  /** Customer label(s), when the project has one. */
  customer: string | null;
}

export interface GanttData {
  today: Ymd;
  timeZone: string;
  /** By code. */
  projects: GanttProjectDTO[];
  /** Tasks of the listed projects (not archived), in no particular order: the screen builds the outline. */
  tasks: Task[];
  /** Suggestions for Issue type: the defaults, then the others in use, "Task" last. */
  issueTypes: string[];
  /** Suggestions for Action by: every name in use, A–Z. */
  people: string[];
  readAt: Iso;
}

function customerOf(field: ProjectField | undefined, p: Project): string | null {
  if (!field) return null;
  const ids = choiceIdsOf(p.details?.[field.id] ?? null);
  const labels = ids.map((id) => field.choices.find((c) => c.id === id)?.label).filter((l): l is string => !!l);
  return labels.length ? labels.join(", ") : null;
}

function byText(a: string, b: string): number {
  return a.localeCompare(b, "en-GB", { sensitivity: "base" });
}

export async function getGanttData(repo: Repo, day: DayContext, deps?: ReadDeps, now: Date = new Date()): Promise<GanttData> {
  const [projects, tasks, fields] = await Promise.all([repo.projects.list(), repo.tasks.list(), projectFieldsOf(repo, deps)]);
  const customerField = fields.find((f) => f.systemKey === "customer" && !f.archived);
  const listed = projects.filter((p) => !p.archived && p.setup !== "CREATING").sort((a, b) => byText(a.code, b.code));
  const ids = new Set(listed.map((p) => p.id));
  const shown = tasks.filter((t) => !t.archived && ids.has(t.projectId));

  const people = new Map<string, string>();
  for (const t of shown) {
    const v = t.actionBy.trim();
    if (v && !people.has(v.toLowerCase())) people.set(v.toLowerCase(), v);
  }

  return {
    today: day.today,
    timeZone: day.timeZone,
    projects: listed.map((p) => ({ id: p.id, code: p.code, name: p.name, status: p.status, customer: customerOf(customerField, p) })),
    tasks: shown.map(toTaskDTO),
    issueTypes: issueTypeSuggestions(shown.map((t) => t.issueType)),
    people: [...people.values()].sort(byText),
    readAt: now.toISOString(),
  };
}

/** A task's history (details panel), newest first. */
export async function getTaskHistory(repo: Repo, taskId: string, cursor: string | null = null, limit = HISTORY_PAGE_SIZE): Promise<HistoryPageDTO> {
  const page: Page<StoredHistoryEvent> = await repo.history.listByTask(taskId, { cursor, limit });
  return { items: page.items.map(historyItemDTO), nextCursor: page.nextCursor };
}

export interface TaskLogDTO {
  /** Newest first. */
  entries: TaskLogEntry[];
  /** The task has more History than was read: its oldest entries are missing here. */
  more: boolean;
}

const LOG_PAGE = 100;
const LOG_PAGES = 5;

/** The progress entries and due-date changes in a task's History (its card), newest first. */
export async function getTaskLog(repo: Repo, taskId: string): Promise<TaskLogDTO> {
  const entries: TaskLogEntry[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < LOG_PAGES; i++) {
    const page: Page<StoredHistoryEvent> = await repo.history.listByTask(taskId, { cursor, limit: LOG_PAGE });
    entries.push(...page.items.flatMap(logEntriesOf));
    cursor = page.nextCursor;
    if (!cursor) break;
  }
  return { entries, more: cursor !== null };
}
