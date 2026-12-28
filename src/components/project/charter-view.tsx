"use client";

import { useState } from "react";
import { PanelRight } from "lucide-react";
import {
  CHARTER_HIDDEN_DETAIL_KEYS,
  CHARTER_SCHEDULE_KEYS,
  charterFilled,
  charterHint,
  charterSections,
  comesAfterSchedule,
  isCharterField,
} from "@/domain/charter";
import { FIELD_TYPE_META } from "@/domain/fieldTypes";
import type { Value } from "@/domain/types";
import type { DetailDTO } from "@/server/queries";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Progress } from "@/components/ui/progress";
import { ValueEditor } from "@/components/fields/value-editor";
import { StateBadge, StateDot } from "@/components/state/state-badge";
import { useProject } from "./context";
import { ChoiceField, CodeField, NameField } from "./details-sheet";
import type { StepView } from "./types";

/**
 * The Project Charter tab. What the app already knows (project details, milestone dates) is shown and edited here as
 * the same data; only the charter's own fields are new. Every change saves on its own, like Edit details.
 */
export function CharterView({ step }: { step: StepView }) {
  const { raw, view, readOnly, openStep } = useProject();
  const active = raw.details.filter((d) => !d.archived);
  const reused = active.filter((d) => !isCharterField(d) && !CHARTER_HIDDEN_DETAIL_KEYS.includes(d.key));
  const sections = charterSections(active);
  const { filled, total } = charterFilled(active);
  const stepByKey = new Map(view.steps.map((s) => [s.milestoneKey, s]));
  const schedule = CHARTER_SCHEDULE_KEYS.flatMap((k) => stepByKey.get(k) ?? []);

  const project = (
    <Section key="PROJECT" title="Project" note="The same data as Edit details">
      <Row label="Code">
        <CodeField key={`code-${raw.project.code}`} id="charter-code" />
      </Row>
      <Row label="Name">
        <NameField key={`name-${raw.project.name}`} id="charter-name" />
      </Row>
      {reused.map((d) => (
        <DetailRow key={d.fieldId} d={d} />
      ))}
    </Section>
  );
  const dates = schedule.length ? (
    <Section key="SCHEDULE" title="Key milestones" note="The same data as the flow: changing one here changes the milestone">
      <ul className="divide-y rounded-md border">
        {schedule.map((s) => (
          <ScheduleRow key={s.id} s={s} />
        ))}
      </ul>
    </Section>
  ) : null;

  const own = (list: typeof sections) =>
    list.map((s) => (
      <Section key={s.section} title={s.label}>
        {s.fields.map((d) => (
          <DetailRow key={d.fieldId} d={d} hint={charterHint(d.key)} />
        ))}
      </Section>
    ));

  return (
    <div className="@container min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-4xl px-4 py-4">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div className="min-w-0 flex-1">
            <h2 className="flex items-center gap-2 text-base font-semibold">
              {step.name} <StateBadge state={step.state} />
            </h2>
            <p className="text-xs text-muted-foreground">
              {step.config.optional ? "Optional: later milestones never wait for it. " : ""}Every change saves straight away.
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Progress value={total ? (100 * filled) / total : 0} className="h-1.5 w-24" aria-label="Charter fields filled" />
            <span className="tabular-nums">
              {filled} of {total} filled
            </span>
          </div>
          <Button size="sm" variant="outline" onClick={() => openStep(step.id, null, { focus: false })}>
            <PanelRight aria-hidden /> Notes &amp; files
          </Button>
        </div>
        <CharterStatus step={step} />
        {/* One switch for the whole form: an archived project shows its charter without letting anyone change it. */}
        <fieldset disabled={readOnly} className="min-w-0">
          <legend className="sr-only">Project Charter</legend>
          {project}
          {own(sections.filter((s) => !comesAfterSchedule(s.section)))}
          {dates}
          {own(sections.filter((s) => comesAfterSchedule(s.section)))}
        </fieldset>
        {total === 0 ? (
          <p className="border-t py-4 text-sm text-muted-foreground">
            The charter has no fields of its own yet. Add them in Settings, Library, Project fields.
          </p>
        ) : null}
      </div>
    </div>
  );
}

