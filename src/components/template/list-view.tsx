"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Archive, Copy, CornerDownRight, MoreHorizontal, PanelRight, Search, Workflow, X } from "lucide-react";
import { FIELD_TYPE_META } from "@/domain/fieldTypes";
import { FIELD_TYPES, type FieldType, type FlowEdge } from "@/domain/types";
import type { MilestoneRow } from "@/server/queries";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/common/empty-state";
import { ChoicesPreview, InlineName, Kbd, ROW_CLASS, ROW_SELECTED_CLASS, Td, Th, TypeSelect } from "@/components/library/table-parts";
import { TypeChangeDialog, type TypeChangeEffectProps } from "@/components/library/type-change";
import type { DefPatch } from "@/components/library/definition-editor";

type Row = MilestoneRow;

function matches(r: Row, q: string): boolean {
  if (!q) return true;
  const hay = [r.name, r.description, ...r.choices.filter((c) => !c.archived).map((c) => c.label)].join("\n").toLowerCase();
  return q
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((w) => hay.includes(w));
}

/** The unit of a Number milestone, shown where other types show their choices. */
function settingsLine(row: Row): string | null {
  return row.fieldType === "NUMBER" && row.config?.unit ? String(row.config.unit) : null;
}

type Editing = { id: string; field: "name" | "description" } | null;

/**
 * Template Flow, List view: the milestones (events) of the template in flow order with their properties, edited in
 * place like a project-plan grid. Click a name or a description to edit it; pick a field type from its cell; the
 * row opens the same details panel as the flowchart for choices, settings and arrows.
 */
