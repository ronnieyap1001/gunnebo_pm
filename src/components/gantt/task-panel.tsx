"use client";

import { PROJECT_STATUS_LABEL } from "@/domain/types";
/**
 * The details of the selected row, docked right of the chart (MS Project's Task Details form): every field of a task
 * (long texts in full), its roll-up when it has subtasks, and its History. With a project row selected it shows the
 * project's roll-up. It follows the selection while open.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ExternalLink, ListPlus, Loader2, Plus, Trash2 } from "lucide-react";
import { isOverdue, isTaskIssueType, projectRollupKey, TASK_LIMITS, TASK_STATUS_LABELS, TASK_STATUS_TONE, TASK_TYPES, type Rollup } from "@/domain/gantt";
import { formatYmd } from "@/domain/dates";
import { TASK_STATUSES, type Task, type TaskStatus, type Ymd } from "@/domain/types";
import type { GanttProjectDTO, HistoryItemDTO } from "@/server/queries";
import { taskHistoryAction } from "@/app/(app)/gantt/actions";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { DateField } from "@/components/fields/value-editor";
import { StepHistoryLine } from "@/components/project/history-row";
import { shortInstant } from "@/components/project/format";
import { useQueueIdleTick } from "@/components/project/use-queue";
import { read } from "@/components/project/write";
import { SidePanel } from "@/components/shell/side-panel";
import { isTempId } from "./api";
import { SuggestInput } from "./editors";
import type { Row, ViewModel } from "./model";

const PROJECT_STATUS_LABELS = PROJECT_STATUS_LABEL;
const NO_TASK_TYPE = "~none";

export interface TaskPanelProps {
  open: boolean;
  onClose: () => void;
  row: Row | null;
  view: ViewModel;
  today: Ymd;
  timeZone: string;
  now: string | null;
  displayName: string;
  issueTypes: readonly string[];
  people: readonly string[];
  onChange: (taskId: string, patch: Record<string, unknown>) => void;
  onAddSubtask: (taskId: string) => void;
  onAddBelow: (taskId: string) => void;
  onAddToProject: (projectId: string) => void;
  onDelete: (taskId: string) => void;
}

export function TaskPanel(props: TaskPanelProps) {
  const { row, view } = props;
  if (!props.open) return null;

  if (row?.kind === "task") {
    const node = row.node;
    const t = node.task;
    const project = view.projectById.get(t.projectId);
    return (
      <SidePanel
        open
        onClose={props.onClose}
        title={
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{node.wbs}</span>
            <span className="min-w-0 break-words">{t.item}</span>
          </span>
        }
        subtitle={project ? `${project.code} · ${project.name}` : undefined}
        footer={
          <span>
            Added {formatYmd(t.dateAdded)} · last changed {t.lastModified ? shortInstant(t.lastModified, props.timeZone, props.now) : "—"}
          </span>
        }
      >
        <TaskForm key={t.id} task={t} wbs={node.wbs} summary={node.children.length > 0} rollup={view.rollups.get(t.id)} {...props} />
      </SidePanel>
    );
  }

  if (row && row.kind !== "draft") {
    const p = view.projectById.get(row.projectId);
    if (p) {
      return (
        <SidePanel open onClose={props.onClose} title={`${p.code} · ${p.name}`} subtitle={p.customer ?? undefined}>
          <ProjectSummary project={p} rollup={view.rollups.get(projectRollupKey(p.id))} {...props} />
        </SidePanel>
      );
    }
  }

  return (
    <SidePanel open onClose={props.onClose} title="Details">
      <p className="px-4 py-6 text-sm text-muted-foreground">Select a task to see and edit all of its fields here.</p>
    </SidePanel>
  );
}

function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <div className="text-xs text-muted-foreground">{label}</div>
      {children}
      {hint ? <div className="text-[11px] text-muted-foreground">{hint}</div> : null}
    </div>
  );
}

/** A text field saved when it loses focus (Enter too, for one line; Ctrl+Enter for several). */
function TextField({
  label,
  value,
  multiline,
  maxLength,
  onCommit,
  placeholder,
}: {
  label: string;
  value: string;
  multiline?: boolean;
  maxLength: number;
  onCommit: (v: string) => void;
  placeholder?: string;
}) {
  const [text, setText] = useState(value);
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(value);
  }, [value]);
  const commit = () => {
    if (text.trim() !== value.trim()) onCommit(text);
  };
  const common = {
    value: text,
    "aria-label": label,
    placeholder,
    maxLength,
    onFocus: () => {
      focused.current = true;
    },
    onBlur: () => {
      focused.current = false;
      commit();
    },
  };
  return (
    <Field label={label}>
      {multiline ? (
        <Textarea
          {...common}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              commit();
            } else if (e.key === "Escape") {
              e.preventDefault();
              setText(value);
            }
          }}
          className="max-h-72 min-h-20 text-sm"
        />
      ) : (
        <Input
          {...common}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commit();
            } else if (e.key === "Escape") {
              e.preventDefault();
              setText(value);
            }
          }}
          className="h-8"
        />
      )}
    </Field>
  );
}

