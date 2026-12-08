"use client";

import { memo, useCallback, useRef } from "react";
import { useRouter } from "next/navigation";
import { Clock, X } from "lucide-react";
import { STATE_META, stateFromCode } from "@/domain/state";
import { isProjectFinished, PROJECT_STATUS_LABEL, type StateCode } from "@/domain/types";
import type { PortfolioColumn, PortfolioRow } from "@/server/queries";
import { cn } from "@/lib/utils";
import { ProgressMini } from "@/components/projects/status-pill";
import { seqLabel, type GridTooltipHandle, type TipTarget } from "./cell-tooltip";

/** Cell box: 20×20, with scroll margins so keyboard focus never hides under the sticky header or left block. */
const CELL =
  "relative mx-auto flex size-5 items-center justify-center rounded-[3px] outline-none scroll-mt-[84px] scroll-ml-[352px] scroll-mr-2 scroll-mb-2 hover:ring-1 hover:ring-foreground/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background";

const FILL: Record<StateCode, string> = {
  NS: "state-ns border border-[var(--s-border)] bg-[var(--s-bg)]",
  IP: "state-ip bg-[var(--s-solid)]",
  W: "state-w bg-[var(--s-solid)]",
  B: "state-b bg-[var(--s-solid)]",
  D: "state-d bg-[var(--s-solid)]",
  NA: "bg-muted-foreground/70",
};

export const HATCH_STYLE: React.CSSProperties = {
  backgroundImage:
    "repeating-linear-gradient(135deg, color-mix(in oklch, var(--muted-foreground) 55%, transparent) 0 1.5px, transparent 1.5px 4.5px)",
};

/** Readable text on each fill, in both themes. */
const ON_FILL_TEXT: Record<StateCode, string> = {
  NS: "text-[var(--s-fg)]",
  IP: "text-[var(--s-bg)]",
  W: "text-[var(--state-w-fg)] dark:text-[var(--state-w-bg)]",
  B: "text-[var(--s-bg)]",
  D: "text-[var(--s-bg)]",
  NA: "text-[var(--s-fg)]",
};

const CURRENT_DOT = "pointer-events-none absolute size-2 rounded-full bg-[var(--current-ring)] ring-[1.5px] ring-background";

function Glyph({ s }: { s: StateCode }) {
  // A second signal besides colour for the two states that need attention.
  if (s === "B")
    return (
      <span aria-hidden className="text-[11px] leading-none font-bold text-[var(--state-b-bg)]">
        !
      </span>
    );
  if (s === "W") return <Clock aria-hidden strokeWidth={2.75} className="size-3 text-[var(--state-w-fg)] dark:text-[var(--state-w-bg)]" />;
  // Not applicable: a solid grey square with a cross, so it reads as "out" at a glance.
  if (s === "NA") return <X aria-hidden strokeWidth={3} className="size-3.5 text-background" />;
  return null;
}

function cellHref(projectId: string, stepId: string): string {
  return `/projects/${encodeURIComponent(projectId)}?node=${encodeURIComponent(stepId)}`;
}

export type CellTarget = Extract<TipTarget, { kind: "cell" }>;

interface GridProps {
  columns: PortfolioColumn[];
  rows: PortfolioRow[];
  tooltip: React.RefObject<GridTooltipHandle | null>;
  /** A click (or Enter) on a milestone square: edit it in place. Ctrl/Cmd-click still opens the project. */
  onEditCell?: (target: CellTarget) => void;
}

/**
 * Portfolio grid: a plain table with projects as columns (sticky header: code, name, % done) and milestones as rows
 * (sticky left block: numbered milestone names, read left to right).
 * Every cell is a link to `/projects/{id}?node={stepId}`. One delegated set of listeners handles the
 * tooltip, clicks and the roving keyboard focus (arrow keys, Home/End, Enter), so hovering never re-renders it.
 */
