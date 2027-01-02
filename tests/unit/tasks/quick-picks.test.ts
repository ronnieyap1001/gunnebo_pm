import { describe, expect, it } from "vitest";
import { applyPick, quickPicks } from "@/components/tasks/quick-picks";
import type { GanttProjectDTO } from "@/server/queries";

const projects: GanttProjectDTO[] = [
  { id: "P3", code: "C0700", name: "Old Changi job", status: "CLOSED", customer: "SITA" },
  { id: "P2", code: "C0815", name: "Changi T5", status: "ACTIVE", customer: null },
  { id: "P1", code: "C0822", name: "Heathrow", status: "ACTIVE", customer: "SITA" },
];
const src = { projects, categories: ["email", "Site visit", "付款"], sections: { P1: ["Civil works", "Electrical"] } };
const at = (text: string) => quickPicks(text, text.length, src);
const says = (text: string) => at(text)?.picks.map((p) => `${p.isNew ? "+" : ""}${p.insert}`);

describe("the list while typing # or @", () => {
  it("# lists projects by code, name or customer, active ones first", () => {
    expect(says("Pay #")).toEqual(["C0815", "C0822", "C0700"]);
    expect(says("Pay #changi")).toEqual(["C0815", "C0700"]);
    expect(says("Pay #sita")).toEqual(["C0822", "C0700"]);
    expect(at("Pay #heath")).toMatchObject({ sign: "#", from: 4, first: 0, picks: [{ group: "Bucket", insert: "C0822", hint: "Heathrow" }] });
    expect(at("Pay #nothing")).toBeNull();
  });

  it("after the project and a / its sections, or a new one", () => {
    expect(says("Pour #c0822/")).toEqual(["C0822/Civil works", "C0822/Electrical"]);
    expect(says("Pour #C0822/ele")).toEqual(["C0822/Electrical", "+C0822/ele"]);
    expect(says("Pour #heathrow/Handover")).toEqual(["+C0822/Handover"]);
    expect(at("Pour #C0815/")).toBeNull();
  });

  it("@ lists categories, or a new one", () => {
    expect(says("Pay @")).toEqual(["email", "Site visit", "付款"]);
    expect(says("Pay @vis")).toEqual(["Site visit", "+vis"]);
    expect(says("Pay @dev")).toEqual(["+dev"]);
    expect(says("付款 @付")).toEqual(["付款", "+付"]);
    expect(at("Mail a@b")).toBeNull();
    expect(at("Call @3")).toBeNull();
  });

  it("Enter adds the task when what is typed is complete, new or only a number", () => {
    for (const t of ["Pay #", "Pay @", "Pay @dev", "Fix gate #8", "Pour #C0822/"]) expect(at(t)?.first, t).toBe(-1);
    for (const t of ["Pay @em", "Pay #C08", "Pay #0822", "Pour #C0822/civ"]) expect(at(t)?.first, t).toBe(0);
  });

  it("closes once a name in use is typed in full, unless others start with it too", () => {
    for (const t of ["Pay @EMAIL", "Pay #C0822", "Pay #heathrow", "Pour #C0822/electrical"]) expect(at(t), t).toBeNull();
    const two = { ...src, categories: ["email", "email internal"] };
    expect(quickPicks("Pay @email", 10, two)).toMatchObject({ first: -1, picks: [{ insert: "email" }, { insert: "email internal" }] });
  });

  it("a pick replaces the word being typed", () => {
    const text = "Pay #hea tomorrow";
    const p = quickPicks(text, 8, src)!;
    expect(applyPick(text, 8, p, p.picks[0])).toEqual({ text: "Pay #C0822 tomorrow", caret: 11 });
  });
});
