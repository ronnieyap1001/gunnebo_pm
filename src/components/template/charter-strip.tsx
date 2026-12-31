"use client";

import { FileText, Loader2, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Shown while the template has no Project Charter: adds the optional first milestone and its fields in one click. */
export function CharterStrip({ onAdd, pending, disabled }: { onAdd: () => void; pending: boolean; disabled: boolean }) {
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b bg-muted/40 px-4 py-1.5 text-xs" role="note" aria-label="Project Charter">
      <FileText className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="font-medium">Your flow has no Project Charter yet.</span>{" "}
        <span className="text-muted-foreground">
          Add it as an optional first milestone. It uses the details and dates you already have, and never holds up the milestones after it.
        </span>
      </span>
      <Button size="xs" onClick={onAdd} disabled={pending || disabled} aria-busy={pending}>
        {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Plus aria-hidden />} Add Project Charter
      </Button>
    </div>
  );
}
