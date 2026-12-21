"use client";

/**
 * Bucket (project) picker of the Tasks screen: type to search by code, name or customer. Every project that is not
 * archived is listed, closed and on-hold ones too (their status shows beside them), because a closed project can still
 * have tasks to do. Active projects come first, then the rest, each by code.
 */
import { useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import type { GanttProjectDTO } from "@/server/queries";
import { cn } from "@/lib/utils";
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { StatusPill } from "@/components/projects/status-pill";

const byCode = (a: GanttProjectDTO, b: GanttProjectDTO) => a.code.localeCompare(b.code, "en-GB", { numeric: true, sensitivity: "base" });

export function ProjectPicker(props: {
  projects: readonly GanttProjectDTO[];
  value: string | null;
  onPick: (projectId: string) => void;
  /** Accessible name of the button. */
  label: string;
  /** What the button shows (default: the code and name of the chosen project). */
  children?: React.ReactNode;
  className?: string;
  /** The button looks like a form field (dialog) rather than a plain grid cell. */
  field?: boolean;
  align?: "start" | "end";
}) {
  const [open, setOpen] = useState(false);
  const chosen = props.projects.find((p) => p.id === props.value);
  const active = props.projects.filter((p) => p.status === "ACTIVE").sort(byCode);
  const others = props.projects.filter((p) => p.status !== "ACTIVE").sort(byCode);
  const item = (p: GanttProjectDTO) => (
    <CommandItem
      key={p.id}
      value={`${p.code} ${p.name} ${p.customer ?? ""} ${p.id}`}
      onSelect={() => {
        setOpen(false);
        if (p.id !== props.value) props.onPick(p.id);
      }}
      className="gap-2 text-[13px]"
    >
      <Check className={cn("size-3.5 shrink-0", p.id === props.value ? "opacity-100" : "opacity-0")} aria-hidden />
      <span className="min-w-0 flex-1 truncate">
        <span className="font-medium">{p.code}</span> · {p.name}
        {p.customer ? <span className="text-muted-foreground"> · {p.customer}</span> : null}
      </span>
      {p.status !== "ACTIVE" ? <StatusPill status={p.status} className="shrink-0" /> : null}
    </CommandItem>
  );
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={props.label}
          title={chosen ? `${chosen.code} · ${chosen.name}` : undefined}
          className={cn(
            "flex min-w-0 items-center gap-1 text-left outline-none",
            props.field
              ? "h-8 w-full rounded-md border bg-transparent px-3 text-sm shadow-xs focus-visible:ring-[3px] focus-visible:ring-ring/50"
              : "h-full w-full px-2 hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-inset",
            props.className,
          )}
        >
          <span className="min-w-0 flex-1 truncate">
            {props.children ?? (chosen ? `${chosen.code} · ${chosen.name}` : <span className="text-muted-foreground">Bucket</span>)}
          </span>
          {props.field ? <ChevronDown className="size-4 shrink-0 opacity-50" aria-hidden /> : null}
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-96 max-w-[calc(100vw-2rem)] p-0" align={props.align ?? "start"}>
        <Command>
          <CommandInput placeholder="Search projects by code, name or customer…" aria-label="Search projects" />
          <CommandList className="max-h-80">
            <CommandEmpty>No project matches.</CommandEmpty>
            {active.length ? <CommandGroup heading="Active">{active.map(item)}</CommandGroup> : null}
            {others.length ? <CommandGroup heading="On hold, closed and other">{others.map(item)}</CommandGroup> : null}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
