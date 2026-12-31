"use client";

/**
 * Filters and sorts of the Tasks screen, the way Notion does them: a button per filter ("Due: before 5 Jan 2027") that
 * opens its condition and value, "Filter" to add one on any field, and "Sort" with one or more fields in order.
 */
import { useState } from "react";
import { DndContext, KeyboardSensor, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { ArrowDown, ArrowUp, ArrowUpDown, Check, ChevronDown, GripVertical, ListFilter, Plus, Trash2, X } from "lucide-react";
import { formatYmd, isValidYmd } from "@/domain/dates";
import type { Ymd } from "@/domain/types";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { DateField } from "@/components/fields/value-editor";
import {
  DATE_PERIODS,
  DATE_PRESETS,
  describeFilter,
  fieldDef,
  isActive,
  isPinned,
  opsOf,
  resolveDay,
  sortHint,
  TASK_FIELDS,
  valueShape,
  withOp,
  type FieldKey,
  type FilterOp,
  type Match,
  type Option,
  type SortDir,
  type TaskFilter,
  type TaskSort,
} from "./task-fields";

const menuLabel = (key: FieldKey) => fieldDef(key).menuLabel ?? fieldDef(key).label;

const PILL =
  "inline-flex h-7 max-w-72 items-center gap-1 rounded-full border px-2.5 text-xs transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none";
const PILL_ON = "border-foreground/25 bg-accent text-accent-foreground";
const PILL_OFF = "text-muted-foreground hover:bg-accent/60 hover:text-foreground";

/** A type-to-search list of fields. */
function FieldList({ exclude = [], onPick }: { exclude?: readonly FieldKey[]; onPick: (key: FieldKey) => void }) {
  return (
    <Command>
      <CommandInput placeholder="Search fields…" aria-label="Search fields" />
      <CommandList className="max-h-80">
        <CommandEmpty>No field matches.</CommandEmpty>
        <CommandGroup>
          {TASK_FIELDS.filter((f) => !exclude.includes(f.key)).map((f) => (
            <CommandItem key={f.key} value={menuLabel(f.key)} onSelect={() => onPick(f.key)} className="text-[13px]">
              {menuLabel(f.key)}
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </Command>
  );
}

// ---------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------

export interface FilterBarProps {
  filters: readonly TaskFilter[];
  match: Match;
  today: Ymd;
  /** The filter whose form is open. */
  openId: string | null;
  onOpenId: (id: string | null) => void;
  optionsFor: (field: FieldKey) => Option[];
  onChange: (f: TaskFilter) => void;
  onRemove: (id: string) => void;
  onAdd: (field: FieldKey) => void;
  onMatch: (m: Match) => void;
}

export function FilterBar(props: FilterBarProps) {
  const [adding, setAdding] = useState(false);
  const active = props.filters.filter(isActive).length;
  return (
    <>
      {active > 1 ? (
        <Select value={props.match} onValueChange={(v) => props.onMatch(v as Match)}>
          <SelectTrigger size="sm" className="h-7 rounded-full px-2.5 text-xs" aria-label="Tasks must match">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Match all filters</SelectItem>
            <SelectItem value="any">Match any filter</SelectItem>
          </SelectContent>
        </Select>
      ) : null}
      {props.filters.map((f) => (
        <FilterPill
          key={f.id}
          filter={f}
          today={props.today}
          options={props.optionsFor(f.field)}
          open={props.openId === f.id}
          onOpenChange={(o) => props.onOpenId(o ? f.id : null)}
          onChange={props.onChange}
          onRemove={() => props.onRemove(f.id)}
        />
      ))}
      <Popover open={adding} onOpenChange={setAdding}>
        <PopoverTrigger asChild>
          <button type="button" className={cn(PILL, PILL_OFF, "border-dashed")} title="Filter by any field">
            <ListFilter className="size-3" aria-hidden /> Filter
          </button>
        </PopoverTrigger>
        {/* The new filter's form opens next: focus must not go back to this button (that would close it). */}
        <PopoverContent className="w-60 p-0" align="start" onCloseAutoFocus={(e) => e.preventDefault()}>
          <FieldList
            onPick={(key) => {
              setAdding(false);
              props.onAdd(key);
            }}
          />
        </PopoverContent>
      </Popover>
    </>
  );
}

function FilterPill({
  filter: f,
  today,
  options,
  open,
  onOpenChange,
  onChange,
  onRemove,
}: {
  filter: TaskFilter;
  today: Ymd;
  options: Option[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onChange: (f: TaskFilter) => void;
  onRemove: () => void;
}) {
  const label = fieldDef(f.field).label;
  const says = describeFilter(f, options);
  const on = says !== null;
  const pinned = isPinned(f);
  // A pinned filter stays on the bar, so its X clears it; the others go away.
  const cross = on || !pinned;
  return (
    <div className="inline-flex max-w-full items-center">
      <Popover open={open} onOpenChange={onOpenChange}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={`${label} filter: ${says ?? "all"}`}
            className={cn(PILL, on ? PILL_ON : PILL_OFF, cross && "rounded-r-none border-r-0 pr-1.5")}
          >
            <span className="shrink-0">{label}{on ? ":" : ""}</span>
            {on ? <span className="truncate font-medium">{says}</span> : null}
            <ChevronDown className="size-3 shrink-0 opacity-60" aria-hidden />
          </button>
        </PopoverTrigger>
        <PopoverContent className="w-72 gap-2 p-2" align="start">
          <div className="flex items-center gap-1.5 pl-1 text-xs">
            <span className="truncate text-muted-foreground">{label}</span>
            <Select value={f.op} onValueChange={(v) => onChange(withOp(f, v as FilterOp))}>
              <SelectTrigger size="sm" className="h-6 gap-1 border-0 px-1.5 text-xs font-medium shadow-none" aria-label={`Condition of the ${label} filter`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {opsOf(f.field).map((o) => (
                  <SelectItem key={o.op} value={o.op} className="text-[13px]">
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {pinned ? null : (
              <Button variant="ghost" size="icon" className="ml-auto size-6 text-muted-foreground" onClick={onRemove} aria-label={`Delete the ${label} filter`} title="Delete filter">
                <Trash2 className="size-3.5" aria-hidden />
              </Button>
            )}
          </div>
          <FilterValue filter={f} today={today} options={options} onValue={(value) => onChange({ ...f, value })} onDone={() => onOpenChange(false)} />
        </PopoverContent>
      </Popover>
      {cross ? (
        <button
          type="button"
          onClick={() => (pinned ? onChange({ ...f, value: [], op: "is" }) : onRemove())}
          aria-label={pinned ? `Clear the ${label} filter` : `Remove the ${label} filter`}
          className={cn(
            "inline-flex h-7 items-center rounded-r-full border border-l-0 pr-2 pl-1 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none",
            on ? PILL_ON : PILL_OFF,
          )}
        >
          <X className="size-3" aria-hidden />
        </button>
      ) : null}
    </div>
  );
}

const CUSTOM = "~date";

/** A day: one that moves with today, or a date. */
function DayValue({ value, today, label, onValue }: { value: string; today: Ymd; label: string; onValue: (v: string) => void }) {
  const preset = Object.hasOwn(DATE_PRESETS, value) ? value : CUSTOM;
  const day = resolveDay(value, today);
  return (
    <div className="space-y-1.5">
      <Select value={preset} onValueChange={(v) => onValue(v === CUSTOM ? "" : v)}>
        <SelectTrigger size="sm" className="h-8 w-full text-[13px]" aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={CUSTOM}>Exact date</SelectItem>
          {Object.entries(DATE_PRESETS).map(([k, p]) => (
            <SelectItem key={k} value={k}>
              {p.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {preset === CUSTOM ? (
        <DateField ariaLabel={`${label}: date`} value={isValidYmd(value) ? value : undefined} today={today} onCommit={(d) => onValue(d ?? "")} placeholder="e.g. 15/1, 15 Jan, +2w" />
      ) : day ? (
        <p className="px-1 text-xs text-muted-foreground">Now {formatYmd(day)}. It moves along day by day.</p>
      ) : null}
    </div>
  );
}

function FilterValue({
  filter: f,
  today,
  options,
  onValue,
  onDone,
}: {
  filter: TaskFilter;
  today: Ymd;
  options: Option[];
  onValue: (v: string[]) => void;
  onDone: () => void;
}) {
  const label = fieldDef(f.field).label;
  switch (valueShape(f.field, f.op)) {
    case "none":
      return null;
    case "list": {
      const toggle = (id: string) => onValue(f.value.includes(id) ? f.value.filter((x) => x !== id) : [...f.value, id]);
      return (
        <Command className="p-0">
          {options.length > 6 ? <CommandInput placeholder={`Search ${label.toLowerCase()}…`} aria-label={`Search ${label}`} /> : null}
          <CommandList className="max-h-72">
            <CommandEmpty>No match.</CommandEmpty>
            <CommandGroup className="p-0 pt-1">
              {options.map((o) => {
                const on = f.value.includes(o.id);
                return (
                  <CommandItem key={o.id || "~none"} value={`${o.label} ${o.id}`} onSelect={() => toggle(o.id)} className="text-[13px]">
                    <span aria-hidden className={cn("flex size-3.5 shrink-0 items-center justify-center rounded-[3px] border", on ? "border-primary bg-primary text-primary-foreground" : "border-input")}>
                      {on ? <Check className="size-3" /> : null}
                    </span>
                    <span className="truncate">{o.label}</span>
                    {on ? <span className="sr-only"> (selected)</span> : null}
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      );
    }
    case "period":
      return (
        <Select value={f.value[0] ?? ""} onValueChange={(v) => onValue([v])}>
          <SelectTrigger size="sm" className="h-8 w-full text-[13px]" aria-label={`Period of the ${label} filter`}>
            <SelectValue placeholder="Choose a period" />
          </SelectTrigger>
          <SelectContent>
            {Object.entries(DATE_PERIODS).map(([k, p]) => (
              <SelectItem key={k} value={k}>
                {p.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      );
    case "day":
      return <DayValue key={f.op} value={f.value[0] ?? ""} today={today} label={`${label} filter`} onValue={(v) => onValue(v ? [v] : [])} />;
    case "days":
      return (
        <div className="space-y-2">
          {(["From", "To"] as const).map((side, i) => (
            <div key={side}>
              <div className="mb-1 px-1 text-xs text-muted-foreground">{side}</div>
              <DayValue value={f.value[i] ?? ""} today={today} label={`${label} filter, ${side.toLowerCase()}`} onValue={(v) => onValue(i === 0 ? [v, f.value[1] ?? ""] : [f.value[0] ?? "", v])} />
            </div>
          ))}
        </div>
      );
    default: {
      const number = valueShape(f.field, f.op) === "number";
      return (
        <Input
          autoFocus
          value={f.value[0] ?? ""}
          onChange={(e) => onValue(e.target.value ? [e.target.value] : [])}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              onDone();
            }
          }}
          inputMode={number ? "decimal" : undefined}
          placeholder={number ? "Type a number…" : "Type a value…"}
          aria-label={`Value of the ${label} filter`}
          className="h-8"
        />
      );
    }
  }
}

// ---------------------------------------------------------------------------
// Sorts
// ---------------------------------------------------------------------------

export function SortButton({ sorts, onChange }: { sorts: readonly TaskSort[]; onChange: (s: TaskSort[]) => void }) {
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const used = sorts.map((s) => s.field);
  const picking = sorts.length === 0 || adding;
  const Arrow = sorts[0]?.dir === "desc" ? ArrowDown : ArrowUp;

  function onDragEnd(e: DragEndEvent) {
    const from = used.indexOf(e.active.id as FieldKey);
    const to = used.indexOf(e.over?.id as FieldKey);
    if (from >= 0 && to >= 0 && from !== to) onChange(arrayMove([...sorts], from, to));
  }

  return (
    <Popover
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        setAdding(false);
      }}
    >
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(PILL, sorts.length ? PILL_ON : cn(PILL_OFF, "border-dashed"))}
          aria-label={sorts.length ? `Sorted by ${sorts.map((s) => `${fieldDef(s.field).label} ${s.dir === "asc" ? "ascending" : "descending"}`).join(", then ")}` : "Sort"}
          title={sorts.length ? undefined : "Sort by any field"}
        >
          {sorts.length === 1 ? (
            <>
              <Arrow className="size-3" aria-hidden /> <span className="font-medium">{fieldDef(sorts[0].field).label}</span>
            </>
          ) : (
            <>
              <ArrowUpDown className="size-3" aria-hidden /> {sorts.length ? <span className="font-medium">{sorts.length} sorts</span> : "Sort"}
            </>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent className={cn(picking ? "w-60 p-0" : "w-96 max-w-[calc(100vw-2rem)] gap-2 p-2")} align="start">
        {picking ? (
          <FieldList
            exclude={used}
            onPick={(field) => {
              onChange([...sorts, { field, dir: "asc" }]);
              setAdding(false);
            }}
          />
        ) : (
          <>
            <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}>
              <SortableContext items={used} strategy={verticalListSortingStrategy}>
                <ul className="space-y-1.5" aria-label="Sorts, the first one first">
                  {sorts.map((s, i) => (
                    <SortRow
                      key={s.field}
                      sort={s}
                      used={used}
                      onChange={(next) => onChange(sorts.map((x, k) => (k === i ? next : x)))}
                      onRemove={() => onChange(sorts.filter((_, k) => k !== i))}
                    />
                  ))}
                </ul>
              </SortableContext>
            </DndContext>
            <div className="flex items-center gap-1">
              <Button variant="ghost" size="sm" className="h-7 text-xs text-muted-foreground" onClick={() => setAdding(true)} disabled={used.length >= TASK_FIELDS.length}>
                <Plus aria-hidden /> Add sort
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 text-xs text-muted-foreground"
                onClick={() => {
                  onChange([]);
                  setOpen(false);
                }}
              >
                <Trash2 aria-hidden /> Delete sort
              </Button>
            </div>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}

function SortRow({ sort, used, onChange, onRemove }: { sort: TaskSort; used: readonly FieldKey[]; onChange: (s: TaskSort) => void; onRemove: () => void }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: sort.field });
  const label = fieldDef(sort.field).label;
  return (
    <li ref={setNodeRef} style={{ transform: transform ? `translate3d(0, ${Math.round(transform.y)}px, 0)` : undefined, transition }} className={cn("flex items-center gap-1.5", isDragging && "relative z-10 opacity-80")}>
      <button type="button" {...attributes} {...listeners} aria-label={`Move the ${label} sort`} className="cursor-grab touch-none rounded p-0.5 text-muted-foreground hover:text-foreground">
        <GripVertical className="size-3.5" aria-hidden />
      </button>
      <Select value={sort.field} onValueChange={(v) => onChange({ ...sort, field: v as FieldKey })}>
        <SelectTrigger size="sm" className="h-8 min-w-0 flex-1 text-[13px]" aria-label="Sort by">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {TASK_FIELDS.filter((f) => f.key === sort.field || !used.includes(f.key)).map((f) => (
            <SelectItem key={f.key} value={f.key}>
              {f.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Select value={sort.dir} onValueChange={(v) => onChange({ ...sort, dir: v as SortDir })}>
        <SelectTrigger size="sm" className="h-8 w-40 text-[13px]" aria-label={`Direction of the ${label} sort`}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="asc">{sortHint(sort.field, "asc")}</SelectItem>
          <SelectItem value="desc">{sortHint(sort.field, "desc")}</SelectItem>
        </SelectContent>
      </Select>
      <Button variant="ghost" size="icon" className="size-7 shrink-0 text-muted-foreground" onClick={onRemove} aria-label={`Remove the ${label} sort`}>
        <X className="size-3.5" aria-hidden />
      </Button>
    </li>
  );
}
