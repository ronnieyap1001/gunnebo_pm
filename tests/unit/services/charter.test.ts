import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { CHARTER_FIELDS, CHARTER_MILESTONE_KEY, isCharterField } from "@/domain/charter";
import type { DayContext } from "@/domain/types";
import { charterForExport } from "@/server/export/charter";
import { getTemplateView } from "@/server/queries/library";
import { getProjectPageData } from "@/server/queries/projects";
import { EV } from "@/server/services/context";
import { archiveMilestone, getTemplate, updateMilestone } from "@/server/services/library";
import { listProjectFields, updateProjectField } from "@/server/services/projectFields";
import { updateProject } from "@/server/services/projects";
import { setStepValue } from "@/server/services/steps";
import { continueSync, previewSync, startSyncDefaults } from "@/server/services/sync";
import { continueImport, startAddCharter } from "@/server/services/templateIo";
import {
  createProject,
  expectAppError,
  historyOfType,
  milestoneByKey,
  seedLibrary,
  stepByKey,
  stepsOf,
  TODAY,
  TZ,
  world,
  type World,
} from "./_helpers";

let w: World;
const day: DayContext = { today: TODAY, timeZone: TZ };

async function addCharter(): Promise<void> {
  const opId = randomUUID();
  await startAddCharter(w.ctx({ opId }));
  while (!(await continueImport(w.ctx({ opId }), opId)).done);
}

async function syncDefaults(projectId: string): Promise<void> {
  const opId = randomUUID();
  await startSyncDefaults(w.ctx({ opId }), projectId);
  while (!(await continueSync(w.ctx({ opId }), opId)).done);
}

const pageOf = async (id: string) => (await getProjectPageData(w.repo, day, id))!;

beforeEach(async () => {
  w = world();
  await seedLibrary(w);
});

describe("adding the Project Charter to the template", () => {
  it("adds one optional milestone in front and 23 project fields; everything else stays; a snapshot is saved", async () => {
    const before = await getTemplate(w.repo);
    expect((await getTemplateView(w.repo)).charter).toBe("missing");
    await addCharter();
    const after = await getTemplate(w.repo);
    const charter = await milestoneByKey(w, CHARTER_MILESTONE_KEY);
    expect(charter.config).toEqual({ optional: true });
    expect(after.milestones).toHaveLength(65);
    expect(after.revision).toBe(before.revision + 1);
    for (const m of before.milestones) {
      expect(after.milestones.find((x) => x.id === m.id)).toMatchObject({ key: m.key, name: m.name, choices: m.choices, archived: false });
      expect(after.flow.nodes[m.id]).toEqual(before.flow.nodes[m.id]);
    }
    const view = await getTemplateView(w.repo);
    expect(view.charter).toBe("active");
    expect(view.milestones[0].key).toBe(CHARTER_MILESTONE_KEY);
    const fields = await listProjectFields(w.repo);
    expect(fields).toHaveLength(7 + CHARTER_FIELDS.length);
    expect(fields.filter(isCharterField).map((f) => f.key)).toEqual(CHARTER_FIELDS.map((f) => f.key));
    expect(await historyOfType(w, EV.templateSnapshot)).toHaveLength(1);
  });

  it("asking twice (a retry of the same click, or a second click) never makes a second charter", async () => {
    const opId = randomUUID();
    const first = await startAddCharter(w.ctx({ opId }));
    expect(await startAddCharter(w.ctx({ opId }))).toEqual(first);
    while (!(await continueImport(w.ctx({ opId }), opId)).done);
    await addCharter();
    expect((await w.repo.milestones.list({ includeArchived: true })).filter((m) => m.key === CHARTER_MILESTONE_KEY)).toHaveLength(1);
    expect(await listProjectFields(w.repo, { includeArchived: true })).toHaveLength(7 + CHARTER_FIELDS.length);
  });

  it("an archived charter counts as archived, so the template doesn't keep offering it", async () => {
    await addCharter();
    await archiveMilestone(w.ctx(), (await milestoneByKey(w, CHARTER_MILESTONE_KEY)).id, { reconnect: true });
    expect((await getTemplateView(w.repo)).charter).toBe("archived");
  });
});

