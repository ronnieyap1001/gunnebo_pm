import { cn } from "@/lib/utils";

export function PageHeader({
  title,
  description,
  tabs,
  actions,
  className,
}: {
  title: React.ReactNode;
  /** Section tabs shown right after the title (e.g. Projects: List / Portfolio). */
  tabs?: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <header className={cn("flex min-h-12 items-center gap-3 border-b px-4 py-2", className)}>
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-sm font-semibold">{title}</h1>
        {description ? <p className="truncate text-xs text-muted-foreground">{description}</p> : null}
      </div>
      {tabs ? <div className="flex shrink-0 items-center">{tabs}</div> : null}
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </header>
  );
}