function PercentField({ value, onCommit, disabled }: { value: number; onCommit: (v: string) => void; disabled?: boolean }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    if (text.trim() !== String(value)) onCommit(text.trim() || "0");
  };
  return (
    <div className="flex items-center gap-1">
      <Input
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
          }
        }}
        inputMode="decimal"
        aria-label="Percent complete"
        disabled={disabled}
        className="h-8 w-16 text-right tabular-nums"
      />
      <span className="text-xs text-muted-foreground">%</span>
      {disabled
        ? null
        : [0, 25, 50, 75, 100].map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => onCommit(String(n))}
              className={cn(
                "h-6 rounded border px-1.5 text-[11px] tabular-nums hover:bg-accent",
                value === n ? "border-foreground/30 bg-accent font-medium" : "text-muted-foreground",
              )}
            >
              {n}
            </button>
          ))}
    </div>
  );
}

function TaskForm({
  task: t,
  wbs,
  summary,
  rollup,
  ...props
}: TaskPanelProps & { task: Task; wbs: string; summary: boolean; rollup: Rollup | undefined }) {
  const set = (patch: Record<string, unknown>) => props.onChange(t.id, patch);
  const late = isOverdue(t, props.today);
  const temp = isTempId(t.id);
  return (
    <div className="space-y-4 px-4 py-3">
      <div className="flex flex-wrap items-center gap-1.5">
        <Button size="xs" variant="outline" onClick={() => props.onAddBelow(t.id)}>
          <Plus aria-hidden /> Task below
        </Button>
        <Button size="xs" variant="outline" onClick={() => props.onAddSubtask(t.id)}>
          <ListPlus aria-hidden /> Subtask
        </Button>
        <Button size="xs" variant="ghost" className="ml-auto text-muted-foreground hover:text-destructive" onClick={() => props.onDelete(t.id)}>
          <Trash2 aria-hidden /> Delete
        </Button>
      </div>

      <TextField label="Item" value={t.item} multiline maxLength={TASK_LIMITS.item} onCommit={(v) => set({ item: v })} />

      <div className="grid grid-cols-2 gap-3">
        <Field label="Status">
          <Select value={t.status} onValueChange={(v) => set({ status: v as TaskStatus })}>
            <SelectTrigger size="sm" className="h-8 w-full" aria-label="Status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TASK_STATUSES.map((s) => (
                <SelectItem key={s} value={s}>
                  <span className={cn("size-2 rounded-full", `state-${TASK_STATUS_TONE[s]}`)} style={{ background: "var(--s-solid)" }} aria-hidden />
                  {TASK_STATUS_LABELS[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <Field label="Issue type">
          <SuggestInput
            value={t.issueType}
            suggestions={props.issueTypes}
            autoFocus={false}
            label="Issue type"
            placeholder="Task, Issue, Risk…"
            pinLast={isTaskIssueType}
            max={30}
            onCommit={(v) => set({ issueType: v })}
          />
        </Field>
      </div>

      <div className="grid grid-cols-3 gap-3">
        <Field label="Task type">
          <Select value={t.taskType || NO_TASK_TYPE} onValueChange={(v) => set({ taskType: v === NO_TASK_TYPE ? "" : v })}>
            <SelectTrigger size="sm" className="h-8 w-full" aria-label="Task type">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_TASK_TYPE}>
                <span className="text-muted-foreground">(none)</span>
              </SelectItem>
              {TASK_TYPES.map((tt) => (
                <SelectItem key={tt} value={tt}>
                  {tt}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <TextField label="Baseline revision" value={t.baselineRevision} maxLength={TASK_LIMITS.baselineRevision} onCommit={(v) => set({ baselineRevision: v })} placeholder="e.g. Rev B" />
        <TextField label="Version" value={t.version} maxLength={TASK_LIMITS.version} onCommit={(v) => set({ version: v })} placeholder="e.g. v2" />
      </div>

      <Field label="Percent complete" hint={summary ? `Rolled up from its subtasks: ${rollup?.percent ?? 0} %` : undefined}>
        <PercentField value={summary ? (rollup?.percent ?? 0) : t.percent} disabled={summary} onCommit={(v) => set({ percent: v })} />
      </Field>

      <Field label="Action by">
        <SuggestInput value={t.actionBy} suggestions={props.people} autoFocus={false} label="Action by" placeholder="Who does it" onCommit={(v) => set({ actionBy: v })} />
      </Field>

      {summary ? (
        <Field label="Dates" hint="A summary task spans its subtasks: change their dates to move it.">
          <p className="text-sm tabular-nums">
            {rollup?.start ? formatYmd(rollup.start) : "—"} – {rollup?.target ? formatYmd(rollup.target) : "—"}
          </p>
        </Field>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          <DateField label="Start" value={t.start ?? undefined} today={props.today} onCommit={(d) => set({ start: d ?? null })} placeholder="e.g. today, 12/11" />
          <div>
            <DateField label="Target date" value={t.target ?? undefined} today={props.today} onCommit={(d) => set({ target: d ?? null })} placeholder="e.g. +2w, 30/11" />
            {late ? <div className="mt-1 text-[11px] font-medium text-[var(--state-b-fg)]">Overdue</div> : null}
          </div>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3">
        <DateField label="Close date" value={t.closeDate ?? undefined} today={props.today} onCommit={(d) => set({ closeDate: d ?? null })} placeholder="When it closed" />
        <DateField label="Date added" value={t.dateAdded} today={props.today} onCommit={(d) => (d ? set({ dateAdded: d }) : undefined)} />
      </div>

      <TextField label="Progress" value={t.progress} multiline maxLength={TASK_LIMITS.progress} onCommit={(v) => set({ progress: v })} placeholder="Latest progress, next steps…" />
      <TextField label="Note" value={t.note} multiline maxLength={TASK_LIMITS.note} onCommit={(v) => set({ note: v })} placeholder="Remarks" />
      <TextField label="Closing note" value={t.closingNote} multiline maxLength={TASK_LIMITS.closingNote} onCommit={(v) => set({ closingNote: v })} placeholder="How it was closed" />

      <div className="border-t pt-3">
        <div className="mb-1 text-xs font-medium">History</div>
        {temp ? (
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Loader2 className="size-3 animate-spin" aria-hidden /> Saving…
          </p>
        ) : (
          <TaskHistory taskId={t.id} projectId={t.projectId} code={props.view.projectById.get(t.projectId)?.code ?? ""} wbs={wbs} {...props} />
        )}
      </div>
    </div>
  );
}

const FIRST = 6;
const PAGE = 25;

function TaskHistory({
  taskId,
  projectId,
  code,
  timeZone,
  displayName,
  now,
}: {
  taskId: string;
  projectId: string;
  code: string;
  wbs: string;
  timeZone: string;
  displayName: string;
  now: string | null;
}) {
  const tick = useQueueIdleTick(projectId);
  const [items, setItems] = useState<HistoryItemDTO[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const req = useRef(0);
  const allRef = useRef(all);
  allRef.current = all;

  const load = useCallback(
    async (showAll: boolean) => {
      const n = ++req.current;
      const r = await read(() => taskHistoryAction(taskId, null, showAll ? PAGE : FIRST));
      if (n !== req.current) return;
      if (r.ok) {
        setItems(r.data.items);
        setCursor(r.data.nextCursor);
        setError(null);
      } else setError(r.error);
    },
    [taskId],
  );

  useEffect(() => {
    setItems(null);
    setAll(false);
    void load(false);
  }, [load]);

  useEffect(() => {
    if (tick > 0) void load(allRef.current);
  }, [tick, load]);

  async function more() {
    setBusy(true);
    if (!all) {
      setAll(true);
      await load(true);
      setBusy(false);
      return;
    }
    const n = ++req.current;
    const r = await read(() => taskHistoryAction(taskId, cursor, PAGE));
    setBusy(false);
    if (n !== req.current) return;
    if (r.ok) {
      setItems((prev) => [...(prev ?? []), ...r.data.items.filter((x) => !(prev ?? []).some((p) => p.id === x.id))]);
      setCursor(r.data.nextCursor);
    } else setError(r.error);
  }

  if (error && !items) {
    return (
      <div className="flex items-center gap-2 text-xs text-destructive">
        {error}
        <Button size="xs" variant="outline" onClick={() => void load(all)}>
          Try again
        </Button>
      </div>
    );
  }
  if (!items) {
    return (
      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Loader2 className="size-3 animate-spin" aria-hidden /> Loading history…
      </p>
    );
  }
  if (!items.length) return <p className="text-xs text-muted-foreground">No changes yet.</p>;
  return (
    <div>
      <ul className="divide-y divide-border/60">
        {items.map((i) => (
          <StepHistoryLine key={i.id} item={i} timeZone={timeZone} displayName={displayName} code={code} now={now} />
        ))}
      </ul>
      {cursor || (!all && items.length >= FIRST) ? (
        <Button size="xs" variant="ghost" className="mt-1 text-muted-foreground" onClick={() => void more()} disabled={busy}>
          {busy ? <Loader2 className="animate-spin" aria-hidden /> : null}
          {all ? "Load more" : "Show all"}
        </Button>
      ) : null}
    </div>
  );
}

function ProjectSummary({ project: p, rollup, ...props }: TaskPanelProps & { project: GanttProjectDTO; rollup: Rollup | undefined }) {
  const pt = props.view.forest.get(p.id);
  let total = 0;
  let open = 0;
  let late = 0;
  if (pt) {
    for (const n of pt.byId.values()) {
      total++;
      if (n.task.status !== "CLOSED" && n.task.status !== "CANCELLED") open++;
      if (isOverdue(n.task, props.today)) late++;
    }
  }
  return (
    <div className="space-y-4 px-4 py-3 text-sm">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
        <dt className="text-muted-foreground">Status</dt>
        <dd>{PROJECT_STATUS_LABELS[p.status]}</dd>
        <dt className="text-muted-foreground">Schedule</dt>
        <dd className="tabular-nums">{rollup?.start ? `${formatYmd(rollup.start)} – ${rollup.target ? formatYmd(rollup.target) : "…"}` : "No dates yet"}</dd>
        <dt className="text-muted-foreground">Complete</dt>
        <dd className="tabular-nums">{rollup && rollup.weighted ? `${rollup.percent} %` : "—"}</dd>
        <dt className="text-muted-foreground">Tasks</dt>
        <dd className="tabular-nums">
          {total} · {open} open
          {late ? <span className="font-medium text-[var(--state-b-fg)]"> · {late} overdue</span> : null}
        </dd>
      </dl>
      <div className="flex flex-wrap gap-1.5">
        <Button size="sm" variant="outline" onClick={() => props.onAddToProject(p.id)}>
          <Plus aria-hidden /> Add task
        </Button>
        <Button size="sm" variant="ghost" asChild>
          <Link href={`/projects/${p.id}`}>
            <ExternalLink aria-hidden /> Open project
          </Link>
        </Button>
      </div>
    </div>
  );
}
