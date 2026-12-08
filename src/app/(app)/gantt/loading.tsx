import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shell/page-header";

const BARS = [
  [0, 28, true],
  [1, 9, false],
  [3, 12, false],
  [6, 7, false],
  [0, 22, true],
  [2, 6, false],
  [5, 10, false],
  [9, 8, false],
] as const;

export default function Loading() {
  return (
    <main className="flex h-svh min-h-0 flex-col" aria-busy="true" aria-label="Loading the Gantt chart">
      <PageHeader
        title="Gantt"
        description={<span className="mt-1 inline-block h-3 w-80 animate-pulse rounded-md bg-muted" />}
        actions={<Skeleton className="h-7 w-72" />}
      />
      <div className="flex items-center gap-2 border-b px-4 py-2">
        <Skeleton className="h-8 w-56" />
        {[80, 56, 64, 56, 70, 84, 72].map((w, i) => (
          <Skeleton key={i} className="h-7 rounded-full" style={{ width: w }} />
        ))}
      </div>
      <div className="flex min-h-0 flex-1">
        <div className="w-[640px] shrink-0 border-r">
          <div className="h-12 border-b bg-muted/40" />
          {BARS.map(([, , project], r) => (
            <div key={r} className={project ? "flex h-[30px] items-center gap-2 border-b bg-muted/70 px-3" : "flex h-[30px] items-center gap-2 border-b border-border/50 px-3"}>
              <Skeleton className="h-3 w-6" />
              <Skeleton className={project ? "h-3 w-60" : "ml-4 h-3 w-48"} />
              <div className="flex-1" />
              <Skeleton className="h-3 w-16" />
              <Skeleton className="h-3 w-16" />
            </div>
          ))}
        </div>
        <div className="min-w-0 flex-1 overflow-hidden">
          <div className="h-12 border-b bg-muted/40" />
          {BARS.map(([start, len, project], r) => (
            <div key={r} className="relative h-[30px] border-b border-border/50">
              <Skeleton className={project ? "absolute top-[10px] h-2.5" : "absolute top-[7px] h-4"} style={{ left: 40 + start * 36, width: len * 36 }} />
            </div>
          ))}
        </div>
      </div>
      <span className="sr-only">Loading the Gantt chart…</span>
    </main>
  );
}