export function TemplateListView({
  rows,
  edges,
  selectedId,
  onSelect,
  onSave,
  onShowInFlow,
  onInsertAfter,
  onDuplicate,
  onArchive,
  onNew,
}: {
  rows: Row[];
  edges: FlowEdge[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onSave: (row: Row, patch: DefPatch) => void;
  onShowInFlow: (id: string) => void;
  onInsertAfter: (id: string) => void;
  onDuplicate: (id: string) => void;
  onArchive: (id: string) => void;
  onNew: () => void;
}) {
  const [query, setQuery] = useState("");
  const [editing, setEditing] = useState<Editing>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [typeChange, setTypeChange] = useState<{ row: Row; to: FieldType } | null>(null);
  const rowEls = useRef(new Map<string, HTMLTableRowElement>());
  const searchRef = useRef<HTMLInputElement>(null);

  const q = query.trim();
  const visible = useMemo(() => rows.filter((r) => matches(r, q)), [rows, q]);
  const rowsById = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);
  const links = useMemo(() => {
    const before = new Map<string, string[]>();
    const after = new Map<string, string[]>();
    for (const e of edges) {
      if (!rowsById.has(e.from) || !rowsById.has(e.to)) continue;
      before.set(e.to, [...(before.get(e.to) ?? []), e.from]);
      after.set(e.from, [...(after.get(e.from) ?? []), e.to]);
    }
    const bySeq = (a: string, b: string) => (rowsById.get(a)?.seq ?? 0) - (rowsById.get(b)?.seq ?? 0);
    for (const l of [...before.values(), ...after.values()]) l.sort(bySeq);
    return { before, after };
  }, [edges, rowsById]);

  const focusRow = useCallback((id: string) => {
    setFocusId(id);
    requestAnimationFrame(() => {
      const el = rowEls.current.get(id);
      el?.focus({ preventScroll: true });
      el?.scrollIntoView({ block: "nearest" });
    });
  }, []);

  function step(delta: number, fromId: string) {
    const i = visible.findIndex((r) => r.id === fromId);
    const next = visible[Math.max(0, Math.min(visible.length - 1, i + delta))];
    if (!next) return;
    focusRow(next.id);
    if (selectedId) onSelect(next.id);
  }

  function onRowKeyDown(e: React.KeyboardEvent<HTMLTableRowElement>, row: Row) {
    if (e.target !== e.currentTarget || e.metaKey || e.ctrlKey || e.altKey) return;
    switch (e.key) {
      case "ArrowDown":
      case "j":
        e.preventDefault();
        step(1, row.id);
        break;
      case "ArrowUp":
      case "k":
        e.preventDefault();
        step(-1, row.id);
        break;
      case "Enter":
      case "F2":
        e.preventDefault();
        setEditing({ id: row.id, field: "name" });
        break;
      case " ":
      case "o":
        e.preventDefault();
        onSelect(row.id);
        break;
      case "Delete":
      case "Backspace":
        e.preventDefault();
        onArchive(row.id);
        break;
    }
  }

  function nameTaken(name: string, exceptId: string): string | null {
    const n = name.trim().toLowerCase();
    const other = rows.find((r) => r.id !== exceptId && r.name.trim().toLowerCase() === n);
    return other ? `There is already a milestone called “${other.name}”${other.seq ? ` (#${other.seq})` : ""}.` : null;
  }

  const typeEffect: TypeChangeEffectProps | null = typeChange
    ? {
        from: typeChange.row.fieldType,
        to: typeChange.to,
        kind: "milestone",
        usedIn: typeChange.row.usedIn,
        choiceCount: typeChange.row.choices.filter((c) => !c.archived).length,
      }
    : null;
  const tabStopId = focusId && visible.some((r) => r.id === focusId) ? focusId : (selectedId ?? visible[0]?.id);

  const nameOf = (id: string) => {
    const r = rowsById.get(id);
    return r ? `${r.seq !== null ? `#${r.seq} ` : ""}${r.name}` : "?";
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b px-4 py-2">
        <div className="relative w-80 max-w-full">
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            ref={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                if (query) setQuery("");
                else e.currentTarget.blur();
              } else if ((e.key === "ArrowDown" || e.key === "Enter") && visible[0]) {
                e.preventDefault();
                focusRow(visible[0].id);
              }
            }}
            placeholder="Search names, choices, descriptions"
            aria-label="Search milestones"
            className="h-8 pr-8 pl-8 text-[13px]"
          />
          {query ? (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setQuery("")}
              className="absolute top-1/2 right-1.5 flex size-5 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:bg-muted"
            >
              <X className="size-3.5" />
            </button>
          ) : null}
        </div>
        <span className="text-xs text-muted-foreground tabular-nums" aria-live="polite">
          {q ? `${visible.length} of ${rows.length} milestones` : `${rows.length} milestones`}
        </span>
        <span className="ml-auto hidden text-xs text-muted-foreground lg:inline">
          Click a name or description to edit · <Kbd>Enter</Kbd> rename · <Kbd>O</Kbd> details
        </span>
      </div>

      <div className="@container relative min-h-0 flex-1 overflow-auto">
        {visible.length === 0 ? (
          rows.length === 0 ? (
            <EmptyState
              title="The template has no milestones"
              action={
                <Button size="sm" onClick={onNew}>
                  Add the first milestone
                </Button>
              }
            >
              Milestones are the steps every new project copies.
            </EmptyState>
          ) : (
            <EmptyState
              title="No milestones match"
              action={
                <Button variant="outline" size="sm" onClick={() => setQuery("")}>
                  Clear search
                </Button>
              }
            >
              Nothing matches “{q}”.
            </EmptyState>
          )
        ) : (
          <table className="w-full table-fixed border-separate border-spacing-0 text-[13px]" aria-label="Template milestones">
            <caption className="sr-only">
              Template milestones in flow order with their properties. Select a row and press Enter to rename, O to open details.
            </caption>
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                <Th className="w-11 pr-2 text-right">#</Th>
                <Th className="w-[18%]">Name</Th>
                <Th className="w-36">Field type</Th>
                <Th className="w-[15rem] @max-[48rem]:hidden">Choices / unit</Th>
                <Th className="@max-[60rem]:hidden">Description</Th>
                <Th className="w-[12%] @max-[72rem]:hidden">Comes after</Th>
                <Th className="w-[12%] @max-[72rem]:hidden">Leads to</Th>
                <Th className="w-24 @max-[56rem]:hidden">Used in</Th>
                <Th className="w-10">
                  <span className="sr-only">Actions</span>
                </Th>
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => (
                <ListRow
                  key={row.id}
                  row={row}
                  before={links.before.get(row.id) ?? []}
                  after={links.after.get(row.id) ?? []}
                  nameOf={nameOf}
                  selected={row.id === selectedId}
                  editing={editing?.id === row.id ? editing.field : null}
                  tabStop={row.id === tabStopId}
                  register={(el) => {
                    if (el) rowEls.current.set(row.id, el);
                    else rowEls.current.delete(row.id);
                  }}
                  onFocus={() => setFocusId(row.id)}
                  onClick={() => {
                    setFocusId(row.id);
                    onSelect(row.id);
                  }}
                  onKeyDown={(e) => onRowKeyDown(e, row)}
                  onStartEdit={(field) => {
                    setFocusId(row.id);
                    setEditing({ id: row.id, field });
                  }}
                  onCommit={(field, value) => {
                    if (field === "name") {
                      const taken = nameTaken(value, row.id);
                      if (taken) return void toast.error(taken);
                    }
                    onSave(row, field === "name" ? { name: value } : { description: value });
                  }}
                  onDone={(how) => {
                    setEditing(null);
                    if (how !== "blur") focusRow(row.id);
                  }}
                  onPickType={(to) => setTypeChange({ row, to })}
                  onOpen={(id) => {
                    onSelect(id);
                    focusRow(id);
                  }}
                  onShowInFlow={() => onShowInFlow(row.id)}
                  onInsertAfter={() => onInsertAfter(row.id)}
                  onDuplicate={() => onDuplicate(row.id)}
                  onArchive={() => onArchive(row.id)}
                />
              ))}
            </tbody>
          </table>
        )}
      </div>

      <TypeChangeDialog
        open={typeChange !== null}
        onOpenChange={(o) => {
          if (!o) setTypeChange(null);
        }}
        name={typeChange?.row.name ?? ""}
        effect={typeEffect}
        onConfirm={() => {
          if (typeChange) onSave(typeChange.row, { fieldType: typeChange.to });
        }}
      />
    </div>
  );
}