/** The milestone's own value: Not required, Drafting, Under review, Approved (editable in the Library). */
function CharterStatus({ step }: { step: StepView }) {
  const { api, readOnly } = useProject();
  if (step.fieldType !== "DROPDOWN") return null;
  const current = step.value && "choiceId" in step.value ? step.value.choiceId : null;
  const choices = step.choices.filter((c) => !c.archived || c.id === current);
  return (
    <div className="mt-3 flex flex-wrap gap-1.5" role="radiogroup" aria-label={`${step.name}: status`}>
      {choices.map((c) => {
        const on = c.id === current;
        return (
          <button
            key={c.id}
            type="button"
            role="radio"
            aria-checked={on}
            disabled={readOnly}
            onClick={() => void api.setValue(step.id, on ? null : { choiceId: c.id })}
            className={cn(
              "inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-xs transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-60",
              on ? "border-foreground/40 bg-accent font-medium" : "text-muted-foreground hover:bg-accent/60",
            )}
          >
            <StateDot state={c.state ?? "NOT_STARTED"} />
            {c.label}
          </button>
        );
      })}
    </div>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="mt-6">
      <div className="flex flex-wrap items-baseline gap-x-2 border-b pb-1.5">
        <h3 className="text-sm font-semibold">{title}</h3>
        {note ? <span className="text-xs text-muted-foreground">{note}</span> : null}
      </div>
      <div className="space-y-3 pt-3">{children}</div>
    </section>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-x-6 gap-y-1 @2xl:grid-cols-[15rem_minmax(0,1fr)]">
      <div className="@2xl:pt-1.5">
        <div className="text-[13px] font-medium">{label}</div>
        {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

function DetailRow({ d, hint }: { d: DetailDTO; hint?: string }) {
  const { api, raw, readOnly } = useProject();
  const save = (value: Value | null) => void api.updateProject({ details: { [d.fieldId]: value } });
  return (
    <Row label={d.label} hint={hint}>
      {FIELD_TYPE_META[d.fieldType].hasChoices ? (
        <ChoiceField id={`charter-${d.fieldId}`} d={d} onSave={save} />
      ) : (
        <ValueEditor
          def={{ fieldType: d.fieldType, choices: d.choices, config: d.config }}
          value={d.value}
          today={raw.today}
          onCommit={save}
          disabled={readOnly}
          label={d.label}
          dense
        />
      )}
      {d.value && "number" in d.value && Math.abs(d.value.number) >= 1000 ? (
        <p className="pt-1 text-xs text-muted-foreground tabular-nums">{d.display}</p>
      ) : null}
    </Row>
  );
}

/** One key milestone: click the value to change it (the same editor as in the milestone's panel). */
function ScheduleRow({ s }: { s: StepView }) {
  const { api, raw, openStep } = useProject();
  const [open, setOpen] = useState(false);
  const empty = s.value === null;
  return (
    <li className="flex min-h-9 items-center gap-3 px-3 py-1 text-[13px]">
      <button type="button" className="min-w-0 flex-1 truncate text-left hover:underline" title={`Open “${s.name}”`} onClick={() => openStep(s.id)}>
        {s.name}
      </button>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={`${s.name}: ${empty ? "no value yet" : s.display}. Change`}
            className={cn(
              "w-56 truncate rounded-md border border-transparent px-2 py-1 text-left tabular-nums outline-none hover:border-border hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring/50 disabled:pointer-events-none",
              empty && "text-muted-foreground",
            )}
          >
            {empty ? "Not set" : s.display}
          </button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-80">
          <ValueEditor
            def={{ fieldType: s.fieldType, choices: s.choices, config: s.config }}
            value={s.value}
            today={raw.today}
            onCommit={(v) => {
              void api.setValue(s.id, v);
              if (s.fieldType === "DROPDOWN" || s.fieldType === "DATE") setOpen(false);
            }}
            label={s.name}
            autoFocus
          />
        </PopoverContent>
      </Popover>
      <span className="hidden w-28 shrink-0 @xl:block">
        <StateBadge state={s.state} className="max-w-full truncate" />
      </span>
    </li>
  );
}
