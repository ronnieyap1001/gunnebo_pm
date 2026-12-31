/**
 * The Project Charter: an optional first milestone, plus the project fields it collects. Pure.
 *
 * The charter never asks for something the app already knows: the project's code, name and details, and the dates of
 * the milestones below, are shown in the charter and are the same data (editing them in one place changes both).
 * Only the fields in CHARTER_FIELDS are new; they are ordinary project fields marked with `config.charter`.
 *
 * The seed stays the 64 milestones of the original flow. `withCharter` adds the charter to any template (one click in
 * Template Flow), and projects get it when they are synced.
 */
import type { TemplateFile, TemplateFileMilestone, TemplateFileProjectField } from "./templateFile";
import { NODE_HEIGHT, DEFAULT_RANKSEP } from "./layout";
import { CHARTER_SECTIONS, type CharterSection, type Choice, type FieldConfig, type FieldType } from "./types";

export const CHARTER_MILESTONE_KEY = "project-charter";
export const CHARTER_MILESTONE_NAME = "Project Charter";

export const CHARTER_SECTION_LABELS: Record<CharterSection, string> = {
  PURPOSE: "Purpose and objectives",
  SCOPE: "Scope",
  BUDGET: "Budget",
  RISK: "Risks",
  PEOPLE: "People and authority",
  APPROVAL: "Approval",
};

/** A charter reads: project, purpose, scope, key milestones, and then these: money, risks, people and approval. */
export function comesAfterSchedule(section: CharterSection): boolean {
  return section !== "PURPOSE" && section !== "SCOPE";
}

/** Milestones whose dates make up the charter's schedule, in the order it shows them. */
export const CHARTER_SCHEDULE_KEYS = [
  "enquiry-rfq-received",
  "pm-assigned",
  "customer-po-loi",
  "kick-off-baseline",
  "specification-freeze",
  "factory-ready-date",
  "fat-date",
  "picked-up-etd",
  "eta",
  "installation-start",
  "sat-commissioning",
  "warranty-period",
  "project-closed",
] as const;

/** Project details the charter leaves out (free notes are not part of a charter). */
export const CHARTER_HIDDEN_DETAIL_KEYS: readonly string[] = ["notes"];

export const CHARTER_MILESTONE: Omit<TemplateFileMilestone, "order" | "position"> = {
  key: CHARTER_MILESTONE_KEY,
  name: CHARTER_MILESTONE_NAME,
  description: "Agree why the project exists, its scope, budget, risks and people. Optional: leave it empty, or pick Not required.",
  fieldType: "DROPDOWN",
  config: { optional: true },
  choices: [
    { id: "not-required", label: "Not required", state: "NOT_APPLICABLE" },
    { id: "drafting", label: "Drafting", state: "IN_PROGRESS" },
    { id: "under-review", label: "Under review", state: "WAITING" },
    { id: "approved", label: "Approved", state: "DONE" },
  ],
};

export interface CharterFieldDef {
  key: string;
  label: string;
  section: CharterSection;
  fieldType: FieldType;
  choices?: Choice[];
  /** What to write, shown under the label in the charter. */
  hint: string;
}

const CURRENCIES: Choice[] = ["EUR", "USD", "SGD", "GBP", "CNY"].map((c) => ({ id: c.toLowerCase(), label: c }));
const RISK_LEVELS: Choice[] = ["Low", "Medium", "High"].map((c) => ({ id: c.toLowerCase(), label: c }));

/** The fields only the charter collects. */
export const CHARTER_FIELDS: readonly CharterFieldDef[] = [
  { key: "charter-business-need", label: "Business need", section: "PURPOSE", fieldType: "LONG_TEXT", hint: "Why the project is being done, and what happens if it isn't." },
  { key: "charter-objectives", label: "Measurable objectives", section: "PURPOSE", fieldType: "LONG_TEXT", hint: "What the project must achieve, with numbers and dates." },
  { key: "charter-success-criteria", label: "Success criteria", section: "PURPOSE", fieldType: "LONG_TEXT", hint: "How everyone will know that it succeeded." },

  { key: "charter-scope-included", label: "Scope included", section: "SCOPE", fieldType: "LONG_TEXT", hint: "The work, products and services that are covered." },
  { key: "charter-scope-excluded", label: "Scope excluded", section: "SCOPE", fieldType: "LONG_TEXT", hint: "What is not covered, to prevent later disputes." },
  { key: "charter-deliverables", label: "Key deliverables", section: "SCOPE", fieldType: "LONG_TEXT", hint: "What will be handed over: equipment, documents, training." },
  { key: "charter-requirements", label: "Key requirements and standards", section: "SCOPE", fieldType: "LONG_TEXT", hint: "Main customer requirements, certificates and standards." },
  { key: "charter-assumptions", label: "Assumptions", section: "SCOPE", fieldType: "LONG_TEXT", hint: "What is taken as true for now." },
  { key: "charter-constraints", label: "Constraints and dependencies", section: "SCOPE", fieldType: "LONG_TEXT", hint: "Fixed limits, and what depends on others." },

  { key: "charter-currency", label: "Currency", section: "BUDGET", fieldType: "DROPDOWN", choices: CURRENCIES, hint: "Of the two amounts below." },
  { key: "charter-contract-value", label: "Contract value", section: "BUDGET", fieldType: "NUMBER", hint: "What the customer pays." },
  { key: "charter-approved-budget", label: "Approved budget", section: "BUDGET", fieldType: "NUMBER", hint: "What the project may spend." },

  { key: "charter-main-risks", label: "Main risks", section: "RISK", fieldType: "LONG_TEXT", hint: "The few risks that matter most, one per line." },
  { key: "charter-risk-level", label: "Overall risk level", section: "RISK", fieldType: "DROPDOWN", choices: RISK_LEVELS, hint: "One rating for the whole project." },

  { key: "charter-sponsor", label: "Project sponsor", section: "PEOPLE", fieldType: "TEXT", hint: "Who authorises the project and its budget." },
  { key: "charter-project-manager", label: "Project manager", section: "PEOPLE", fieldType: "TEXT", hint: "Who runs the project." },
  { key: "charter-pm-authority", label: "Project manager's authority", section: "PEOPLE", fieldType: "LONG_TEXT", hint: "What the project manager may decide alone, e.g. spending or changes." },
  { key: "charter-customer-contact", label: "Customer contact", section: "PEOPLE", fieldType: "TEXT", hint: "The main person on the customer's side." },
  { key: "charter-team", label: "Core team and stakeholders", section: "PEOPLE", fieldType: "LONG_TEXT", hint: "Name and role, one per line." },

  { key: "charter-approval-requirements", label: "Approval requirements", section: "APPROVAL", fieldType: "LONG_TEXT", hint: "Who must approve what." },
  { key: "charter-exit-criteria", label: "Exit criteria", section: "APPROVAL", fieldType: "LONG_TEXT", hint: "When the project is closed, stopped or cancelled." },
  { key: "charter-approved-by", label: "Charter approved by", section: "APPROVAL", fieldType: "TEXT", hint: "Name and role." },
  { key: "charter-approval-date", label: "Charter approval date", section: "APPROVAL", fieldType: "DATE", hint: "The day the charter was approved." },
];

