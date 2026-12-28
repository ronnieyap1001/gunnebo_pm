import { describe, expect, it } from "vitest";
import {
  CHARTER_FIELDS,
  CHARTER_MILESTONE_KEY,
  CHARTER_SCHEDULE_KEYS,
  charterFilled,
  charterSections,
  inProjectDetails,
  isCharterField,
  withCharter,
} from "@/domain/charter";
import { seedTemplateFile } from "@/domain/seed";
import { parseTemplateFile } from "@/domain/templateFile";
import { CHARTER_SECTIONS } from "@/domain/types";

describe("withCharter", () => {
  const seed = seedTemplateFile();
  const file = withCharter(seed);

  it("puts the charter first, as an optional milestone with an arrow into the first milestone", () => {
    expect(file.milestones).toHaveLength(65);
    const charter = file.milestones.find((m) => m.key === CHARTER_MILESTONE_KEY)!;
    expect(charter.config).toEqual({ optional: true });
    expect(charter.order).toBeLessThan(Math.min(...seed.milestones.map((m) => m.order)));
    expect(file.edges.filter((e) => e.from === CHARTER_MILESTONE_KEY || e.to === CHARTER_MILESTONE_KEY)).toEqual([
      { from: CHARTER_MILESTONE_KEY, to: "enquiry-rfq-received" },
    ]);
    expect(charter.choices.map((c) => c.state)).toEqual(["NOT_APPLICABLE", "IN_PROGRESS", "WAITING", "DONE"]);
  });

  it("is a valid template file and keeps the optional and charter settings", () => {
    const parsed = parseTemplateFile(JSON.stringify(file));
    expect(parsed).toEqual({ ok: true, file });
  });

  it("changes nothing the second time, and never changes the file it was given", () => {
    expect(withCharter(file)).toEqual(file);
    expect(seed.milestones).toHaveLength(64);
    expect(seed.projectFields).toHaveLength(7);
  });

  it("adds only new project fields, and skips one that already exists under the same name", () => {
    const added = file.projectFields!.slice(seed.projectFields!.length);
    expect(added.map((f) => f.key)).toEqual(CHARTER_FIELDS.map((f) => f.key));
    expect(added.every((f) => isCharterField(f) && !f.showInSummary)).toBe(true);

    const own = { key: "pm", label: "project MANAGER", fieldType: "TEXT" as const, choices: [], order: 8, showInSummary: true };
    const merged = withCharter({ ...seed, projectFields: [...seed.projectFields!, own] });
    expect(merged.projectFields!.filter((f) => f.label.toLowerCase() === "project manager")).toEqual([own]);
  });

  it("places the card above the top one, and links every chain but not milestones without arrows", () => {
    const m = (key: string, order: number, x: number, y: number) => ({ key, name: key, fieldType: "DATE" as const, choices: [], order, position: { x, y } });
    const out = withCharter({
      ...seed,
      milestones: [m("a", 1, 40, 0), m("b", 2, 40, 96), m("loose", 3, 400, -50), m("c", 4, 300, 0), m("d", 5, 300, 96)],
      edges: [
        { from: "a", to: "b" },
        { from: "c", to: "d" },
      ],
    });
    expect(out.edges.filter((e) => e.from === CHARTER_MILESTONE_KEY).map((e) => e.to)).toEqual(["a", "c"]);
    const at = out.milestones.find((x) => x.key === CHARTER_MILESTONE_KEY)!.position!;
    expect(at.x).toBe(40);
    expect(at.y).toBeLessThan(-50 - 56);
  });
});

describe("charter fields", () => {
  it("has 23 fields with unique keys and names, under every heading, none of them already in the seed", () => {
    expect(CHARTER_FIELDS).toHaveLength(23);
    expect(new Set(CHARTER_FIELDS.map((f) => f.key)).size).toBe(23);
    const labels = CHARTER_FIELDS.map((f) => f.label.toLowerCase());
    expect(new Set(labels).size).toBe(23);
    expect(new Set(CHARTER_FIELDS.map((f) => f.section))).toEqual(new Set(CHARTER_SECTIONS));
    for (const f of seedTemplateFile().projectFields!) expect(labels).not.toContain(f.label.toLowerCase());
  });

  it("takes its schedule from milestones that exist in the seed", () => {
    const keys = seedTemplateFile().milestones.map((m) => m.key);
    for (const k of CHARTER_SCHEDULE_KEYS) expect(keys).toContain(k);
  });

  it("groups fields by heading and counts the filled ones", () => {
    const d = (id: string, charter: "SCOPE" | "PURPOSE" | undefined, empty: boolean, archived = false) => ({ id, config: { charter }, empty, archived });
    const details = [d("s", "SCOPE", false), d("p", "PURPOSE", true), d("customer", undefined, false), d("old", "SCOPE", false, true)];
    expect(charterSections(details.slice(0, 3)).map((s) => [s.section, s.fields.map((f) => f.id)])).toEqual([
      ["PURPOSE", ["p"]],
      ["SCOPE", ["s"]],
    ]);
    expect(charterFilled(details)).toEqual({ filled: 1, total: 2 });
  });

  it("keeps charter fields with the project details only while the project has no charter", () => {
    const f = (key: string, charter: "SCOPE" | undefined, empty: boolean) => ({ key, config: { charter }, empty });
    const customer = f("customer", undefined, true);
    const moved = f("country", "SCOPE", true);
    const standard = f("charter-deliverables", "SCOPE", true);
    const standardFilled = f("charter-deliverables", "SCOPE", false);
    const all = [customer, moved, standard, standardFilled];
    expect(all.filter((x) => inProjectDetails(x, true))).toEqual([customer]);
    expect(all.filter((x) => inProjectDetails(x, false))).toEqual([customer, moved, standardFilled]);
  });
});