/** Description cell: click to edit, Enter saves, Escape cancels; empty is allowed. */
function InlineText({
  value,
  editing,
  label,
  onStartEdit,
  onCommit,
  onDone,
}: {
  value: string;
  editing: boolean;
  label: string;
  onStartEdit: () => void;
  onCommit: (v: string) => void;
  onDone: (how: "enter" | "escape" | "blur") => void;
}) {
  const finished = useRef(false);
  const [draft, setDraft] = useState(value);
  const [wasEditing, setWasEditing] = useState(editing);
  if (editing !== wasEditing) {
    setWasEditing(editing);
    if (editing) setDraft(value);
  }
  if (editing) {
    const finish = (how: "enter" | "escape" | "blur") => {
      if (finished.current) return;
      finished.current = true;
      const t = draft.trim();
      if (how !== "escape" && t !== value.trim()) onCommit(t);
      onDone(how);
    };
    return (
      <input
        autoFocus
        value={draft}
        maxLength={2000}
        aria-label={`Description of ${label}`}
        onFocus={() => {
          finished.current = false;
        }}
        onChange={(e) => setDraft(e.target.value)}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter") {
            e.preventDefault();
            finish("enter");
          } else if (e.key === "Escape") {
            e.preventDefault();
            finish("escape");
          }
        }}
        onBlur={() => finish("blur")}
        className="h-6 w-full min-w-0 rounded-md border border-ring bg-background px-1.5 text-[13px] outline-none ring-2 ring-ring/30"
      />
    );
  }
  return (
    <button
      type="button"
      tabIndex={-1}
      title={value ? `${value}\nClick to edit` : "Click to add a description"}
      onClick={(e) => {
        e.stopPropagation();
        onStartEdit();
      }}
      className="block w-full max-w-full cursor-text truncate rounded-sm text-left text-muted-foreground decoration-muted-foreground/60 decoration-dotted underline-offset-4 hover:underline"
    >
      {value || <span className="text-muted-foreground/40">Add a description</span>}
    </button>
  );
}

function LinkList({ ids, nameOf, onOpen, label }: { ids: string[]; nameOf: (id: string) => string; onOpen: (id: string) => void; label: string }) {
  if (ids.length === 0) return <span className="text-xs text-muted-foreground/50">{label}</span>;
  return (
    <span className="flex min-w-0 flex-wrap gap-x-1.5 overflow-hidden text-xs" title={ids.map(nameOf).join("\n")}>
      {ids.map((id, i) => (
        <button
          key={id}
          type="button"
          tabIndex={-1}
          onClick={(e) => {
            e.stopPropagation();
            onOpen(id);
          }}
          className="max-w-full truncate text-left text-muted-foreground hover:text-foreground hover:underline"
        >
          {nameOf(id)}
          {i < ids.length - 1 ? "," : ""}
        </button>
      ))}
    </span>
  );
}

