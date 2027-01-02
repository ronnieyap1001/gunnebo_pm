/**
 * Quick entry of tasks, as in Todoist: what is typed in a task's name fills in its fields and leaves the name. Ronnie's
 * rules (2 Jan 2027, from an earlier app):
 *
 *   Review the API tomorrow p1 #Work/Backend @dev follow up
 *   → "Review the API", due tomorrow, Urgent, project Work, section Backend, category dev, type Follow up
 *
 * - p1, p2, p3: Urgent, Important, Medium (and p4: Low, which this app also has).
 * - #project: a project by its code or name, letter case ignored; #project/section: its section too. A # that names no
 *   project stays in the name.
 * - @category: the category.
 * - "follow up" and "info": the task type.
 * - Dates and times, in English and Chinese (simplified and traditional), day first: see DAY_ATOMS and TIME_ATOMS.
 *   "next week" is seven days from today. A date is the due date; "from …", "starting …", "从…" is the start; "3 Jan to
 *   5 Jan" is both.
 *
 * Anything read wrongly can be turned back into plain text: its text goes in `ignore` and the rest is read again.
 * Words that only look like dates in this trade are left alone: SAT (site acceptance test), "3号门" (gate 3), "1:50" (a
 * scale), "1/2 inch", "last Friday", "every Monday".
 *
 * Pure functions: today and the time of day are parameters.
 */
import { addDays, addMonths, daysInMonth, formatYmd, weekStart, ymdFromParts } from "./dates";
import { canonicalTaskType, TASK_LIMITS, type Priority, type TaskType } from "./gantt";
import type { Ymd } from "./types";

export interface QuickProject {
  id: string;
  code: string;
  name: string;
}

export interface QuickContext {
  today: Ymd;
  /** The time of day now, "HH:mm": a time without a date is today, or tomorrow once it has passed. */
  now?: string;
  projects: readonly QuickProject[];
  /** Categories in use, and sections in use per project id: matched whole (they may have spaces), in their own spelling. */
  categories: readonly string[];
  sections: Readonly<Record<string, readonly string[]>>;
}

export interface QuickOptions {
  /** Texts not to read (lower case), from the `atoms` of matches the person turned back into plain text. */
  ignore?: ReadonlySet<string>;
  /** When a name is edited: what it was. Texts already in it stay plain. */
  original?: string;
  /** False leaves dates and times alone (tasks whose dates come from their subtasks). */
  dates?: boolean;
}

export type QuickKind = "due" | "start" | "range" | "project" | "category" | "priority" | "type";

/** A part of the text that was read as a field. */
export interface QuickMatch {
  kind: QuickKind;
  from: number;
  to: number;
  /** What to show for it: "Mon 4 Jan 2027, 15:00", "C0822 / Civil works", "email". */
  says: string;
  /** The texts to ignore to turn it back into plain text. */
  atoms: string[];
}

export interface QuickTask {
  /** The name without the parts that were read. */
  item: string;
  /** In the order of the text; they don't overlap. */
  matches: QuickMatch[];
  start?: Ymd;
  target?: Ymd;
  /** "HH:mm" */
  targetTime?: string;
  projectId?: string;
  section?: string;
  category?: string;
  priority?: Priority;
  taskType?: TaskType;
}

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

/** Not in the middle of a word, number, code or address. Chinese characters may come right before. */
const B = String.raw`(?<![\p{Script=Latin}\p{N}_#@/+.:\-])`;
const E = String.raw`(?![\p{Script=Latin}\p{N}_]|['’]s\b)`;

const MONTHS = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const MONTH_KEYS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const monthOf = (s: string) => MONTH_KEYS.indexOf(s.slice(0, 3).toLowerCase()) + 1;

const WEEKDAYS = "mon(?:day)?|tue(?:s(?:day)?)?|wed(?:s|nesday)?|thu(?:rs?(?:day)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?";
const WEEKDAY_KEYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const WEEKDAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const weekdayOf = (s: string) => WEEKDAY_KEYS.indexOf(s.slice(0, 3).toLowerCase());

const SMALL = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
const COUNT = `\\d{1,3}|an?|${SMALL.slice(1).join("|")}`;
function countOf(s: string): number {
  const l = s.toLowerCase();
  if (l === "a" || l === "an") return 1;
  const i = SMALL.indexOf(l);
  return i >= 0 ? i : Number(l);
}

const ZH_DIGITS = "〇一二三四五六七八九";
/** A number in digits or Chinese (up to 99). */
const ZH_COUNT = "\\d{1,3}|[一二两兩三四五六七八九十]{1,3}";
function zhCount(s: string): number {
  if (/^\d+$/.test(s)) return Number(s);
  const t = s.replace(/[两兩]/g, "二");
  const at = t.indexOf("十");
  if (at < 0) return t.length === 1 ? ZH_DIGITS.indexOf(t) : NaN;
  const tens = at === 0 ? 1 : ZH_DIGITS.indexOf(t.slice(0, at));
  const ones = at === t.length - 1 ? 0 : ZH_DIGITS.indexOf(t.slice(at + 1));
  return tens < 1 || ones < 0 ? NaN : tens * 10 + ones;
}
const ZH_WEEK = "(?:周|週|星期|礼拜|禮拜)";

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

