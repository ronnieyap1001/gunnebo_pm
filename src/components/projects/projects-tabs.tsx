"use client";

import { LayoutGrid, List } from "lucide-react";
import { SectionTabs } from "@/components/shell/section-tabs";

/** The Projects section's views: the editable list and the Portfolio grid. */
export function ProjectsTabs() {
  return (
    <SectionTabs
      label="Projects view"
      tabs={[
        { href: "/projects", label: "List", icon: List },
        { href: "/projects/portfolio", label: "Portfolio", icon: LayoutGrid },
      ]}
    />
  );
}