const HINTS = new Map(CHARTER_FIELDS.map((f) => [f.key, f.hint]));

export function charterHint(fieldKey: string): string | undefined {
  return HINTS.get(fieldKey);
}

export function isCharterField(field: { config?: FieldConfig | null }): boolean {
  return Boolean(field.config?.charter);
}

/**
 * Whether a field belongs with the project details (Edit details, the Excel summary). Charter fields don't, except in
 * a project without a charter: there they have no other place, so only the charter's standard fields that are still
 * empty stay hidden.
 */
export function inProjectDetails(field: { key: string; config?: FieldConfig | null; empty: boolean }, hasCharter: boolean): boolean {
  if (!isCharterField(field)) return true;
  return !hasCharter && !(field.empty && HINTS.has(field.key));
}

/** How many of the charter's own fields have a value. */
export function charterFilled(details: { config?: FieldConfig | null; archived: boolean; empty: boolean }[]): { filled: number; total: number } {
  const own = details.filter((d) => isCharterField(d) && !d.archived);
  return { filled: own.filter((d) => !d.empty).length, total: own.length };
}

/** The charter fields under their headings, in charter order; headings without a field are left out. */
export function charterSections<T extends { config?: FieldConfig | null }>(fields: T[]): { section: CharterSection; label: string; fields: T[] }[] {
  return CHARTER_SECTIONS.map((section) => ({
    section,
    label: CHARTER_SECTION_LABELS[section],
    fields: fields.filter((f) => f.config?.charter === section),
  })).filter((s) => s.fields.length > 0);
}

/** Space between the charter card and the card below it (the same as in the automatic layout). */
const CARD_STEP = NODE_HEIGHT + DEFAULT_RANKSEP;

/**
 * The template with the Project Charter as its first milestone: an arrow goes from it to every milestone that starts
 * a chain, and its project fields are added after the existing ones. What the template already has (a milestone with
 * the charter's key, a field with the same key or name) is left as it is, so running it twice changes nothing.
 */
export function withCharter(file: TemplateFile): TemplateFile {
  const milestones = [...file.milestones];
  const edges = [...file.edges];

  if (!milestones.some((m) => m.key === CHARTER_MILESTONE_KEY)) {
    const byOrder = [...milestones].sort((a, b) => a.order - b.order);
    const hasIncoming = new Set(edges.map((e) => e.to));
    const hasOutgoing = new Set(edges.map((e) => e.from));
    const roots = byOrder.filter((m) => !hasIncoming.has(m.key) && hasOutgoing.has(m.key));
    const next = roots.length ? roots : byOrder.slice(0, 1);
    const charter: TemplateFileMilestone = { ...CHARTER_MILESTONE, order: byOrder.length ? byOrder[0].order - 1 : 1 };
    const placed = milestones.flatMap((m) => (m.position ? [m.position] : []));
    if (placed.length) {
      charter.position = { x: next[0]?.position?.x ?? placed[0].x, y: Math.min(...placed.map((p) => p.y)) - CARD_STEP };
    }
    milestones.unshift(charter);
    edges.unshift(...next.map((m) => ({ from: CHARTER_MILESTONE_KEY, to: m.key })));
  }

  const projectFields = [...(file.projectFields ?? [])];
  const keys = new Set(projectFields.map((f) => f.key));
  const labels = new Set(projectFields.map((f) => f.label.trim().toLowerCase()));
  let order = projectFields.reduce((max, f) => Math.max(max, f.order), 0);
  for (const f of CHARTER_FIELDS) {
    if (keys.has(f.key) || labels.has(f.label.toLowerCase())) continue;
    const field: TemplateFileProjectField = {
      key: f.key,
      label: f.label,
      fieldType: f.fieldType,
      choices: (f.choices ?? []).map((c) => ({ ...c })),
      config: { charter: f.section },
      order: ++order,
      showInSummary: false,
    };
    projectFields.push(field);
  }

  return { ...file, milestones, edges, projectFields };
}
