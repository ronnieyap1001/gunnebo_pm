"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export interface SectionTab {
  href: string;
  label: string;
  icon?: LucideIcon;
}

/** Link tabs between sibling screens of one section (Projects: List / Portfolio; Settings: General / Milestone Library). */
export function SectionTabs({ tabs, label, className }: { tabs: SectionTab[]; label: string; className?: string }) {
  const pathname = usePathname() ?? "";
  return (
    <nav aria-label={label} className={cn("inline-flex shrink-0 rounded-md border p-0.5", className)}>
      {tabs.map((t) => {
        const active = pathname === t.href;
        const Icon = t.icon;
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "inline-flex h-6 items-center gap-1 rounded px-2 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
              active ? "bg-muted text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {Icon ? <Icon className="size-3.5" aria-hidden /> : null}
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