export const PortfolioGrid = memo(function PortfolioGrid({ columns, rows, tooltip, onEditCell }: GridProps) {
  const router = useRouter();
  const scroller = useRef<HTMLDivElement>(null);
  const hovered = useRef<Element | null>(null);
  const otherCol = columns.length;

  const targetFor = useCallback(
    (el: HTMLElement): TipTarget | null => {
      const rect = el.getBoundingClientRect();
      if (el.dataset.h !== undefined) {
        const ci = Number(el.dataset.h);
        return { kind: "header", rect, column: ci >= 0 && ci < columns.length ? columns[ci] : null };
      }
      const row = rows[Number(el.dataset.r)];
      if (!row) return null;
      const ci = Number(el.dataset.c);
      if (ci === otherCol) return { kind: "other", rect, row };
      const column = columns[ci];
      if (!column) return null;
      const cell = row.cells[ci];
      return cell ? { kind: "cell", rect, row, column, cell } : { kind: "missing", rect, row, column };
    },
    [columns, rows, otherCol],
  );

  function tipFrom(target: EventTarget | null): HTMLElement | null {
    return target instanceof Element ? target.closest<HTMLElement>("[data-r][data-c],[data-h]") : null;
  }

  function onPointerOver(e: React.PointerEvent) {
    if (e.pointerType === "touch") return;
    const el = tipFrom(e.target);
    if (el === hovered.current) return;
    hovered.current = el;
    const t = el ? targetFor(el) : null;
    if (t) tooltip.current?.show(t);
    else tooltip.current?.hide();
  }

  function onPointerLeave() {
    hovered.current = null;
    tooltip.current?.hide();
  }

  function focusCell(r: number, c: number) {
    const root = scroller.current;
    if (!root) return;
    const next = root.querySelector<HTMLElement>(`[data-r="${r}"][data-c="${c}"]`);
    if (!next) return;
    root.querySelectorAll<HTMLElement>('[data-r][data-c][tabindex="0"]').forEach((el) => {
      if (el !== next) el.tabIndex = -1;
    });
    next.tabIndex = 0;
    next.focus();
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.altKey || e.metaKey) return;
    const el = e.target instanceof HTMLElement ? e.target.closest<HTMLElement>("[data-r][data-c]") : null;
    if (!el) return;
    let r = Number(el.dataset.r);
    let c = Number(el.dataset.c);
    const lastRow = rows.length - 1;
    // Milestones run down the rows and projects across the columns: r is the project, c the milestone.
    switch (e.key) {
      case "ArrowDown":
        c = Math.min(otherCol, c + 1);
        break;
      case "ArrowUp":
        c = Math.max(0, c - 1);
        break;
      case "ArrowRight":
        r = Math.min(lastRow, r + 1);
        break;
      case "ArrowLeft":
        r = Math.max(0, r - 1);
        break;
      case "Home":
        r = 0;
        if (e.ctrlKey) c = 0;
        break;
      case "End":
        r = lastRow;
        if (e.ctrlKey) c = otherCol;
        break;
      case "PageDown":
        c = Math.min(otherCol, c + 10);
        break;
      case "PageUp":
        c = Math.max(0, c - 10);
        break;
      case "Escape":
        tooltip.current?.hide();
        return;
      default:
        return;
    }
    e.preventDefault();
    focusCell(r, c);
  }

  function onFocus(e: React.FocusEvent) {
    const el = tipFrom(e.target);
    if (!el || el.dataset.r === undefined) return;
    // Roving tabindex: the last focused cell is the one Tab returns to.
    scroller.current?.querySelectorAll<HTMLElement>('[data-r][data-c][tabindex="0"]').forEach((x) => {
      if (x !== el) x.tabIndex = -1;
    });
    el.tabIndex = 0;
    if (e.target instanceof HTMLElement && e.target.matches(":focus-visible")) {
      const t = targetFor(el);
      if (t) tooltip.current?.show(t);
    }
  }

  function onBlur(e: React.FocusEvent) {
    if (!tipFrom(e.relatedTarget)) tooltip.current?.hide();
  }

  function onClick(e: React.MouseEvent) {
    const a = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>("a[href]") : null;
    if (!a || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    tooltip.current?.hide();
    if (onEditCell && a.dataset.r !== undefined && a.dataset.c !== undefined) {
      const t = targetFor(a);
      if (t?.kind === "cell") {
        onEditCell(t);
        return;
      }
    }
    router.push(a.getAttribute("href")!);
  }

  return (
    <div
      ref={scroller}
      className="relative min-h-0 flex-1 overflow-auto overscroll-contain"
      onPointerOver={onPointerOver}
      onPointerLeave={onPointerLeave}
      onScroll={() => tooltip.current?.hide()}
      onKeyDown={onKeyDown}
      onFocus={onFocus}
      onBlur={onBlur}
      onClick={onClick}
    >
      <table
        className="border-separate border-spacing-0 text-xs"
        aria-label="Portfolio: milestones by project"
        aria-rowcount={columns.length + 2}
      >
        <thead>
          <tr>
            <th
              scope="col"
              className="sticky top-0 left-0 z-30 h-[76px] w-[340px] min-w-[340px] border-r border-b bg-background px-3 pb-2 text-left align-bottom font-medium text-muted-foreground"
            >
              Milestone
            </th>
            {rows.map((row) => (
              <th
                key={row.projectId}
                scope="col"
                className="sticky top-0 z-20 h-[76px] w-[104px] min-w-[104px] max-w-[104px] border-r border-b border-r-border/60 bg-background px-1.5 pb-1.5 text-left align-bottom font-normal"
              >
                <a
                  href={`/projects/${encodeURIComponent(row.projectId)}`}
                  tabIndex={-1}
                  className="block truncate font-mono text-[11px] font-semibold hover:underline"
                  title={`${row.code} ${row.name}`}
                >
                  {row.code}
                </a>
                <div className="line-clamp-2 text-[11px] leading-tight" title={row.name}>
                  {row.name}
                </div>
                <div className="truncate text-[10px] text-muted-foreground" title={row.customer ?? undefined}>
                  {row.status !== "ACTIVE" ? PROJECT_STATUS_LABEL[row.status] : (row.customer ?? "No customer")}
                </div>
                <ProgressMini
                  pct={row.progress.pct}
                  done={row.progress.done}
                  applicable={row.progress.applicable}
                  barClassName="w-9"
                  className="mt-0.5 gap-1"
                />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {columns.map((col, ci) => {
            const tenth = col.seq % 10 === 0;
            const sep = tenth ? "border-b-border" : "border-b-border/60";
            return (
              <tr key={col.milestoneId} className="group/row">
                <th
                  scope="row"
                  data-h={ci}
                  className={cn(
                    "sticky left-0 z-10 h-6 w-[340px] min-w-[340px] max-w-[340px] border-r border-b bg-background px-3 text-left font-normal group-hover/row:bg-muted",
                    sep,
                  )}
                >
                  <span className="block truncate text-[12px] text-muted-foreground">
                    <span className="inline-block w-7 font-medium text-foreground tabular-nums">{seqLabel(col.seq)}</span>
                    <span className="text-foreground">{col.name}</span>
                  </span>
                </th>
                {rows.map((row, ri) => {
                  const cell = row.cells[ci];
                  const first = ri === 0 && ci === 0;
                  const tdClass = cn("border-r border-b border-r-border/40 p-px group-hover/row:bg-muted", sep);
                  if (!cell) {
                    const closed = isProjectFinished(row.status);
                    return (
                      <td key={row.projectId} className={tdClass}>
                        <a
                          href={`/projects/${encodeURIComponent(row.projectId)}`}
                          data-r={ri}
                          data-c={ci}
                          tabIndex={first ? 0 : -1}
                          aria-label={`${row.code}, ${seqLabel(col.seq)} ${col.name}: ${closed ? "not in this project" : "not in this project, sync from template to add it"}`}
                          className={cn(CELL, !closed && "border border-border")}
                          style={closed ? undefined : HATCH_STYLE}
                        >
                          {closed ? <span className="text-muted-foreground/70">—</span> : null}
                        </a>
                      </td>
                    );
                  }
                  const label = STATE_META[stateFromCode(cell.s)].label;
                  return (
                    <td key={row.projectId} className={tdClass}>
                      <a
                        href={cellHref(row.projectId, cell.id)}
                        data-r={ri}
                        data-c={ci}
                        tabIndex={first ? 0 : -1}
                        aria-label={`${row.code}, ${seqLabel(col.seq)} ${col.name}: ${cell.v && cell.v !== "—" ? `${cell.v}, ` : ""}${label}${cell.cur ? ", current" : ""}`}
                        className={cn(CELL, FILL[cell.s])}
                      >
                        <Glyph s={cell.s} />
                        {cell.cur ? <span className={CURRENT_DOT} aria-hidden /> : null}
                      </a>
                    </td>
                  );
                })}
              </tr>
            );
          })}
          <tr className="group/row">
            <th
              scope="row"
              data-h={-1}
              className="sticky left-0 z-10 h-7 w-[340px] min-w-[340px] max-w-[340px] border-t border-r border-b bg-background px-3 text-left text-[12px] font-medium group-hover/row:bg-muted"
            >
              Other steps
            </th>
            {rows.map((row, ri) => (
              <td key={row.projectId} className="border-t border-r border-b border-r-border/40 p-px group-hover/row:bg-muted">
                {row.other.count && row.other.stepIds[0] ? (
                  <a
                    href={cellHref(row.projectId, row.other.stepIds[0])}
                    data-r={ri}
                    data-c={otherCol}
                    tabIndex={-1}
                    aria-label={`${row.code}, other steps: ${row.other.count}${row.other.worst ? `, worst ${STATE_META[stateFromCode(row.other.worst)].label}` : ""}`}
                    className={cn(
                      CELL,
                      "w-auto min-w-5 px-1 text-[10px] font-semibold tabular-nums",
                      FILL[row.other.worst ?? "NS"],
                      ON_FILL_TEXT[row.other.worst ?? "NS"],
                    )}
                  >
                    {row.other.count}
                  </a>
                ) : (
                  <span
                    data-r={ri}
                    data-c={otherCol}
                    tabIndex={-1}
                    aria-label={`${row.code}, no other steps`}
                    className={cn(CELL, "text-muted-foreground/50")}
                  >
                    ·
                  </span>
                )}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  );
});
