import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shell/page-header";

const CARDS = [3, 2, 1, 2] as const;

export default function Loading() {
  return (
    <main className="flex h-svh min-h-0 flex-col" aria-busy="true" aria-label="Loading the tasks">
      <PageHeader title="Tasks" description={<span className="mt-1 inline-block h-3 w-80 animate-pulse rounded-md bg-muted" />} />
      <div className="flex items-center gap-2 border-b px-4 py-2">
        <Skeleton className="h-8 w-56" />
        {[80, 76, 90, 48].map((w, i) => (
          <Skeleton key={i} className="h-7 rounded-full" style={{ width: w }} />
        ))}
      </div>
      <div className="flex min-h-0 flex-1 gap-3 bg-muted/30 p-4">
        {CARDS.map((n, c) => (
          <div key={c} className="w-72 shrink-0 space-y-2">
            <Skeleton className="h-4 w-28" />
            <Skeleton className="h-8 w-full" />
            {Array.from({ length: n }, (_, i) => (
              <Skeleton key={i} className="h-24 w-full rounded-lg" />
            ))}
          </div>
        ))}
      </div>
      <span className="sr-only">Loading the tasks…</span>
    </main>
  );
}
