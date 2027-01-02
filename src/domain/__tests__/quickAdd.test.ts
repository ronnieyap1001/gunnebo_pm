import { describe, expect, it } from "vitest";
import { openMark, parseQuickTask, quickFields, type QuickContext, type QuickOptions } from "../quickAdd";

/** A Saturday. */
const ctx: QuickContext = {
  today: "2027-01-02",
  now: "10:15",
  projects: [
    { id: "p1", code: "C0790", name: "Changi T5 gates" },
    { id: "p2", code: "C0790-SP1", name: "Spare parts" },
    { id: "w", code: "W001", name: "Work" },
  ],
  categories: ["email", "Site visit", "付款"],
  sections: { p1: ["Civil works"], w: ["Backend"] },
};
const q = (text: string, opts?: QuickOptions) => parseQuickTask(text, ctx, opts);
/** "name | due time | start" */
const dates = (text: string, opts?: QuickOptions) => {
  const r = q(text, opts);
  return [r.item, [r.target, r.targetTime].filter(Boolean).join(" "), ...(r.start ? [r.start] : [])].join(" | ");
};

describe("quick entry: dates", () => {
  it.each([
    ["Call SITA today", "Call SITA | 2027-01-02"],
    ["Call SITA tomorrow", "Call SITA | 2027-01-03"],
    ["Call SITA tmr", "Call SITA | 2027-01-03"],
    ["Call SITA day after tomorrow", "Call SITA | 2027-01-04"],
    ["Submit report by Friday", "Submit report | 2027-01-08"],
    ["Submit report fri", "Submit report | 2027-01-08"],
    ["Submit report this mon", "Submit report | 2027-01-04"],
    ["Site walk next wed", "Site walk | 2027-01-06"],
    ["Send invoice next week", "Send invoice | 2027-01-09"],
    ["Send invoice next month", "Send invoice | 2027-02-01"],
    ["Send invoice by end of month", "Send invoice | 2027-01-31"],
    ["Send invoice EOM", "Send invoice | 2027-01-31"],
    ["Close out by end of next month", "Close out | 2027-02-28"],
    ["Reply in 3 days", "Reply | 2027-01-05"],
    ["Reply within two weeks", "Reply | 2027-01-16"],
    ["Reply 3 days later", "Reply | 2027-01-05"],
    ["Reply +2w", "Reply | 2027-01-16"],
    ["Reply +3d", "Reply | 2027-01-05"],
    ["Ship gates 12 Nov", "Ship gates | 2027-11-12"],
    ["Ship gates 12th November 2028", "Ship gates | 2028-11-12"],
    ["Ship gates Nov 12", "Ship gates | 2027-11-12"],
    ["Ship gates Nov 12, 2028", "Ship gates | 2028-11-12"],
    ["Ship gates 15/1", "Ship gates | 2027-01-15"],
    ["Ship gates 15/1/27", "Ship gates | 2027-01-15"],
    ["Ship gates 2027-03-04", "Ship gates | 2027-03-04"],
    ["Ship gates by the 15th", "Ship gates | 2027-01-15"],
    ["Ship gates 1 Jan", "Ship gates | 2028-01-01"],
    ["Tomorrow, call the client", "call the client | 2027-01-03"],
    ["Call John tomorrow, bring drawings", "Call John, bring drawings | 2027-01-03"],
  ])("%s", (text, out) => expect(dates(text)).toBe(out));

  it.each([
    ["明天交报告", "交报告 | 2027-01-03"],
    ["后天交报告", "交报告 | 2027-01-04"],
    ["大后天交报告", "交报告 | 2027-01-05"],
    ["周五前交报告", "交报告 | 2027-01-08"],
    ["在周五之前交报告", "交报告 | 2027-01-08"],
    ["下周三交报告", "交报告 | 2027-01-06"],
    ["下下个星期一开会", "开会 | 2027-01-11"],
    ["下星期交报告", "交报告 | 2027-01-09"],
    ["下下周交报告", "交报告 | 2027-01-16"],
    ["这个星期天回复", "回复 | 2027-01-03"],
    ["交报告 1月15日", "交报告 | 2027-01-15"],
    ["交报告 2028年1月15号", "交报告 | 2028-01-15"],
    ["三月五号交报告", "交报告 | 2027-03-05"],
    ["15号交报告", "交报告 | 2027-01-15"],
    ["下个月5号交报告", "交报告 | 2027-02-05"],
    ["月底前付款", "付款 | 2027-01-31"],
    ["三天后跟进", "跟进 | 2027-01-05"],
    ["两个星期内回复", "回复 | 2027-01-16"],
    ["一个月后检查", "检查 | 2027-02-02"],
    ["後天交報告", "交報告 | 2027-01-04"],
    ["下週三交報告", "交報告 | 2027-01-06"],
  ])("%s", (text, out) => expect(dates(text)).toBe(out));

  it("starts and ranges", () => {
    expect(dates("Install gates from Monday")).toBe("Install gates |  | 2027-01-04");
    expect(dates("Install gates starting 5 Jan due 9 Jan")).toBe("Install gates | 2027-01-09 | 2027-01-05");
    expect(dates("Install gates 5 Jan to 9 Jan")).toBe("Install gates | 2027-01-09 | 2027-01-05");
    expect(dates("Install gates 5-9 Jan")).toBe("Install gates | 2027-01-09 | 2027-01-05");
    expect(dates("Install gates from Mon to Wed")).toBe("Install gates | 2027-01-06 | 2027-01-04");
    expect(dates("Shutdown 28 Dec - 3 Jan")).toBe("Shutdown | 2028-01-03 | 2027-12-28");
    expect(dates("从周一到周三安装闸机")).toBe("安装闸机 | 2027-01-06 | 2027-01-04");
    expect(dates("周一开始安装")).toBe("安装 |  | 2027-01-04");
  });

  it("leaves words that only look like dates alone", () => {
    for (const text of [
      "Arrange SAT with customer",
      "Prepare SAT report",
      "sat with the client",
      "Review last Friday minutes",
      "Review yesterday minutes",
      "Every Monday call",
      "Friday's meeting notes",
      "24/7 support quote",
      "1/2 inch bolts",
      "Drawing scale 1:50",
      "15th floor wiring",
      "Check C0790-12 Nov list".replace(" Nov", ""),
      "May I call the client",
      "Version 1.2.26",
      "检查3号门",
      "每周五开会",
      "上周五的会议",
      "明天的会议记录",
      "一周五次巡检",
      "以下三点要确认",
    ]) {
      expect(q(text)).toMatchObject({ item: text, matches: [] });
      expect(q(text).target).toBeUndefined();
    }
    expect(dates("Arrange SAT by Friday")).toBe("Arrange SAT | 2027-01-08");
    expect(dates("Site visit on Sat")).toBe("Site visit | 2027-01-09");
    expect(dates("Site visit sat 3pm")).toBe("Site visit | 2027-01-09 15:00");
  });

  it("takes one due date: the one introduced as such, else at the end or the start, else the last", () => {
    expect(dates("Move Monday meeting to Friday")).toBe("Move Monday meeting | 2027-01-08");
    expect(dates("Send Friday report tomorrow")).toBe("Send Friday report | 2027-01-03");
    expect(dates("Tomorrow send Friday report")).toBe("send Friday report | 2027-01-03");
    expect(dates("Finish by Monday the Friday report tomorrow")).toBe("Finish the Friday report tomorrow | 2027-01-04");
  });
});

