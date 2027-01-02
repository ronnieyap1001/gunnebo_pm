/**
 * What the list under a task's name offers while # or @ is typed: projects (buckets), the sections of a project after
 * its "/", or categories. Pure functions (no React), so they are tested on their own.
 */
import { openMark, projectAt } from "@/domain/quickAdd";
import type { GanttProjectDTO } from "@/server/queries";

export type PickGroup = "Bucket" | "Section" | "Category";

export interface QuickPick {
  group: PickGroup;
  /** What goes after the # or @. */
  insert: string;
  /** Shown instead of it. */
  label?: string;
  /** Shown after it (a project's name). */
  hint?: string;
  /** Not in use yet: picking it makes it. */
  isNew?: boolean;
}

export interface QuickPicks {
  sign: "#" | "@";
  /** Where the # or @ is, and the text typed after it. */
  from: number;
  query: string;
  picks: QuickPick[];
  /** Enter takes this one (-1: Enter adds the task, because what is typed is already complete). */
  first: number;
}

const MAX = 8;

/** Those starting with the text first, then those with it elsewhere. */
function search<T>(all: readonly T[], q: string, texts: (t: T) => string[]): T[] {
  const starts: T[] = [];
  const contains: T[] = [];
  for (const t of all) {
    const l = texts(t).map((s) => s.toLowerCase());
    if (l.some((s) => s.startsWith(q))) starts.push(t);
    else if (l.some((s) => s.includes(q))) contains.push(t);
  }
  return [...starts, ...contains].slice(0, MAX);
}

/** Active projects first, then by code. */
const byUse = (a: GanttProjectDTO, b: GanttProjectDTO) =>
  Number(b.status === "ACTIVE") - Number(a.status === "ACTIVE") || a.code.localeCompare(b.code, "en-GB", { numeric: true, sensitivity: "base" });

/** The names in use that match, and the one typed when it is new. */
function names(group: PickGroup, used: readonly string[], typed: string, before: string, readable: RegExp): { picks: QuickPick[]; first: number } {
  const q = typed.toLowerCase();
  const picks: QuickPick[] = search(used, q, (s) => [s]).map((s) => ({ group, insert: before + s, label: s }));
  const known = picks.length;
  const exact = used.some((s) => s.toLowerCase() === q);
  // Typed in full: nothing left to pick.
  if (exact && known === 1) return { picks: [], first: -1 };
  const word = typed.replace(/[&/.,，;；-]+$/u, "");
  if (!exact && readable.test(word)) picks.push({ group, insert: before + word, label: word, isNew: true });
  return { picks, first: exact || !known || !q ? -1 : 0 };
}

export function quickPicks(
  text: string,
  caret: number,
  src: { projects: readonly GanttProjectDTO[]; categories: readonly string[]; sections: Readonly<Record<string, readonly string[]>> },
): QuickPicks | null {
  const mark = openMark(text, caret);
  if (!mark) return null;
  const done = (r: { picks: QuickPick[]; first: number }) => (r.picks.length ? { ...mark, ...r } : null);
  if (mark.sign === "@") return done(names("Category", src.categories, mark.query, "", /^\p{L}/u));

  const hit = projectAt(mark.query, src.projects);
  if (hit && mark.query[hit.length] === "/") {
    return done(names("Section", src.sections[hit.project.id] ?? [], mark.query.slice(hit.length + 1), `${hit.project.code}/`, /^[\p{L}\p{N}]/u));
  }
  const q = mark.query.toLowerCase();
  const found = search([...src.projects].sort(byUse), q, (p) => [p.code, p.name, p.customer ?? ""]);
  const exact = hit?.length === mark.query.length;
  if (exact && found.length === 1) return null;
  // "#3" + Enter adds "Fix gate #3"; it doesn't pick the first project with a 3.
  const number = /^\d{0,2}$/.test(q);
  return done({
    picks: found.map((p) => ({ group: "Bucket", insert: p.code, hint: p.name })),
    first: number || exact ? -1 : 0,
  });
}

/** The text with the # or @ word being typed replaced by a pick, and where the caret goes. */
export function applyPick(text: string, caret: number, p: QuickPicks, pick: QuickPick): { text: string; caret: number } {
  const tail = text.slice(caret).replace(/^ /, "");
  const head = `${text.slice(0, p.from)}${p.sign}${pick.insert} `;
  return { text: head + tail, caret: head.length };
}
