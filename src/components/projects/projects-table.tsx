"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpRight, Check, ChevronsUpDown, Loader2, Plus, RefreshCw, X } from "lucide-react";
import { formatInstant, formatRelative } from "@/domain/dates";
import { PROJECT_STATUSES, type Choice, type ProjectField, type ProjectStatus, type Value, type Ymd } from "@/domain/types";
import type { ProjectListRow } from "@/server/queries";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ValueEditor } from "@/components/fields/value-editor";
import { ProgressMini, StatusPill } from "./status-pill";

export interface SummaryColumn {
  fieldId: string;
  label: string;
  numeric: boolean;
  /** Free-text fields (End user, Site / country…): truncated, and only shown when the table has room. */
  wide: boolean;
  /** Shown from a medium table width up (Project type), so Name keeps room on a 1280 px screen. */
  medium?: boolean;
}

/** One cell edit: name, status or one detail value. Resolves to true when it saved. */
export interface RowPatch {
  name?: string;
  status?: ProjectStatus;
  details?: Record<string, Value | null>;
}
export type SaveRow = (projectId: string, patch: RowPatch) => Promise<boolean>;
export type AddChoice = (fieldId: string, label: string) => Promise<Choice | null>;

/** Free-text summary columns appear from this table width up. */
const WIDE_ONLY = "hidden @min-[1400px]:table-cell";
/** Lower-priority summary columns appear from this table width up. */
const MEDIUM_ONLY = "hidden @min-[1150px]:table-cell";
/** Choice and text summary cells truncate here (the full value is in the tooltip). */
const SUMMARY_MAX = "max-w-[160px]";

/** An editable cell's button: looks like plain text until hovered or focused (spreadsheet feel). */
const CELL_BUTTON =
  "-mx-1 flex h-6 w-[calc(100%+0.5rem)] min-w-0 items-center gap-1 rounded px-1 text-left outline-none hover:bg-background hover:ring-1 hover:ring-border focus-visible:bg-background focus-visible:ring-2 focus-visible:ring-ring/60 data-[state=open]:bg-background data-[state=open]:ring-2 data-[state=open]:ring-ring/60";

export type SortKey = "code" | "name" | "progress" | "updated" | "status";
export interface Sort {
  key: SortKey;
  dir: "asc" | "desc";
}

function SortHeader({
  label,
  k,
  sort,
  onSort,
  className,
}: {
  label: string;
  k: SortKey;
  sort: Sort;
  onSort: (k: SortKey) => void;
  className?: string;
}) {
  const active = sort.key === k;
  const Icon = !active ? ChevronsUpDown : sort.dir === "asc" ? ArrowUp : ArrowDown;
  return (
    <th
      scope="col"
      aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : "none"}
      className={cn("h-9 px-2 text-left font-medium whitespace-nowrap", className)}
    >
      <button
        type="button"
        onClick={() => onSort(k)}
        className="-mx-1 inline-flex items-center gap-1 rounded px-1 py-0.5 hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        {label}
        <Icon className={cn("size-3", !active && "opacity-40")} aria-hidden />
      </button>
    </th>
  );
}

/**
 * Dense projects table, editable in place like a scheduling grid: click a Name, Status or field cell to change it
 * (each change saves on its own and is logged in History). The code (or the arrow next to the name) opens the project;
 * Enter on a focused row opens it too.
 */
