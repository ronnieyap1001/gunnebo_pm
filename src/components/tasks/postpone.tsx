"use client";

/**
 * Postpone: puts a task's due date off and counts it. The button opens a small form: how long (or another date) and,
 * if the person likes, why. Every postponement is kept in the task's log. Typing over the due date instead is a
 * correction and is not counted.
 */
import { useState } from "react";
import { CalendarClock } from "lucide-react";
import { addDays, addMonths, daysBetween, formatYmd, weekStart } from "@/domain/dates";
import { POSTPONE_REASON_MAX, postponeBase, postponeBlocked } from "@/domain/gantt";
import type { Task, Ymd } from "@/domain/types";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { DateField } from "@/components/fields/value-editor";
import { ROLLED_UP_HINT } from "./board-model";

const STEPS: readonly { id: string; label: string; from: (d: Ymd) => Ymd }[] = [
  { id: "1d", label: "1 day", from: (d) => addDays(d, 1) },
  { id: "3d", label: "3 days", from: (d) => addDays(d, 3) },
  { id: "1w", label: "1 week", from: (d) => addDays(d, 7) },
  { id: "2w", label: "2 weeks", from: (d) => addDays(d, 14) },
  { id: "1m", label: "1 month", from: (d) => addMonths(d, 1) },
];
const DEFAULT_STEP = "1w";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
/** "Fri 8 Jan 2027": the weekday shows a date that falls in a weekend. */
function dayText(d: Ymd): string {
  return `${WEEKDAYS[daysBetween(weekStart(d), d)]} ${formatYmd(d)}`;
}

/** "Postponed once", "Postponed 3 times". */
export function postponedText(n: number): string {
  return n === 1 ? "Postponed once" : `Postponed ${n} times`;
}

export function PostponeButton(props: {
  task: Task;
  today: Ymd;
  /** Has subtasks: its due date comes from them. */
  summary: boolean;
  onPostpone: (target: Ymd, reason: string) => void;
  /** "icon": a small button in a grid cell. */
  variant?: "button" | "icon";
  className?: string;
}) {
  const t = props.task;
  const [open, setOpen] = useState(false);
  const blocked = props.summary ? `${ROLLED_UP_HINT}: postpone the subtasks.` : postponeBlocked(t);
  const icon = props.variant === "icon";
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        {icon ? (
          <button
            type="button"
            aria-label={`Postpone "${t.item}"`}
            title="Postpone the due date"
            onClick={(e) => e.stopPropagation()}
            className={cn("rounded p-1 text-muted-foreground outline-none hover:bg-background hover:text-foreground focus-visible:ring-2 focus-visible:ring-primary", props.className)}
          >
            <CalendarClock className="size-3.5" aria-hidden />
          </button>
        ) : (
          <Button variant="outline" size="sm" className={cn("h-7 text-xs", props.className)} disabled={blocked !== null} title={blocked ?? "Put the due date off; it is counted and kept in the log"}>
            <CalendarClock aria-hidden /> Postpone
          </Button>
        )}
      </PopoverTrigger>
      {/* In a grid cell, clicks and keys in the form must not reach the cell (it would open its own editor). */}
      <PopoverContent className="w-80" align={icon ? "end" : "start"} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
        {t.target && !blocked ? (
          <PostponeForm
            target={t.target}
            today={props.today}
            count={t.postponed}
            onSubmit={(to, reason) => {
              setOpen(false);
              props.onPostpone(to, reason);
            }}
          />
        ) : (
          <p className="text-sm text-muted-foreground">{blocked}</p>
        )}
      </PopoverContent>
    </Popover>
  );
}

function PostponeForm({ target, today, count, onSubmit }: { target: Ymd; today: Ymd; count: number; onSubmit: (to: Ymd, reason: string) => void }) {
  const [step, setStep] = useState<string | null>(DEFAULT_STEP);
  const [other, setOther] = useState<Ymd | undefined>(undefined);
  const [reason, setReason] = useState("");
  const base = postponeBase(target, today);
  const to = step ? (STEPS.find((s) => s.id === step)?.from(base) ?? null) : (other ?? null);
  const early = to !== null && to <= target;
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        // Portalled into the page, but still inside the parent's React tree.
        e.stopPropagation();
        if (to && !early) onSubmit(to, reason.trim());
      }}
    >
      <div className="text-xs text-muted-foreground">
        <span className="text-foreground">Due {dayText(target)}</span>
        {base !== target ? ", counted from today because it is late" : ""}
        {count ? ` · ${postponedText(count).toLowerCase()} so far` : ""}
      </div>
      <div role="radiogroup" aria-label="Postpone by" className="space-y-0.5">
        {STEPS.map((s) => (
          <button
            key={s.id}
            type="button"
            role="radio"
            aria-checked={step === s.id}
            onClick={() => {
              setStep(s.id);
              setOther(undefined);
            }}
            className={cn(
              "flex h-7 w-full items-center justify-between rounded-md px-2 text-[13px] outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
              step === s.id && "bg-accent font-medium",
            )}
          >
            <span>{s.label}</span>
            <span className="text-xs text-muted-foreground tabular-nums">{dayText(s.from(base))}</span>
          </button>
        ))}
      </div>
      <DateField
        label="Or another date"
        value={other}
        today={today}
        onCommit={(d) => {
          setOther(d);
          setStep(d ? null : DEFAULT_STEP);
        }}
        placeholder="e.g. 15/1, 15 Jan"
      />
      <Input
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        maxLength={POSTPONE_REASON_MAX}
        placeholder="Reason (optional)"
        aria-label="Reason"
        className="h-8"
      />
      {early ? <p className="text-xs text-destructive">Choose a date after the current due date.</p> : null}
      <Button type="submit" size="sm" className="w-full" disabled={!to || early}>
        {to && !early ? `Postpone to ${formatYmd(to)}` : "Postpone"}
      </Button>
    </form>
  );
}
