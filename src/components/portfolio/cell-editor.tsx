"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowUpRight, Loader2, StickyNote } from "lucide-react";
import { formatInstant } from "@/domain/dates";
import type { Value } from "@/domain/types";
import type { CellDetails } from "@/server/queries";
import { newOpId } from "@/lib/write-queue";
import { Button } from "@/components/ui/button";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { StateBadge } from "@/components/state/state-badge";
import { ValueEditor } from "@/components/fields/value-editor";
import { callAction, toastFailure } from "@/components/shell/action-call";
import { cellDetailsAction } from "@/app/(app)/projects/portfolio/actions";
import { addNoteAction, setStepNotApplicableAction, setStepValueAction } from "@/app/(app)/projects/[id]/actions";
import { seqLabel } from "./cell-tooltip";
import type { CellTarget } from "./portfolio-grid";

/**
 * Edit one Portfolio square in place: its value (which decides its status), Not applicable, and a note. Notes carry
 * their date and time. Every save refreshes the grid through `onSaved`.
 */
export function CellEditor({
  target,
  timeZone,
  onClose,
  onSaved,
}: {
  target: CellTarget | null;
  timeZone: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [details, setDetails] = useState<CellDetails | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState("");
  const [addingNote, setAddingNote] = useState(false);
  const stepId = target?.cell.id ?? null;

  async function load(id: string) {
    const r = await callAction(() => cellDetailsAction(id), { retries: 1 });
    if (r.ok) {
      setDetails(r.data);
      setLoadError(r.data ? null : "This milestone was removed from the project.");
    } else setLoadError(r.error);
  }

  useEffect(() => {
    setDetails(null);
    setLoadError(null);
    setNote("");
    if (stepId) void load(stepId);
  }, [stepId]);

  async function saveValue(value: Value | null) {
    if (!details) return;
    const opId = newOpId();
    setSaving(true);
    const r = await callAction(() => setStepValueAction(opId, { stepId: details.stepId, value, expectedRev: details.rev }));
    setSaving(false);
    if (!r.ok) return toastFailure(r, { title: "Couldn't save the change" });
    await load(details.stepId);
    onSaved();
  }

  async function saveNotApplicable(notApplicable: boolean) {
    if (!details) return;
    const opId = newOpId();
    setSaving(true);
    const r = await callAction(() => setStepNotApplicableAction(opId, { stepId: details.stepId, notApplicable, expectedRev: details.rev }));
    setSaving(false);
    if (!r.ok) return toastFailure(r, { title: "Couldn't save the change" });
    await load(details.stepId);
    onSaved();
  }

  async function saveNote() {
    const body = note.trim();
    if (!details || !body) return;
    const opId = newOpId();
    setAddingNote(true);
    const r = await callAction(() => addNoteAction(opId, { projectId: details.projectId, stepId: details.stepId, body }));
    setAddingNote(false);
    if (!r.ok) return toastFailure(r, { title: "Couldn't add the note" });
    setNote("");
    setDetails((d) => (d ? { ...d, notes: [r.data, ...d.notes].slice(0, 5), latestNote: r.data } : d));
    onSaved();
  }

  const r = target?.rect;
  const href = target ? `/projects/${encodeURIComponent(target.row.projectId)}?node=${encodeURIComponent(target.cell.id)}` : "#";
  const fileField = details?.fieldType === "FILE";

  return (
    <Popover open={Boolean(target)} onOpenChange={(o) => (o ? null : onClose())}>
      <PopoverAnchor asChild>
        <span
          aria-hidden
          className="pointer-events-none fixed"
          style={r ? { left: r.left, top: r.top, width: r.width, height: r.height } : { left: -9999, top: -9999 }}
        />
      </PopoverAnchor>
      <PopoverContent side="right" align="start" sideOffset={8} collisionPadding={12} className="w-80 p-0 text-xs">
        {target ? (
          <div className="flex max-h-[min(640px,85vh)] flex-col">
            <div className="space-y-1 border-b p-3">
              <div className="flex items-baseline gap-1.5">
                <span className="font-mono text-[11px] font-semibold">{target.row.code}</span>
                <span className="min-w-0 flex-1 truncate text-muted-foreground">{target.row.name}</span>
                <Link
                  href={href}
                  className="inline-flex shrink-0 items-center gap-0.5 text-[11px] text-muted-foreground hover:text-foreground hover:underline"
                >
                  Open <ArrowUpRight className="size-3" aria-hidden />
                </Link>
              </div>
              <div className="text-[13px] leading-snug font-medium">
                <span className="text-muted-foreground tabular-nums">{seqLabel(target.column.seq)}</span> {target.column.name}
              </div>
              {details ? (
                <div className="flex items-center gap-1.5">
                  <StateBadge state={details.state} />
                  {saving ? <Loader2 className="size-3 animate-spin text-muted-foreground" aria-label="Saving" /> : null}
                  {details.reasonText ? <span className="truncate text-[11px] text-muted-foreground">{details.reasonText}</span> : null}
                </div>
              ) : null}
            </div>

            {!details ? (
              <div className="p-3 text-muted-foreground">
                {loadError ?? (
                  <span className="inline-flex items-center gap-1">
                    <Loader2 className="size-3 animate-spin" aria-hidden /> Loading…
                  </span>
                )}
              </div>
            ) : (
              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
                <div className="space-y-1.5">
                  <div className="text-[11px] font-medium text-muted-foreground">Status / value</div>
                  {fileField ? (
                    <p className="text-muted-foreground">
                      {details.display}. Add or remove files in the{" "}
                      <Link href={href} className="underline">
                        project
                      </Link>
                      .
                    </p>
                  ) : (
                    <ValueEditor
                      key={`${details.stepId}-${details.rev}`}
                      def={{ fieldType: details.fieldType, choices: details.choices, config: details.config }}
                      value={details.value}
                      today={details.today}
                      onCommit={(v) => void saveValue(v)}
                      disabled={saving || details.notApplicable}
                      label={target.column.name}
                      compact
                    />
                  )}
                  <label className="flex items-center justify-between gap-2 pt-1">
                    <span>Not applicable to this project</span>
                    <Switch checked={details.notApplicable} onCheckedChange={(v) => void saveNotApplicable(v)} disabled={saving} />
                  </label>
                </div>

                <div className="space-y-1.5 border-t pt-3">
                  <div className="text-[11px] font-medium text-muted-foreground">Notes</div>
                  <Textarea
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                        e.preventDefault();
                        void saveNote();
                      }
                    }}
                    placeholder="Type a note… (saved with today's date and time)"
                    aria-label={`Note on ${target.column.name}`}
                    className="min-h-16 text-xs"
                    maxLength={20_000}
                  />
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] text-muted-foreground">Ctrl+Enter to add</span>
                    <Button size="sm" className="h-7" onClick={() => void saveNote()} disabled={!note.trim() || addingNote}>
                      {addingNote ? <Loader2 className="animate-spin" aria-hidden /> : null}
                      Add note
                    </Button>
                  </div>
                  {details.notes.length ? (
                    <ul className="space-y-2 pt-1">
                      {details.notes.map((n) => (
                        <li key={n.id} className="flex gap-1.5">
                          <StickyNote className="mt-0.5 size-3 shrink-0 text-muted-foreground" aria-hidden />
                          <div className="min-w-0">
                            <div className="text-[11px] text-muted-foreground">
                              {formatInstant(n.createdAt, timeZone)} · {n.author}
                            </div>
                            <div className="break-words whitespace-pre-wrap">{n.body}</div>
                          </div>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-[11px] text-muted-foreground">No notes yet.</p>
                  )}
                </div>
              </div>
            )}
          </div>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