describe("quick entry: times", () => {
  it.each([
    ["Call SITA tomorrow 3pm", "Call SITA | 2027-01-03 15:00"],
    ["Call SITA tomorrow at 3:30 pm", "Call SITA | 2027-01-03 15:30"],
    ["Call SITA 3.30pm tomorrow", "Call SITA | 2027-01-03 15:30"],
    ["Call SITA fri at 3", "Call SITA | 2027-01-08 15:00"],
    ["Call SITA fri at 9", "Call SITA | 2027-01-08 09:00"],
    ["Call SITA fri 9:05", "Call SITA | 2027-01-08 09:05"],
    ["Call SITA 14:00", "Call SITA | 2027-01-02 14:00"],
    ["Call SITA 9am", "Call SITA | 2027-01-03 09:00"],
    ["Call SITA 1530hrs", "Call SITA | 2027-01-02 15:30"],
    ["Call SITA at 4", "Call SITA | 2027-01-02 16:00"],
    ["Call SITA tonight", "Call SITA | 2027-01-02 19:00"],
    ["Call SITA tomorrow morning", "Call SITA | 2027-01-03 09:00"],
    ["Call SITA tomorrow noon", "Call SITA | 2027-01-03 12:00"],
    ["Call SITA 12am tomorrow", "Call SITA | 2027-01-03 00:00"],
    ["Call SITA in 2 hours", "Call SITA | 2027-01-02 12:15"],
    ["Call SITA in 30 min", "Call SITA | 2027-01-02 10:45"],
    ["3pm call SITA on Friday", "call SITA | 2027-01-08 15:00"],
    ["明天下午3点跟SITA开会", "跟SITA开会 | 2027-01-03 15:00"],
    ["明天下午三点半开会", "开会 | 2027-01-03 15:30"],
    ["明天3点开会", "开会 | 2027-01-03 15:00"],
    ["明天上午10点15分开会", "开会 | 2027-01-03 10:15"],
    ["明晚8点开会", "开会 | 2027-01-03 20:00"],
    ["明早开会", "开会 | 2027-01-03 09:00"],
    ["明天下午开会", "开会 | 2027-01-03 14:00"],
    ["下午3:30开会", "开会 | 2027-01-02 15:30"],
    ["下周五晚上7点半吃饭", "吃饭 | 2027-01-08 19:30"],
    ["两小时后打电话", "打电话 | 2027-01-02 12:15"],
    ["半小时后打电话", "打电话 | 2027-01-02 10:45"],
  ])("%s", (text, out) => expect(dates(text)).toBe(out));

  it("leaves periods and numbers alone", () => {
    for (const text of ["Meeting 2pm to 4pm", "Look at 3 gates", "3点意见", "Ratio 16:90"]) expect(q(text)).toMatchObject({ item: text, matches: [] });
  });
});

