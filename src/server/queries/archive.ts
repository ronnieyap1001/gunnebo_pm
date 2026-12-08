import "server-only";
/**
 * Archive page: archived projects, milestones and project fields; for one chosen project also its archived
 * project-only steps, notes and attachments (reading every project's steps would cost one query per project).
 */
import { compareSiblings } from "@/domain/gantt";
import type { ProjectStatus } from "@/domain/types";
import type { Repo, StoredTask } from "@/server/repo/types";
import { attachmentDTO, noteDTO, projectFieldsOf, templateOf, type AttachmentDTO, type NoteDTO, type ReadDeps } from "./common";

export interface ArchiveData {
  projects: { id: string; code: string; name: string; status: ProjectStatus; archivedAt: string | null }[];
  milestones: { id: string; key: string; name: string; archivedAt: string | null; archiveBatch: string | null }[];
  projectFields: { id: string; key: string; label: string; archivedAt: string | null }[];
  /** Present when `projectId` was given. */
  project: {
    id: string;
    code: string;
    name: string;
    steps: { id: string; name: string; archivedAt: string | null; archiveBatch: string | null }[];
    notes: NoteDTO[];
    attachments: AttachmentDTO[];
  } | null;
  /** Projects to pick from for the per-project tabs (non-archived first). */
  projectChoices: { id: string; code: string; name: string; archived: boolean }[];
}

const newestArchived = <T extends { archivedAt: string | null }>(a: T, b: T) =>
  (a.archivedAt ?? "") < (b.archivedAt ?? "") ? 1 : (a.archivedAt ?? "") > (b.archivedAt ?? "") ? -1 : 0;

export async function getArchiveData(repo: Repo, opts: { projectId?: string } = {}, deps?: ReadDeps): Promise<ArchiveData> {
  const [projects, template, fields] = await Promise.all([
    repo.projects.list({ includeArchived: true }),
    templateOf(repo, deps),
    projectFieldsOf(repo, deps),
  ]);
  let project: ArchiveData["project"] = null;
  const chosen = opts.projectId ? projects.find((p) => p.id === opts.projectId) : undefined;
  if (chosen) {
    const [steps, notes, attachments] = await Promise.all([
      repo.steps.listByProject(chosen.id, { includeArchived: true }),
      repo.notes.listByProject(chosen.id, { includeArchived: true }),
      repo.attachments.listByProject(chosen.id, { includeArchived: true }),
    ]);
    project = {
      id: chosen.id,
      code: chosen.code,
      name: chosen.name,
      steps: steps
        .filter((s) => s.archived)
        .map((s) => ({ id: s.id, name: s.name, archivedAt: s.archivedAt ?? null, archiveBatch: s.archiveBatch ?? null }))
        .sort(newestArchived),
      notes: notes.filter((n) => n.archived).map(noteDTO),
      attachments: attachments.filter((a) => a.archived).map(attachmentDTO),
    };
  }
  return {
    projects: projects
      .filter((p) => p.archived)
      .map((p) => ({ id: p.id, code: p.code, name: p.name, status: p.status, archivedAt: p.archivedAt ?? null }))
      .sort(newestArchived),
    milestones: template.milestones
      .filter((m) => m.archived)
      .map((m) => ({ id: m.id, key: m.key, name: m.name, archivedAt: m.archivedAt ?? null, archiveBatch: m.archiveBatch ?? null }))
      .sort(newestArchived),
    projectFields: fields
      .filter((f) => f.archived)
      .map((f) => ({ id: f.id, key: f.key, label: f.label, archivedAt: f.archivedAt ?? null }))
      .sort(newestArchived),
    project,
    projectChoices: projects
      .map((p) => ({ id: p.id, code: p.code, name: p.name, archived: p.archived }))
      .sort((a, b) => Number(a.archived) - Number(b.archived) || a.code.localeCompare(b.code, "en", { numeric: true })),
  };
}

/** One delete in the Gantt: the task deleted and the subtasks that went with it (one archive batch). */
export interface ArchivedTaskBatch {
  batchId: string;
  projectId: string;
  projectCode: string;
  projectName: string;
  /** Tasks of an archived project come back with the project: restore the project first. */
  projectArchived: boolean;
  /** The task that was deleted (the top of the batch). */
  item: string;
  /** Subtasks deleted with it. */
  subtasks: number;
  taskIds: string[];
  archivedAt: string | null;
}

/** Deleted Gantt tasks of every project, one row per delete, newest first. */
export async function getArchivedTasks(repo: Repo): Promise<ArchivedTaskBatch[]> {
  const [tasks, projects] = await Promise.all([repo.tasks.listArchived(), repo.projects.list({ includeArchived: true })]);
  const projectById = new Map(projects.map((p) => [p.id, p]));
  const batches = new Map<string, StoredTask[]>();
  for (const t of tasks) {
    if (!t.archived || !t.archiveBatch || !projectById.has(t.projectId)) continue;
    const key = `${t.projectId}\u0000${t.archiveBatch}`;
    const list = batches.get(key);
    if (list) list.push(t);
    else batches.set(key, [t]);
  }
  const out: ArchivedTaskBatch[] = [];
  for (const list of batches.values()) {
    const ids = new Set(list.map((t) => t.id));
    const tops = list.filter((t) => !t.parentId || !ids.has(t.parentId)).sort(compareSiblings);
    const root = tops[0] ?? list[0];
    const project = projectById.get(root.projectId)!;
    const archivedAt = list.reduce<string | null>((max, t) => (t.archivedAt && (!max || t.archivedAt > max) ? t.archivedAt : max), null);
    out.push({
      batchId: root.archiveBatch!,
      projectId: project.id,
      projectCode: project.code,
      projectName: project.name,
      projectArchived: project.archived,
      item: tops.length > 1 ? `${root.item} and ${tops.length - 1} more` : root.item,
      subtasks: list.length - tops.length,
      taskIds: list.map((t) => t.id),
      archivedAt,
    });
  }
  return out.sort(newestArchived);
}