type Period = "morning" | "noon" | "afternoon" | "evening";
/** The time of a part of the day when no hour is typed. */
const PERIOD_TIME: Readonly<Record<Period, string>> = { morning: "09:00", noon: "12:00", afternoon: "14:00", evening: "19:00" };

interface Day {
  day: Ymd;
  /** "tonight", "明早": with the hour that follows, or its usual time. */
  period?: Period;
  time?: string;
  /** "3-5 Jan": starts on this day. */
  since?: Ymd;
}

/** Day d of month m: this year, or next year once it has passed. */
function upcoming(m: number, d: number, today: Ymd): Ymd | null {
  const y = Number(today.slice(0, 4));
  // 29 February may be up to eight years away.
  for (let i = 0; i <= 8; i++) {
    const day = ymdFromParts(y + i, m, d);
    if (day && day >= today) return day;
  }
  return null;
}

/** The next month (this one included) in which day d is still to come. */
function upcomingDay(d: number, today: Ymd): Ymd | null {
  const first = `${today.slice(0, 7)}-01`;
  for (let i = 0; i <= 2; i++) {
    const [y, m] = addMonths(first, i).split("-").map(Number);
    const day = ymdFromParts(y, m, d);
    if (day && day >= today) return day;
  }
  return null;
}

const yearOf = (s: string) => (s.length === 2 ? 2000 + Number(s) : Number(s));
const monthEnd = (ymd: Ymd): Ymd => `${ymd.slice(0, 7)}-${String(daysInMonth(Number(ymd.slice(0, 4)), Number(ymd.slice(5, 7)))).padStart(2, "0")}`;
const nextMonth = (today: Ymd): Ymd => addMonths(`${today.slice(0, 7)}-01`, 1);

/** Weekday 0 (Monday) to 6: the next one to come (never today), or the one in the week `weeks` ahead. */
function weekday(i: number, today: Ymd, weeks: number): Ymd {
  const day = addDays(weekStart(today), i + 7 * weeks);
  return weeks === 0 && day <= today ? addDays(day, 7) : day;
}

function ahead(n: number, unit: string, today: Ymd): Ymd | null {
  if (!Number.isFinite(n)) return null;
  if (/^(?:m|个月|個月)/i.test(unit)) return addMonths(today, n);
  return addDays(today, /^(?:w|周|週|个|個|星期|礼拜|禮拜)/i.test(unit) ? 7 * n : n);
}

/** Now plus some minutes. */
function later(minutes: number, ctx: QuickContext): Day | null {
  if (!ctx.now || !Number.isFinite(minutes)) return null;
  const [h, m] = ctx.now.split(":").map(Number);
  const total = h * 60 + m + Math.round(minutes);
  return { day: addDays(ctx.today, Math.floor(total / 1440)), time: clock(Math.floor((total % 1440) / 60), total % 60) };
}