describe("quick entry: project, section, category, priority, type", () => {
  it("Ronnie's example", () => {
    const r = q("Review the API tomorrow p1 #Work/Backend @dev follow up");
    expect(r).toMatchObject({ item: "Review the API", priority: "Urgent", projectId: "w", section: "Backend", category: "dev", target: "2027-01-03", taskType: "Follow up" });
    expect(r.targetTime).toBeUndefined();
    expect(r.matches.map((m) => [m.kind, m.says])).toEqual([
      ["due", "Sun 3 Jan 2027"],
      ["priority", "Urgent"],
      ["project", "W001 / Backend"],
      ["category", "dev"],
      ["type", "Follow up"],
    ]);
  });

  it("p1 to p4", () => {
    expect(["p1", "P2", "p3", "p4"].map((p) => q(`Pay ${p}`).priority)).toEqual(["Urgent", "Important", "Medium", "Low"]);
    expect(q("Pay p5 mp3 p12").priority).toBeUndefined();
  });

  it("# is a project by code or name, letter case ignored", () => {
    for (const t of ["#Work", "#work", "#w001"]) expect(q(`Chase PO ${t}`)).toMatchObject({ item: "Chase PO", projectId: "w" });
    expect(q("Chase PO #c0790-sp1").projectId).toBe("p2");
    expect(q("Chase PO #C0790 now")).toMatchObject({ projectId: "p1", item: "Chase PO now" });
    for (const t of ["#Changi T5 gates", "#changit5gates", "#Changi-T5-gates"]) expect(q(`Chase PO ${t}`)).toMatchObject({ item: "Chase PO", projectId: "p1" });
  });

  it("#project/section: a section in use whole, else one word", () => {
    expect(q("Pour #C0790/civil works fri")).toMatchObject({ item: "Pour", projectId: "p1", section: "Civil works", target: "2027-01-08" });
    expect(q("Pour #C0790/Handover docs")).toMatchObject({ item: "Pour docs", section: "Handover" });
    expect(q("Pour #C0790/")).toMatchObject({ item: "Pour", projectId: "p1" });
    expect(q("浇筑 #C0790/土建 周五")).toMatchObject({ item: "浇筑", section: "土建", target: "2027-01-08" });
  });

  it("a # that names no project, and @ in an address, stay in the name", () => {
    for (const text of ["Fix gate #3", "Pay #payment", "Mail a@b.com", "PO#4500", "A # b @ c", "Write to info@gunnebo.com", "More information needed"]) {
      expect(q(text)).toMatchObject({ item: text, matches: [] });
    }
  });

  it("@ is the category", () => {
    expect(q("Reply @EMAIL")).toMatchObject({ item: "Reply", category: "email" });
    expect(q("Walk @site visit now")).toMatchObject({ item: "Walk now", category: "Site visit" });
    expect(q("跟进发票 @付款 周五")).toMatchObject({ item: "跟进发票", category: "付款", target: "2027-01-08" });
    expect(q("Plan @monday")).toMatchObject({ item: "Plan", category: "monday" });
    expect(q("Plan @monday").target).toBeUndefined();
  });

  it("follow up and info are the type", () => {
    for (const t of ["follow up", "Follow-up", "followup"]) expect(q(`SITA invoice ${t}`)).toMatchObject({ item: "SITA invoice", taskType: "Follow up" });
    expect(q("New gate height info")).toMatchObject({ item: "New gate height", taskType: "Info" });
  });

  it("one of each: the last one; the others stay in the name", () => {
    expect(q("Ask @dev or @email p1 p3")).toMatchObject({ item: "Ask @dev or p1", category: "email", priority: "Medium" });
  });
});