export function ProjectsTable({
  rows,
  columns,
  fields,
  sort,
  onSort,
  now,
  today,
  timeZone,
  onSave,
  onAddChoice,
}: {
  rows: ProjectListRow[];
  columns: SummaryColumn[];
  fields: Record<string, ProjectField>;
  sort: Sort;
  onSort: (k: SortKey) => void;
  now: string;
  today: Ymd;
  timeZone: string;
  onSave: SaveRow;
  onAddChoice: AddChoice;
}) {
  const router = useRouter();

  function open(id: string, newTab: boolean) {
    const href = `/projects/${encodeURIComponent(id)}`;
    if (newTab) window.open(href, "_blank", "noopener");
    else router.push(href);
  }

  function onRowKeyDown(e: React.KeyboardEvent<HTMLTableRowElement>, id: string) {
    if (e.target !== e.currentTarget) return;
    if (e.key === "Enter") {
      e.preventDefault();
      open(id, e.metaKey || e.ctrlKey);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const sibling = (
        e.key === "ArrowDown" ? e.currentTarget.nextElementSibling : e.currentTarget.previousElementSibling
      ) as HTMLElement | null;
      sibling?.focus();
    }
  }

  return (
    <div className="@container">
      <table className="w-full border-separate border-spacing-0 text-[13px]">
        <thead className="sticky top-0 z-10 bg-background text-xs text-muted-foreground">
          <tr className="[&>th]:border-b">
            <SortHeader label="Code" k="code" sort={sort} onSort={onSort} className="w-28 pl-4" />
            <SortHeader label="Name" k="name" sort={sort} onSort={onSort} />
            <SortHeader label="Status" k="status" sort={sort} onSort={onSort} className="w-32" />
            {columns.map((c) => (
              <th
                key={c.fieldId}
                scope="col"
                className={cn(
                  "h-9 px-2 text-left font-medium whitespace-nowrap",
                  c.numeric && "text-right",
                  c.wide && cn(WIDE_ONLY, "w-[11%]"),
                  c.medium && !c.wide && MEDIUM_ONLY,
                )}
              >
                {c.label}
              </th>
            ))}
            <SortHeader label="% done" k="progress" sort={sort} onSort={onSort} />
            <SortHeader label="Updated" k="updated" sort={sort} onSort={onSort} className="pr-4" />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const href = `/projects/${encodeURIComponent(r.id)}`;
            return (
              <tr
                key={r.id}
                tabIndex={0}
                data-project-row={r.id}
                aria-label={`${r.code} ${r.name}`}
                onKeyDown={(e) => onRowKeyDown(e, r.id)}
                className="group h-8 outline-none hover:bg-accent/50 focus-visible:bg-accent/60 focus-visible:shadow-[inset_2px_0_0_var(--ring)] [&>td]:border-b [&>td]:border-border/70"
              >
                <td className="pr-2 pl-4 whitespace-nowrap">
                  <Link
                    href={href}
                    prefetch={false}
                    tabIndex={-1}
                    title={`Open ${r.code}`}
                    className="font-mono text-xs font-semibold hover:underline"
                  >
                    {r.code}
                  </Link>
                </td>
                <td className="w-[26%] max-w-0 min-w-[180px] px-2">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <NameCell row={r} onSave={onSave} />
                    {r.setup === "CREATING" ? (
                      <span className="state-w shrink-0 rounded-full border border-[var(--s-border)] bg-[var(--s-bg)] px-1.5 text-[10px] font-medium text-[var(--s-fg)]">
                        Setting up
                      </span>
                    ) : null}
                    {r.templateChanged ? (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <span className="state-ip inline-flex shrink-0 items-center text-[var(--s-solid)]" tabIndex={-1}>
                            <span className="size-1.5 rounded-full bg-current" aria-hidden />
                            <RefreshCw className="ml-0.5 size-3 opacity-70" aria-hidden />
                            <span className="sr-only">Template changed since the last sync</span>
                          </span>
                        </TooltipTrigger>
                        <TooltipContent>Template changed since the last sync. Open the project to sync it.</TooltipContent>
                      </Tooltip>
                    ) : null}
                    <Link
                      href={href}
                      prefetch={false}
                      tabIndex={-1}
                      aria-label={`Open ${r.code}`}
                      title={`Open ${r.code}`}
                      className="shrink-0 rounded p-0.5 text-muted-foreground opacity-0 group-hover:opacity-100 hover:bg-accent hover:text-foreground focus-visible:opacity-100"
                    >
                      <ArrowUpRight className="size-3.5" aria-hidden />
                    </Link>
                  </span>
                </td>
                <td className="px-2 whitespace-nowrap">
                  <StatusCell row={r} onSave={onSave} />
                </td>
                {columns.map((c) => {
                  const field = fields[c.fieldId];
                  return (
                    <td
                      key={c.fieldId}
                      className={cn(
                        "px-2 whitespace-nowrap",
                        c.numeric && "text-right tabular-nums",
                        c.wide ? cn(WIDE_ONLY, "w-[11%] max-w-0") : !c.numeric && SUMMARY_MAX,
                        c.medium && !c.wide && MEDIUM_ONLY,
                      )}
                    >
                      {field ? (
                        <FieldCell row={r} column={c} field={field} today={today} onSave={onSave} onAddChoice={onAddChoice} />
                      ) : (
                        <ReadOnlyValue text={r.summary.find((s) => s.fieldId === c.fieldId)?.display} />
                      )}
                    </td>
                  );
                })}
                <td className="px-2 whitespace-nowrap">
                  <ProgressMini pct={r.progress.pct} done={r.progress.done} applicable={r.progress.applicable} />
                </td>
                <td className="pr-4 pl-2 whitespace-nowrap text-muted-foreground tabular-nums" title={formatInstant(r.updatedAt, timeZone)}>
                  {formatRelative(r.updatedAt, now, timeZone)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function ReadOnlyValue({ text }: { text: string | undefined }) {
  return text ? (
    <span className="block truncate" title={text}>
      {text}
    </span>
  ) : (
    <span className="text-muted-foreground/60" aria-label="empty">
      —
    </span>
  );
}

/** Wraps a save so the cell shows a spinner while it runs. */
function useSaving(): [boolean, (p: Promise<boolean>) => Promise<boolean>] {
  const [saving, setSaving] = useState(false);
  async function run(p: Promise<boolean>) {
    setSaving(true);
    try {
      return await p;
    } finally {
      setSaving(false);
    }
  }
  return [saving, run];
}

function NameCell({ row, onSave }: { row: ProjectListRow; onSave: SaveRow }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(row.name);
  const [saving, run] = useSaving();
  const input = useRef<HTMLInputElement>(null);
  const done = useRef(false);

  useEffect(() => {
    if (editing) {
      input.current?.focus();
      input.current?.select();
    }
  }, [editing]);

  async function commit() {
    if (done.current) return;
    done.current = true;
    const name = draft.trim();
    setEditing(false);
    if (!name || name === row.name) {
      setDraft(row.name);
      return;
    }
    const ok = await run(onSave(row.id, { name }));
    if (!ok) setDraft(row.name);
  }

  if (editing) {
    return (
      <input
        ref={input}
        value={draft}
        maxLength={500}
        aria-label={`Name of ${row.code}`}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => void commit()}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") {
            e.preventDefault();
            void commit();
          } else if (e.key === "Escape") {
            e.preventDefault();
            done.current = true;
            setDraft(row.name);
            setEditing(false);
          }
        }}
        className="h-6 min-w-0 flex-1 rounded border bg-background px-1 text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
      />
    );
  }
  return (
    <button
      type="button"
      title={`${row.name} (click to rename)`}
      aria-label={`Name: ${row.name}. Rename`}
      onClick={() => {
        done.current = false;
        setDraft(row.name);
        setEditing(true);
      }}
      className={cn(CELL_BUTTON, "w-auto max-w-full flex-1")}
    >
      <span className={cn("truncate", saving && "opacity-60")}>{saving ? draft : row.name}</span>
      {saving ? <Loader2 className="size-3 shrink-0 animate-spin text-muted-foreground" aria-label="Saving" /> : null}
    </button>
  );
}

