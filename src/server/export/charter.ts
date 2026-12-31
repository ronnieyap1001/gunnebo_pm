import "server-only";
import {
  CHARTER_HIDDEN_DETAIL_KEYS,
  CHARTER_MILESTONE_KEY,
  CHARTER_SCHEDULE_KEYS,
  charterSections,
  comesAfterSchedule,
  isCharterField,
} from "@/domain/charter";
import type { ProjectPageData } from "@/server/queries";
import type { ProjectExportInput } from "./projectXlsx";

/** The Project Charter for the Excel export, with the same headings and order as the Charter tab. */
export function charterForExport(data: Pick<ProjectPageData, "project" | "details" | "steps">): ProjectExportInput["charter"] {
  const step = data.steps.find((s) => s.milestoneKey === CHARTER_MILESTONE_KEY);
  if (!step) return null;
  const details = data.details.filter((d) => !d.archived);
  const rowOf = (d: (typeof details)[number]) => ({ label: d.label, value: d.empty ? "" : d.display });
  const stepByKey = new Map(data.steps.map((s) => [s.milestoneKey, s]));
  const schedule = CHARTER_SCHEDULE_KEYS.flatMap((k) => stepByKey.get(k) ?? []);
  const own = charterSections(details).map((s) => ({ section: s.section, title: s.label, rows: s.fields.map(rowOf) }));

  return {
    status: step.notApplicable || step.value === null ? step.stateLabel : step.display,
    sections: [
      {
        title: "Project",
        rows: [
          { label: "Code", value: data.project.code },
          { label: "Name", value: data.project.name },
          ...details.filter((d) => !isCharterField(d) && !CHARTER_HIDDEN_DETAIL_KEYS.includes(d.key)).map(rowOf),
        ],
      },
      ...own.filter((s) => !comesAfterSchedule(s.section)).map(({ title, rows }) => ({ title, rows })),
      ...(schedule.length ? [{ title: "Key milestones", rows: schedule.map((s) => ({ label: s.name, value: s.value === null ? "" : s.display })) }] : []),
      ...own.filter((s) => comesAfterSchedule(s.section)).map(({ title, rows }) => ({ title, rows })),
    ],
  };
}