describe("the charter in a project", () => {
  it("reaches an existing project through Sync without touching its values, progress or current milestone", async () => {
    const id = await createProject(w);
    const enquiry = await stepByKey(w, id, "enquiry-rfq-received");
    await setStepValue(w.ctx(), { stepId: enquiry.id, value: "2026-10-01", expectedRev: 0 });
    const before = await pageOf(id);
    const namesOf = (p: typeof before) => p.currentIds.map((x) => p.steps.find((s) => s.id === x)!.name);

    await addCharter();
    await syncDefaults(id);
    expect((await previewSync(w.ctx(), id)).items).toEqual([]);

    const after = await pageOf(id);
    expect(after.steps).toHaveLength(65);
    expect(after.steps[0]).toMatchObject({ milestoneKey: CHARTER_MILESTONE_KEY, seq: 1, isCurrent: false, config: { optional: true } });
    expect(after.progress).toMatchObject({ done: before.progress.done, applicable: before.progress.applicable, pct: before.progress.pct });
    expect(namesOf(after)).toEqual(namesOf(before));
    expect((await stepByKey(w, id, "enquiry-rfq-received")).value).toEqual({ date: "2026-10-01" });

    // The Projects table reads the stored summary of the milestones: same answer.
    const stored = (await w.repo.projects.get(id))!;
    expect(stored.cells![after.steps[0].id].op).toBe(true);
  });

  it("once started it counts, but the next milestone stays current; Not required takes it out again", async () => {
    await addCharter();
    const id = await createProject(w);
    const base = (await pageOf(id)).progress;
    const charter = await stepByKey(w, id, CHARTER_MILESTONE_KEY);
    const set = async (value: string) => {
      const s = await stepByKey(w, id, CHARTER_MILESTONE_KEY);
      await setStepValue(w.ctx(), { stepId: s.id, value, expectedRev: s.rev });
      return pageOf(id);
    };

    const drafting = await set("drafting");
    expect(drafting.progress).toMatchObject({ done: 0, applicable: base.applicable + 1 });
    expect(drafting.currentIds).toEqual([charter.id, (await stepByKey(w, id, "enquiry-rfq-received")).id]);

    expect((await set("approved")).progress).toMatchObject({ done: 1, applicable: base.applicable + 1 });
    expect((await set("not-required")).progress).toMatchObject({ done: 0, applicable: base.applicable });
  });

  it("the Optional switch in the Library reaches projects through Sync", async () => {
    const id = await createProject(w);
    const m = await milestoneByKey(w, "pm-assigned");
    await updateMilestone(w.ctx(), m.id, { config: { optional: true } });
    const item = (await previewSync(w.ctx(), id)).items.find((i) => i.milestoneId === m.id)!;
    expect(JSON.stringify(item)).toContain("Now optional");
    await syncDefaults(id);
    const step = await stepByKey(w, id, "pm-assigned");
    expect(step.config).toEqual({ optional: true });
    expect((await w.repo.projects.get(id))!.cells![step.id].op).toBe(true);
    await updateMilestone(w.ctx(), m.id, { config: {} });
    expect((await milestoneByKey(w, "pm-assigned")).config).toEqual({});
  });

  it("exports the same data under the charter's headings, and nothing for a project without a charter", async () => {
    const plain = await createProject(w, { code: "C0001" });
    expect(charterForExport(await pageOf(plain))).toBeNull();

    await addCharter();
    const id = await createProject(w);
    const fields = await listProjectFields(w.repo);
    const idOf = (key: string) => fields.find((f) => f.key === key)!.id;
    await updateProject(w.ctx(), id, {
      details: {
        [idOf("site-country")]: { text: "London, UK" },
        [idOf("charter-business-need")]: { text: "Replace the old gates" },
        [idOf("charter-currency")]: { choiceId: "eur" },
      },
    });
    const eta = await stepByKey(w, id, "eta");
    await setStepValue(w.ctx(), { stepId: eta.id, value: "2027-02-01", expectedRev: 0 });

    const charter = charterForExport(await pageOf(id))!;
    expect(charter.status).toBe("Not started");
    expect(charter.sections.map((s) => s.title)).toEqual([
      "Project",
      "Purpose and objectives",
      "Scope",
      "Key milestones",
      "Budget",
      "Risks",
      "People and authority",
      "Approval",
    ]);
    const value = (label: string) => charter.sections.flatMap((s) => s.rows).find((r) => r.label === label)?.value;
    expect(value("Site / country")).toBe("London, UK");
    expect(value("Business need")).toBe("Replace the old gates");
    expect(value("Currency")).toBe("EUR");
    expect(value("ETA")).toContain("1 Feb 2027");
    expect(value("Notes")).toBeUndefined();
    expect((await stepsOf(w, id)).filter((s) => s.milestoneKey === CHARTER_MILESTONE_KEY)).toHaveLength(1);
  });
});

describe("project fields", () => {
  it("can be moved between Project details and the charter; an unknown heading is refused", async () => {
    const field = (await listProjectFields(w.repo)).find((f) => f.key === "quantity")!;
    await updateProjectField(w.ctx(), field.id, { config: { ...field.config, charter: "SCOPE" } });
    const get = async () => (await listProjectFields(w.repo)).find((f) => f.id === field.id)!.config;
    expect(await get()).toEqual({ unit: "pcs", charter: "SCOPE" });
    await expectAppError(updateProjectField(w.ctx(), field.id, { config: { charter: "NOPE" as never } }), "VALIDATION", /Charter headings/);
    await updateProjectField(w.ctx(), field.id, { config: { unit: "pcs" } });
    expect(await get()).toEqual({ unit: "pcs" });
  });
});