function StatusCell({ row, onSave }: { row: ProjectListRow; onSave: SaveRow }) {
  const [open, setOpen] = useState(false);
  const [saving, run] = useSaving();
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={`Status: ${row.statusLabel}. Change`} className={cn(CELL_BUTTON, "w-auto")}>
          <StatusPill status={row.status} className={cn(saving && "opacity-60")} />
          {saving ? (
            <Loader2 className="size-3 animate-spin text-muted-foreground" aria-label="Saving" />
          ) : (
            <ChevronsUpDown className="size-3 text-muted-foreground opacity-0 group-hover:opacity-100" aria-hidden />
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-44 p-1">
        <div role="listbox" aria-label={`Status of ${row.code}`} className="flex flex-col">
          {PROJECT_STATUSES.map((s) => (
            <button
              key={s}
              type="button"
              role="option"
              aria-selected={row.status === s}
              onClick={() => {
                setOpen(false);
                if (s !== row.status) void run(onSave(row.id, { status: s }));
              }}
              className="flex h-8 items-center gap-2 rounded px-2 text-left outline-none hover:bg-accent focus-visible:bg-accent"
            >
              <Check className={cn("size-3.5", row.status === s ? "opacity-100" : "opacity-0")} aria-hidden />
              <StatusPill status={s} />
            </button>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function FieldCell({
  row,
  column,
  field,
  today,
  onSave,
  onAddChoice,
}: {
  row: ProjectListRow;
  column: SummaryColumn;
  field: ProjectField;
  today: Ymd;
  onSave: SaveRow;
  onAddChoice: AddChoice;
}) {
  const [open, setOpen] = useState(false);
  const [saving, run] = useSaving();
  const display = row.summary.find((s) => s.fieldId === field.id)?.display;
  const value = row.values?.[field.id] ?? null;
  const choiceField = field.fieldType === "DROPDOWN" || field.fieldType === "MULTIPLE";

  function save(v: Value | null, close = true) {
    if (close) setOpen(false);
    void run(onSave(row.id, { details: { [field.id]: v } }));
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`${column.label}: ${display || "empty"}. Edit`}
          title={display || undefined}
          className={cn(CELL_BUTTON, column.numeric && "justify-end")}
        >
          {display ? (
            <span className={cn("truncate", saving && "opacity-60")}>{display}</span>
          ) : (
            <span className="text-muted-foreground/60">—</span>
          )}
          {saving ? <Loader2 className="size-3 shrink-0 animate-spin text-muted-foreground" aria-label="Saving" /> : null}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className={cn("p-0", choiceField ? "w-64" : "w-72 p-3")}>
        {choiceField ? (
          <ChoicePicker field={field} value={value} onSave={save} onAddChoice={onAddChoice} />
        ) : (
          <div className="space-y-2">
            <p className="text-xs font-medium text-muted-foreground">
              {column.label} · <span className="font-mono">{row.code}</span>
            </p>
            <ValueEditor
              def={{ fieldType: field.fieldType, choices: field.choices ?? [], config: field.config ?? {} }}
              value={value}
              today={today}
              onCommit={(v) => save(v)}
              label={column.label}
              autoFocus
              compact
            />
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** Searchable single / multiple choice with "Add 'X'" for a new option (added to the field for every project). */
function ChoicePicker({
  field,
  value,
  onSave,
  onAddChoice,
}: {
  field: ProjectField;
  value: Value | null;
  onSave: (v: Value | null, close?: boolean) => void;
  onAddChoice: AddChoice;
}) {
  const multiple = field.fieldType === "MULTIPLE";
  const [query, setQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const [extra, setExtra] = useState<Choice[]>([]);
  const all = [...(field.choices ?? []), ...extra.filter((e) => !(field.choices ?? []).some((c) => c.id === e.id))];
  const initial: string[] = value ? ("choiceId" in value ? [value.choiceId] : "choiceIds" in value ? value.choiceIds : []) : [];
  const [selected, setSelected] = useState(initial);
  const visible = all.filter((c) => !c.archived || selected.includes(c.id));
  const q = query.trim();
  const exact = visible.some((c) => c.label.toLowerCase() === q.toLowerCase());

  function pick(choiceId: string) {
    if (multiple) {
      const next = selected.includes(choiceId) ? selected.filter((x) => x !== choiceId) : [...selected, choiceId];
      setSelected(next);
      onSave(next.length ? { choiceIds: next } : null, false);
    } else {
      onSave(selected[0] === choiceId ? null : { choiceId });
    }
  }

  async function add() {
    if (!q || adding) return;
    setAdding(true);
    const c = await onAddChoice(field.id, q);
    setAdding(false);
    if (!c) return;
    setExtra((e) => [...e, c]);
    setQuery("");
    if (multiple) {
      const next = [...selected, c.id];
      setSelected(next);
      onSave({ choiceIds: next }, false);
    } else onSave({ choiceId: c.id });
  }

  return (
    <Command>
      <CommandInput value={query} onValueChange={setQuery} placeholder={`Search or add ${field.label.toLowerCase()}…`} />
      <CommandList>
        <CommandEmpty>{q ? "No match." : "No options yet."}</CommandEmpty>
        <CommandGroup>
          {visible.map((c) => (
            <CommandItem key={c.id} value={`${c.label} ${c.id}`} onSelect={() => pick(c.id)}>
              <Check className={cn("size-4", selected.includes(c.id) ? "opacity-100" : "opacity-0")} aria-hidden />
              {c.label}
              {c.archived ? <span className="text-xs text-muted-foreground">(retired)</span> : null}
            </CommandItem>
          ))}
          {q && !exact ? (
            <CommandItem value={`__add__ ${q}`} onSelect={() => void add()} disabled={adding}>
              {adding ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Plus className="size-4" aria-hidden />}
              Add &ldquo;{q}&rdquo;
            </CommandItem>
          ) : null}
        </CommandGroup>
      </CommandList>
      {selected.length ? (
        <div className="border-t p-1">
          <Button
            size="sm"
            variant="ghost"
            className="h-7 w-full justify-start text-muted-foreground"
            onClick={() => {
              setSelected([]);
              onSave(null);
            }}
          >
            <X aria-hidden /> Clear
          </Button>
        </div>
      ) : null}
    </Command>
  );
}