function ListRow({
  row,
  before,
  after,
  nameOf,
  selected,
  editing,
  tabStop,
  register,
  onFocus,
  onClick,
  onKeyDown,
  onStartEdit,
  onCommit,
  onDone,
  onPickType,
  onOpen,
  onShowInFlow,
  onInsertAfter,
  onDuplicate,
  onArchive,
}: {
  row: Row;
  before: string[];
  after: string[];
  nameOf: (id: string) => string;
  selected: boolean;
  editing: "name" | "description" | null;
  tabStop: boolean;
  register: (el: HTMLTableRowElement | null) => void;
  onFocus: () => void;
  onClick: () => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLTableRowElement>) => void;
  onStartEdit: (field: "name" | "description") => void;
  onCommit: (field: "name" | "description", value: string) => void;
  onDone: (how: "enter" | "escape" | "blur") => void;
  onPickType: (to: FieldType) => void;
  onOpen: (id: string) => void;
  onShowInFlow: () => void;
  onInsertAfter: () => void;
  onDuplicate: () => void;
  onArchive: () => void;
}) {
  const unit = settingsLine(row);
  return (
    <tr
      ref={register}
      tabIndex={tabStop ? 0 : -1}
      aria-current={selected ? "true" : undefined}
      data-milestone-id={row.id}
      onFocus={(e) => {
        if (e.target === e.currentTarget) onFocus();
      }}
      onClick={onClick}
      onKeyDown={onKeyDown}
      className={cn(ROW_CLASS, selected && ROW_SELECTED_CLASS)}
    >
      <Td className="pr-2 text-right text-muted-foreground tabular-nums">{row.seq ?? "–"}</Td>
      <Td>
        <InlineName
          value={row.name}
          label={row.name}
          editing={editing === "name"}
          onStartEdit={() => onStartEdit("name")}
          onCommit={(v) => onCommit("name", v)}
          onDone={onDone}
        />
      </Td>
      <Td className="px-1" stop>
        <TypeSelect value={row.fieldType} types={FIELD_TYPES} label={row.name} onPick={onPickType} />
      </Td>
      <Td className="@max-[48rem]:hidden">
        {FIELD_TYPE_META[row.fieldType]?.hasChoices ? (
          <ChoicesPreview fieldType={row.fieldType} choices={row.choices} withStates />
        ) : unit ? (
          <span className="text-xs text-muted-foreground">{unit}</span>
        ) : (
          <span className="text-muted-foreground/50">—</span>
        )}
      </Td>
      <Td className="@max-[60rem]:hidden">
        <InlineText
          value={row.description}
          label={row.name}
          editing={editing === "description"}
          onStartEdit={() => onStartEdit("description")}
          onCommit={(v) => onCommit("description", v)}
          onDone={onDone}
        />
      </Td>
      <Td className="@max-[72rem]:hidden">
        <LinkList ids={before} nameOf={nameOf} onOpen={onOpen} label="Start" />
      </Td>
      <Td className="@max-[72rem]:hidden">
        <LinkList ids={after} nameOf={nameOf} onOpen={onOpen} label="End" />
      </Td>
      <Td className="text-muted-foreground tabular-nums @max-[56rem]:hidden">
        {row.usedIn > 0 ? `${row.usedIn} project${row.usedIn === 1 ? "" : "s"}` : <span className="text-muted-foreground/50">—</span>}
      </Td>
      <Td className="px-1" stop>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              tabIndex={-1}
              className="size-7 text-muted-foreground opacity-60 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100"
              aria-label={`Actions for ${row.name}`}
            >
              <MoreHorizontal className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuItem onSelect={() => onOpen(row.id)}>
              <PanelRight /> Open details
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onShowInFlow}>
              <Workflow /> Show in flowchart
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onInsertAfter}>
              <CornerDownRight /> Insert milestone after
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={onDuplicate}>
              <Copy /> Duplicate
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={onArchive}>
              <Archive /> Archive…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </Td>
    </tr>
  );
}