describe("quick entry: back to plain text", () => {
  it("ignores what was dismissed and reads the next candidate", () => {
    const r = q("Send Friday report tomorrow 3pm");
    const due = r.matches.find((m) => m.kind === "due")!;
    expect(due.atoms).toEqual(["tomorrow", "3pm"]);
    expect(dates("Send Friday report tomorrow 3pm", { ignore: new Set(due.atoms) })).toBe("Send report tomorrow 3pm | 2027-01-08");
    expect(q("Pay @email", { ignore: new Set(["@email"]) })).toMatchObject({ item: "Pay @email", matches: [] });
    expect(q("Follow up with SITA", { ignore: new Set(["follow up"]) })).toMatchObject({ item: "Follow up with SITA", matches: [] });
  });

  it("an edited name: what was there before stays", () => {
    expect(q("Prepare Monday meeting info", { original: "Prepare Monday meeting info" }).matches).toEqual([]);
    expect(dates("Prepare Monday meeting friday", { original: "Prepare Monday meeting" })).toBe("Prepare Monday meeting | 2027-01-08");
  });

  it("without dates (a task with subtasks)", () => {
    expect(q("Install tomorrow @email", { dates: false })).toMatchObject({ item: "Install tomorrow", category: "email" });
  });

  it("only marks: no name is left", () => {
    expect(q("@email tomorrow").item).toBe("");
  });
});

describe("quick entry: fields and the open list", () => {
  it("only the fields that were typed", () => {
    expect(quickFields(q("Pay @email #work/Backend fri"))).toEqual({ item: "Pay", target: "2027-01-08", targetTime: "", section: "Backend", category: "email" });
    expect(quickFields(q("Pay"))).toEqual({ item: "Pay" });
  });

  it("knows the # or @ being typed", () => {
    expect(openMark("Pay #pa", 7)).toEqual({ sign: "#", from: 4, query: "pa" });
    expect(openMark("跟进@", 3)).toEqual({ sign: "@", from: 2, query: "" });
    expect(openMark("Pay #pa now", 11)).toBeNull();
    expect(openMark("Pay #C0790", 7)).toBeNull();
    expect(openMark("a@b", 3)).toBeNull();
  });
});