const clock = (h: number, m: number) => `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
const day = (d: Ymd | null): Day | null => (d ? { day: d } : null);

interface Atom<T> {
  re: RegExp;
  read: (m: RegExpExecArray, ctx: QuickContext, text: string) => T | null;
}

const en = (src: string) => new RegExp(`${B}(?:${src})${E}`, "giu");
const zh = (src: string) => new RegExp(src, "gu");

/** What follows a number that is a size, not a date. */
const NOT_SIZE = String.raw`(?!\s*(?:["″”]|inch|in\b|mm\b|cm\b|m\b|kg\b))`;
/** What follows "3号" when it is the name of a thing (gate 3, line 3, lift 3…), not a day. */
const ZH_THING = "(?!\\s*(?:门|門|闸|閘|机|機|线|線|楼|樓|柜|櫃|通道|口|车|車|位|仓|倉|台|电梯|電梯|房|库|庫|设备|設備|厂|廠|厅|廳|馆|館|站|码头|碼頭|桥|橋|柱|板|图|圖|样|樣|箱|单|單|文件))";

/** "SAT" is a site acceptance test, and "sat" and "sun" are words: they need something that makes them a day. */
function plainSatSun(word: string, m: RegExpExecArray, text: string): boolean {
  if (!/^(?:sat|sun)$/i.test(word)) return false;
  if (word === word.toUpperCase()) return true;
  return !(/(?:\b(?:by|on|due|before|until|till|from|to|starting)|-|–)\s*$/i.test(text.slice(0, m.index)) || /^,?\s*(?:at\s+)?\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm)\b/i.test(text.slice(m.index + m[0].length)));
}

/** Every way to write a day. Where two overlap, the one that starts first wins, then the longer one. */
const DAY_ATOMS: readonly Atom<Day>[] = [
  { re: en("today"), read: (_m, c) => day(c.today) },
  { re: en("eod"), read: (_m, c) => day(c.today) },
  { re: en("tonight"), read: (_m, c) => ({ day: c.today, period: "evening" }) },
  { re: en("tomorrow|tmrw?|tmw|tml"), read: (_m, c) => day(addDays(c.today, 1)) },
  { re: en("(?:the\\s+)?day\\s+after\\s+tomorrow"), read: (_m, c) => day(addDays(c.today, 2)) },
  {
    re: en(`(?:(this|coming|next)\\s+)?(${WEEKDAYS})`),
    read: (m, c, text) => (!m[1] && plainSatSun(m[2], m, text) ? null : day(weekday(weekdayOf(m[2]), c.today, m[1]?.toLowerCase() === "next" ? 1 : 0))),
  },
  { re: en("next\\s+week"), read: (_m, c) => day(addDays(c.today, 7)) },
  { re: en("next\\s+month"), read: (_m, c) => day(nextMonth(c.today)) },
  { re: en("next\\s+year"), read: (_m, c) => day(`${Number(c.today.slice(0, 4)) + 1}-01-01`) },
  { re: en("(this|next)\\s+weekend"), read: (m, c) => day(weekday(5, c.today, m[1].toLowerCase() === "next" ? 1 : 0)) },
  {
    re: en("(?:the\\s+)?end\\s+of\\s+(?:(?:the|this)\\s+)?(next\\s+)?(week|month|year)|eow|eom|month[\\s-]end"),
    read: (m, c) => {
      const unit = m[2]?.toLowerCase() ?? (/^eow$/i.test(m[0]) ? "week" : "month");
      const n = m[1] ? 1 : 0;
      if (unit === "year") return day(`${Number(c.today.slice(0, 4)) + n}-12-31`);
      // A week ends on Friday, unless that has passed.
      if (unit === "week") return day(addDays(weekStart(c.today), 4) < c.today && !n ? c.today : addDays(weekStart(c.today), 4 + 7 * n));
      return day(monthEnd(n ? nextMonth(c.today) : c.today));
    },
  },
  { re: en(`(?:with)?in\\s+(${COUNT})\\s*(days?|d|weeks?|wks?|w|months?|mths?)`), read: (m, c) => day(ahead(countOf(m[1]), m[2], c.today)) },
  { re: en(`(${COUNT})\\s+(days?|weeks?|months?)\\s+(?:later|from\\s+(?:now|today))`), read: (m, c) => day(ahead(countOf(m[1]), m[2], c.today)) },
  { re: en("\\+\\s?(\\d{1,3})\\s?(days?|d|weeks?|wks?|w|months?|mths?)"), read: (m, c) => day(ahead(Number(m[1]), m[2], c.today)) },
  {
    re: en(`(?:with)?in\\s+(${COUNT}|half\\s+an)\\s*(hours?|hrs?|h|minutes?|mins?)`),
    read: (m, c) => later((/^half/i.test(m[1]) ? 0.5 : countOf(m[1])) * (/^h/i.test(m[2]) ? 60 : 1), c),
  },
  { re: en("(\\d{4})-(\\d{1,2})-(\\d{1,2})"), read: (m) => day(ymdFromParts(Number(m[1]), Number(m[2]), Number(m[3]))) },
  { re: en("(\\d{1,2})/(\\d{1,2})/(\\d{4}|\\d{2})"), read: (m) => day(ymdFromParts(yearOf(m[3]), Number(m[2]), Number(m[1]))) },
  { re: en("(\\d{1,2})([.-])(\\d{1,2})\\2(\\d{4})"), read: (m) => day(ymdFromParts(Number(m[4]), Number(m[3]), Number(m[1]))) },
  {
    re: en(`(\\d{1,2})/(\\d{1,2})(?![/\\d])${NOT_SIZE}`),
    read: (m, c) => (m[0] === "24/7" ? null : day(upcoming(Number(m[2]), Number(m[1]), c.today))),
  },
  {
    re: en(`(\\d{1,2})(?:st|nd|rd|th)?\\s*[-–]\\s*(\\d{1,2})(?:st|nd|rd|th)?\\s*(${MONTHS})\\.?(?:,?\\s*(\\d{4}))?`),
    read: (m, c) => {
      const month = monthOf(m[3]);
      const to = m[4] ? ymdFromParts(Number(m[4]), month, Number(m[2])) : upcoming(month, Number(m[2]), c.today);
      const since = to && ymdFromParts(Number(to.slice(0, 4)), month, Number(m[1]));
      return to && since && since < to ? { day: to, since } : null;
    },
  },
  {
    re: en(`(\\d{1,2})(?:st|nd|rd|th)?(?:\\s+of)?[\\s-]*(${MONTHS})\\.?(?:,?[\\s-]*(\\d{4}))?`),
    read: (m, c) => day(m[3] ? ymdFromParts(Number(m[3]), monthOf(m[2]), Number(m[1])) : upcoming(monthOf(m[2]), Number(m[1]), c.today)),
  },
  {
    re: en(`(${MONTHS})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?![:/.]\\d)(?:,?\\s*(\\d{4}))?`),
    read: (m, c) => day(m[3] ? ymdFromParts(Number(m[3]), monthOf(m[1]), Number(m[2])) : upcoming(monthOf(m[1]), Number(m[2]), c.today)),
  },
  {
    // "by the 15th", but not "on the 3rd floor" or "15th floor".
    re: en("(?<=\\b(?:by|on|due|before)\\s+)(?:the\\s+)?(\\d{1,2})(?:st|nd|rd|th)(?=\\s*(?:$|[,.;#@]|at\\b|\\d))"),
    read: (m, c) => day(upcomingDay(Number(m[1]), c.today)),
  },

  { re: zh("今天|今日"), read: (_m, c) => day(c.today) },
  { re: zh("今晚"), read: (_m, c) => ({ day: c.today, period: "evening" }) },
  { re: zh("明天|明日"), read: (_m, c) => day(addDays(c.today, 1)) },
  { re: zh("明晚"), read: (_m, c) => ({ day: addDays(c.today, 1), period: "evening" }) },
  { re: zh("明早"), read: (_m, c) => ({ day: addDays(c.today, 1), period: "morning" }) },
  { re: zh("大[后後]天"), read: (_m, c) => day(addDays(c.today, 3)) },
  { re: zh("[后後]天"), read: (_m, c) => day(addDays(c.today, 2)) },
  {
    // Not "一周五次" (five times a week).
    re: zh(`(?<![一二两兩三四五六七八九十\\d几幾])(?:(下下|下|这|這|本)?(?:个|個)?)${ZH_WEEK}([一二三四五六日天末])(?!次)`),
    read: (m, c) => day(weekday(m[2] === "末" ? 5 : m[2] === "日" || m[2] === "天" ? 6 : ZH_DIGITS.indexOf(m[2]) - 1, c.today, m[1] === "下下" ? 2 : m[1] === "下" ? 1 : 0)),
  },
  { re: zh(`(下下|下)(?:个|個)?${ZH_WEEK}(?![一二三四五六日天末])`), read: (m, c) => day(addDays(c.today, 7 * m[1].length)) },
  {
    re: zh(`下(?:个|個)?月(?:(${ZH_COUNT})[号號日]?|底)?`),
    read: (m, c) => {
      const first = nextMonth(c.today);
      if (m[0].endsWith("底")) return day(monthEnd(first));
      return day(m[1] ? ymdFromParts(Number(first.slice(0, 4)), Number(first.slice(5, 7)), zhCount(m[1])) : first);
    },
  },
  { re: zh("(?:(?:这|這|本)(?:个|個)?)?月底"), read: (_m, c) => day(monthEnd(c.today)) },
  { re: zh("年底"), read: (_m, c) => day(`${c.today.slice(0, 4)}-12-31`) },
  {
    re: zh(`(?<!\\d)(?:(\\d{4})年)?(${ZH_COUNT})月(${ZH_COUNT})[日号號]?`),
    read: (m, c) => day(m[1] ? ymdFromParts(Number(m[1]), zhCount(m[2]), zhCount(m[3])) : upcoming(zhCount(m[2]), zhCount(m[3]), c.today)),
  },
  { re: zh(`(?<![\\d月第#\\p{Script=Latin}-])(\\d{1,2})[号號日]${ZH_THING}`), read: (m, c) => day(upcomingDay(Number(m[1]), c.today)) },
  {
    re: zh(`(${ZH_COUNT})(天|日|周|週|(?:个|個)?(?:星期|礼拜|禮拜)|个月|個月)(?:之|以)?[后後内內]`),
    read: (m, c) => day(ahead(zhCount(m[1]), m[2], c.today)),
  },
  {
    re: zh(`(半|${ZH_COUNT})(?:个|個)?(小时|小時|钟头|鐘頭|分钟|分鐘)(?:之|以)?[后後内內]`),
    read: (m, c) => later((m[1] === "半" ? 0.5 : zhCount(m[1])) * (m[2].startsWith("分") ? 1 : 60), c),
  },
];

// ---------------------------------------------------------------------------
// Times
// ---------------------------------------------------------------------------

interface Hour {
  h: number;
  m: number;
  /** Already on the 24-hour clock, or with am / pm / 下午: no guessing. */
  exact: boolean;
  /** Only a time beside a date ("fri at 3", "tomorrow noon"). */
  weak: boolean;
}

const hour = (h: number, m: number, exact: boolean, weak = false): Hour | null => (h >= 0 && h <= 23 && m >= 0 && m <= 59 ? { h, m, exact, weak } : null);

function halfDay(h: number, p: Period | "am" | "pm"): number {
  if (p === "am") return h >= 1 && h <= 12 ? h % 12 : NaN;
  if (p === "pm") return h >= 1 && h <= 12 ? (h % 12) + 12 : NaN;
  if (p === "morning") return h;
  if (p === "noon") return h < 11 ? h + 12 : h;
  // 晚上12点 is the next day: left alone.
  if (p === "evening" && h === 12) return NaN;
  return h < 12 ? h + 12 : h;
}

const ZH_PERIOD: Readonly<Record<string, Period>> = { 早上: "morning", 上午: "morning", 早: "morning", 中午: "noon", 下午: "afternoon", 傍晚: "evening", 晚上: "evening", 晚: "evening" };

const TIME_ATOMS: readonly Atom<Hour>[] = [
  {
    re: en("(\\d{1,2})(?:[:.](\\d{2}))?\\s*([ap])\\.?m\\.?"),
    read: (m) => hour(halfDay(Number(m[1]), m[3].toLowerCase() === "a" ? "am" : "pm"), Number(m[2] ?? 0), true),
  },
  // One-digit hours may be scales (1:50): only beside a date or after "at".
  { re: en("(\\d{1,2}):(\\d{2})(?![:\\d])"), read: (m, _c, text) => hour(Number(m[1]), Number(m[2]), m[1].length === 2, m[1].length < 2 && !/\bat\s+$/i.test(text.slice(0, m.index))) },
  { re: en("(\\d{2})(\\d{2})\\s?h(?:rs?|ours)?"), read: (m) => hour(Number(m[1]), Number(m[2]), true) },
  { re: en("(?<=\\bat\\s+)(\\d{1,2})(?![:.]\\d)"), read: (m, _c, text) => hour(Number(m[1]), 0, false, !/^\s*(?:$|[,;#@])/.test(text.slice(m.index + m[0].length))) },
  { re: en("noon"), read: () => hour(12, 0, true, true) },
  {
    re: zh(`(早上|上午|早|中午|下午|傍晚|晚上|晚)?\\s*(?<![\\d:：.])(${ZH_COUNT})(?:[点點](?:(半)|(?:过|過)?(一刻|三刻)|(?:过|過)?(${ZH_COUNT})分?|整)?[钟鐘]?|[:：](\\d{2})(?![:：\\d]))`),
    read: (m, _c, text) => {
      const colon = m[6] !== undefined;
      const p = m[1] ? ZH_PERIOD[m[1]] : undefined;
      // "10:30" and "1:50" without 上午 / 下午 are read above; the full-width colon only here.
      if (colon && !p && !m[0].includes("：")) return null;
      // "3点意见": three points, not three o'clock.
      if (!p && /^\s*(?:意见|意見|建议|建議|要求|问题|問題|内容|內容|原因|说明|說明|注意)/.test(text.slice(m.index + m[0].length))) return null;
      const minute = colon ? Number(m[6]) : m[3] ? 30 : m[4] ? (m[4] === "一刻" ? 15 : 45) : m[5] ? zhCount(m[5]) : 0;
      const h = zhCount(m[2]);
      return p ? hour(halfDay(h, p), minute, true) : hour(h, minute, false, !/^\d/.test(m[2]));
    },
  },
];

/** A part of the day right after a date: "tomorrow morning", "明天下午" (an hour after it is read with TIME_ATOMS). */
const PERIOD_AFTER = /^\s*(?:(?:in\s+the\s+)?(morning|afternoon|evening|night)(?!\p{Script=Latin})|(早上|上午|中午|下午|傍晚|晚上))/iu;

// ---------------------------------------------------------------------------
// Finding dates and times in a text
// ---------------------------------------------------------------------------

interface Hit<T> {
  value: T;
  from: number;
  to: number;
  /** The atom itself (from and to may take in "by", "前" and so on). */
  raw: string;
}

function findAll<T>(atoms: readonly Atom<T>[], text: string, ctx: QuickContext, skip: (raw: string) => boolean): Hit<T>[] {
  const found: Hit<T>[] = [];
  for (const a of atoms) {
    a.re.lastIndex = 0;
    for (let m = a.re.exec(text); m; m = a.re.exec(text)) {
      if (!m[0]) {
        a.re.lastIndex++;
        continue;
      }
      const value = a.read(m, ctx, text);
      const lead = m[0].length - m[0].trimStart().length;
      const raw = m[0].trim();
      if (value && !skip(raw)) found.push({ value, from: m.index + lead, to: m.index + lead + raw.length, raw });
    }
  }
  found.sort((a, b) => a.from - b.from || b.to - a.to);
  // No overlaps: the first, then the longest.
  const out: Hit<T>[] = [];
  for (const h of found) if (!out.length || h.from >= out[out.length - 1].to) out.push(h);
  return out;
}

/** Words that make a date something else: the past, or a repetition (the app has no recurring tasks). */
const NOT_DUE_BEFORE = /(?:\b(?:last|past|previous|every|each|since)\s+|[上每](?:个|個|一个)?)$/iu;
const DUE_BEFORE = /(?:\b(?:no[t]?\s+later\s+than|due(?:\s+(?:on|by))?|by|on|before|until|till)\s+(?:the\s+)?|(?:截止(?:到|日期)?|最迟|最遲|最晚|[在于於到])\s*[:：]?\s*)$/iu;
const START_BEFORE = /(?:\b(?:from|start(?:ing|s)?(?:\s+(?:on|from))?)\s+|[从從自]\s*)$/iu;
const DUE_AFTER = /^\s*(?:(?:之|以)?前(?!\p{N})|截止)/u;
const START_AFTER = /^\s*(?:开始|開始|起)(?!来|來)/u;
const RANGE_BETWEEN = /^\s*(?:-|–|—|~|～|to|until|till|through|到|至)\s*$/iu;

interface DateFound {
  kind: "due" | "start" | "range";
  from: number;
  to: number;
  start?: Ymd;
  target?: Ymd;
  time?: string;
  atoms: string[];
}

function findDates(text: string, ctx: QuickContext, skip: (raw: string) => boolean): DateFound[] {
  const days = findAll(DAY_ATOMS, text, ctx, skip).filter((h) => !NOT_DUE_BEFORE.test(text.slice(0, h.from)) && !/^的/.test(text.slice(h.to)));
  // Without the dates (same length), so that "明晚8点" is not read as "晚8点".
  const noDays = days.reduce((s, d) => s.slice(0, d.from) + "\u0001".repeat(d.to - d.from) + s.slice(d.to), text);
  let times = findAll(TIME_ATOMS, noDays, ctx, skip);
  // "2pm to 4pm" is not one time: it stays in the name.
  times = times.filter((t, i) => !(times[i + 1] && RANGE_BETWEEN.test(text.slice(t.to, times[i + 1].from))) && !(times[i - 1] && RANGE_BETWEEN.test(text.slice(times[i - 1].to, t.from))));

  interface Candidate extends DateFound {
    led: boolean;
    period?: Period;
  }
  const list: Candidate[] = [];
  for (let i = 0; i < days.length; i++) {
    const a = days[i];
    const b = days[i + 1];
    let c: Candidate;
    if (b && !a.value.since && !b.value.since && RANGE_BETWEEN.test(text.slice(a.to, b.from))) {
      let end = b.value.day;
      // "28 Dec to 3 Jan", "Mon to Wed": the end comes after the start.
      if (end < a.value.day) end = findAll(DAY_ATOMS, b.raw, { ...ctx, today: a.value.day }, () => false)[0]?.value.day ?? end;
      c = { kind: "range", from: a.from, to: b.to, start: a.value.day, target: end, time: b.value.time, period: b.value.period, atoms: [a.raw, b.raw], led: false };
      i++;
    } else {
      c = { kind: a.value.since ? "range" : "due", from: a.from, to: a.to, start: a.value.since, target: a.value.day, time: a.value.time, period: a.value.period, atoms: [a.raw], led: false };
    }

    const after = PERIOD_AFTER.exec(text.slice(c.to));
    const clockNext = after && times.some((t) => t.from >= c.to && t.from < c.to + after[0].length);
    if (after && !clockNext && !c.time) {
      const word = (after[1] ?? after[2]).toLowerCase();
      c.period = after[1] ? (word === "night" ? "evening" : (word as Period)) : ZH_PERIOD[word];
      c.to += after[0].length;
    }

    if (!c.time) {
      // The time beside it: "fri 3pm", "3pm on Fri", "明天下午3点".
      const beside =
        times.find((t) => t.from >= c.to && /^[\s,，]*(?:at\s*|@\s*|在)?$/iu.test(text.slice(c.to, t.from))) ??
        [...times].reverse().find((t) => t.to <= c.from && /^[\s,，]*(?:on\s+|by\s+|的)?$/iu.test(text.slice(t.to, c.from)));
      if (beside) {
        const v = beside.value;
        const h = v.exact ? v.h : c.period ? halfDay(v.h, c.period) : usualHour(v.h);
        if (hour(h, v.m, true)) {
          c.time = clock(h, v.m);
          c.atoms.push(beside.raw);
          c.from = Math.min(c.from, atBefore(text, beside.from));
          c.to = Math.max(c.to, beside.to);
          times = times.filter((t) => t !== beside);
        }
      } else if (c.period) c.time = PERIOD_TIME[c.period];
    }

    const before = text.slice(0, c.from);
    const startAfter = START_AFTER.exec(text.slice(c.to));
    const startBefore = START_BEFORE.exec(before);
    if (startBefore || startAfter) {
      if (startBefore) c.from -= startBefore[0].length;
      if (startAfter) c.to += startAfter[0].length;
      // A start has no time of day.
      if (c.kind === "due" && !c.time) c = { ...c, kind: "start", start: c.target, target: undefined };
    } else {
      const dueBefore = DUE_BEFORE.exec(before);
      const dueAfter = DUE_AFTER.exec(text.slice(c.to));
      if (dueBefore) c.from -= dueBefore[0].length;
      if (dueAfter) c.to += dueAfter[0].length;
      c.led = Boolean(dueBefore ?? dueAfter);
      // "Move the meeting to Friday": no "to" left hanging at the end of the name.
      if (!c.led && rest(text.slice(c.to))) c.from -= /\bto\s+$/i.exec(before)?.[0].length ?? 0;
    }
    list.push(c);
  }

  // One due date: the one introduced as such ("by Friday"), else one at the end or the start of the text, else the last.
  const rank = (c: { from: number; to: number; led: boolean }) => (c.led ? 3 : 0) + (rest(text.slice(c.to)) ? 2 : rest(text.slice(0, c.from)) ? 1 : 0);
  const best = <C extends { from: number; to: number; led: boolean }>(cs: C[]) => cs.reduce<C | undefined>((a, b) => (a && rank(a) > rank(b) ? a : b), undefined);
  const due = best(list.filter((c) => c.kind !== "start"));
  const start = due?.kind === "range" ? undefined : best(list.filter((c) => c.kind === "start"));

  if (!due?.time) {
    const t = best(times.filter((x) => !x.value.weak).map((x) => ({ ...x, from: atBefore(text, x.from), led: false })));
    if (t) {
      const time = clock(t.value.exact ? t.value.h : usualHour(t.value.h), t.value.m);
      if (due) {
        // Elsewhere in the text than the date: two parts, one due date.
        return [start, { ...due, time }, { kind: "due" as const, from: t.from, to: t.to, target: due.target, time, atoms: [t.raw] }].filter((x) => x !== undefined);
      }
      const target = ctx.now && time <= ctx.now ? addDays(ctx.today, 1) : ctx.today;
      return [start, { kind: "due" as const, from: t.from, to: t.to, target, time, atoms: [t.raw] }].filter((x) => x !== undefined);
    }
  }
  return [start, due].filter((x) => x !== undefined);
}

/** "3" and "3点" in working hours: 1 to 6 are in the afternoon. */
const usualHour = (h: number) => (h >= 1 && h <= 6 ? h + 12 : h);
/** Takes in an "at" before a time. */
const atBefore = (text: string, from: number) => from - (/(?:\bat\s+|在)$/iu.exec(text.slice(0, from))?.[0].length ?? 0);
/** Nothing left but punctuation and other recognised parts. */
const rest = (s: string) => /^(?:\s|[,，.。;；!！]|[#@]\S+|\bp[1-4]\b)*$/iu.test(s);

// ---------------------------------------------------------------------------
// #project/section, @category, p1, follow up
// ---------------------------------------------------------------------------

const WORD_BEFORE = /[\p{Script=Latin}\p{N}_#@&/]$/u;
const WORD = /^[\p{L}\p{N}][\p{L}\p{N}_&.-]*/u;
/** One word, without the full stop or comma that ends the sentence. */
const wordAt = (text: string) => WORD.exec(text)?.[0].replace(/[&.-]+$/, "") ?? "";

/** The longest known name the text starts with, as a whole word. */
function knownAt(text: string, known: readonly string[]): string | undefined {
  const l = text.toLowerCase();
  let out: string | undefined;
  for (const name of known) {
    const n = name.toLowerCase();
    if (n && l.startsWith(n) && !/^[\p{L}\p{N}_]|^-[\p{L}\p{N}]/u.test(l.slice(n.length)) && n.length > (out?.length ?? 0)) out = name;
  }
  return out;
}

const squash = (s: string) => s.toLowerCase().replace(/[\s_-]+/g, "");

/**
 * The project a text after # starts with, and how much of the text names it: its code or its name; a name with spaces
 * also without them ("#ChangiT5", "#changi-t5").
 */
export function projectAt(text: string, projects: readonly QuickProject[]): { project: QuickProject; length: number } | null {
  const known = knownAt(text, projects.flatMap((p) => [p.code, p.name]));
  const byName = (n: string) => projects.find((p) => p.code.toLowerCase() === n.toLowerCase()) ?? projects.find((p) => p.name.toLowerCase() === n.toLowerCase());
  const exact = known ? byName(known) : undefined;
  if (known && exact) return { project: exact, length: known.length };
  const word = wordAt(text);
  const loose = word ? projects.find((p) => squash(p.code) === squash(word) || squash(p.name) === squash(word)) : undefined;
  return loose ? { project: loose, length: word.length } : null;
}

const PRIORITY_KEYS: Readonly<Record<string, Priority>> = { p1: "Urgent", p2: "Important", p3: "Medium", p4: "Low" };

interface Mark extends QuickMatch {
  projectId?: string;
  /** The section, category, priority or type itself. */
  value?: string;
}

function findMarks(text: string, ctx: QuickContext, skip: (raw: string) => boolean): Mark[] {
  const out: Mark[] = [];
  const add = (m: Omit<Mark, "atoms">) => {
    const raw = text.slice(m.from, m.to);
    if (!skip(raw) && !out.some((x) => m.from < x.to && m.to > x.from)) out.push({ ...m, atoms: [raw] });
  };
  for (const m of text.matchAll(/[#@]/g)) {
    const from = m.index;
    if (WORD_BEFORE.test(text.slice(0, from))) continue;
    const after = text.slice(from + 1);
    if (m[0] === "@") {
      const name = knownAt(after, ctx.categories) ?? wordAt(after);
      // "@3pm" is a time.
      if (/^\p{L}/u.test(name) && name.length <= TASK_LIMITS.category) add({ kind: "category", from, to: from + 1 + name.length, says: name, value: name });
      continue;
    }
    const hit = projectAt(after, ctx.projects);
    if (!hit) continue;
    let to = from + 1 + hit.length;
    let section: string | undefined;
    if (text[to] === "/") {
      const rest = text.slice(to + 1);
      section = (knownAt(rest, ctx.sections[hit.project.id] ?? []) ?? wordAt(rest)).slice(0, TASK_LIMITS.section) || undefined;
      to += 1 + (section?.length ?? 0);
    }
    add({ kind: "project", from, to, says: section ? `${hit.project.code} / ${section}` : hit.project.code, projectId: hit.project.id, value: section });
  }
  for (const m of text.matchAll(new RegExp(`${B}p[1-4]${E}`, "giu"))) {
    const p = PRIORITY_KEYS[m[0].toLowerCase()];
    add({ kind: "priority", from: m.index, to: m.index + 2, says: p, value: p });
  }
  // Not "info@gunnebo.com" or "info-sheet".
  for (const m of text.matchAll(new RegExp(`${B}(?:follow[\\s-]?up|info)${E}(?![@.-]\\p{L})`, "giu"))) {
    const t = canonicalTaskType(m[0])!;
    add({ kind: "type", from: m.index, to: m.index + m[0].length, says: t, value: t });
  }
  return out.sort((a, b) => a.from - b.from);
}

// ---------------------------------------------------------------------------
// The task
// ---------------------------------------------------------------------------

/** "Mon 4 Jan 2027" */
export function dayLabel(ymd: Ymd): string {
  let i = 0;
  while (i < 6 && addDays(weekStart(ymd), i) !== ymd) i++;
  return `${WEEKDAY_NAMES[i]} ${formatYmd(ymd)}`;
}

/** Reads a task typed in one line. */
export function parseQuickTask(text: string, ctx: QuickContext, opts: QuickOptions = {}): QuickTask {
  const original = opts.original?.toLowerCase() ?? "";
  const skip = (raw: string) => {
    const r = raw.toLowerCase();
    return Boolean(opts.ignore?.has(r)) || (original !== "" && original.includes(r));
  };
  const marks = findMarks(text, ctx, skip);
  // A task has one of each: the last one counts, the others stay in the name.
  const last = (kind: QuickKind) => marks.filter((m) => m.kind === kind).at(-1);
  const project = last("project");
  const category = last("category");
  const priority = last("priority");
  const type = last("type");
  const used: QuickMatch[] = [project, category, priority, type].filter((m) => m !== undefined);

  // Marks are blanked out (same length), so nothing in "#3-Jan-list" or "@May" is read as a date.
  const blank = marks.reduce((s, m) => s.slice(0, m.from) + "#".padEnd(m.to - m.from, "_") + s.slice(m.to), text);
  const dates = opts.dates === false ? [] : findDates(blank, ctx, skip);
  for (const d of dates) {
    const due = d.target ? `${dayLabel(d.target)}${d.time ? `, ${d.time}` : ""}` : "";
    used.push({ kind: d.kind, from: d.from, to: d.to, says: d.kind === "range" ? `${dayLabel(d.start!)} – ${due}` : d.kind === "start" ? `Starts ${dayLabel(d.start!)}` : due, atoms: d.atoms });
  }
  used.sort((a, b) => a.from - b.from);

  const due = dates.find((d) => d.target);
  const out: QuickTask = { item: nameWithout(text, used), matches: used.map(({ kind, from, to, says, atoms }) => ({ kind, from, to, says, atoms: atoms.map((a) => a.toLowerCase()) })) };
  const start = dates.find((d) => d.start)?.start;
  if (start) out.start = start;
  if (due?.target) out.target = due.target;
  if (due?.time) out.targetTime = due.time;
  if (project) out.projectId = project.projectId;
  if (project?.value) out.section = project.value;
  if (category) out.category = category.value;
  if (priority) out.priority = priority.value as Priority;
  if (type) out.taskType = type.value as TaskType;
  return out;
}

/** The text without the matches, tidied: no double spaces, no marks left hanging. */
function nameWithout(text: string, matches: readonly QuickMatch[]): string {
  if (!matches.length) return text.replace(/\s+/g, " ").trim();
  let s = "";
  let at = 0;
  for (const m of matches) {
    s += text.slice(at, m.from);
    at = m.to;
  }
  s += text.slice(at);
  return s
    .replace(/\s+/g, " ")
    .replace(/ +([,，;；。])/g, "$1")
    .replace(/([,，;；])(?:\s*[,，;；])+/g, "$1")
    .replace(/^[\s,，;；:：–-]+|[\s,，;；:：–-]+$/g, "")
    .replace(/\(\s*\)|（\s*）/g, "")
    .trim();
}

/** The task fields a quick entry fills in (the project is not a field: a task is added to it or moved there). */
export function quickFields(q: QuickTask): Record<string, unknown> {
  return {
    item: q.item,
    ...(q.start ? { start: q.start } : {}),
    ...(q.target ? { target: q.target, targetTime: q.targetTime ?? "" } : {}),
    ...(q.section ? { section: q.section } : {}),
    ...(q.category ? { category: q.category } : {}),
    ...(q.priority ? { priority: q.priority } : {}),
    ...(q.taskType ? { taskType: q.taskType } : {}),
  };
}

// ---------------------------------------------------------------------------
// The list under the text while typing #… or @…
// ---------------------------------------------------------------------------

/** The # or @ being typed at the caret, or null. */
export function openMark(text: string, caret: number): { sign: "#" | "@"; from: number; query: string } | null {
  const before = text.slice(0, caret);
  const m = /([#@])([^\s#@]*)$/u.exec(before);
  if (!m || WORD_BEFORE.test(before.slice(0, m.index))) return null;
  // The caret is at the end of the word, not inside it.
  if (/^[^\s#@,，;；]/u.test(text.slice(caret))) return null;
  return { sign: m[1] as "#" | "@", from: m.index, query: m[2] };
}
