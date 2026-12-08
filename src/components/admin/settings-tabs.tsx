"use client";

import { Library, Settings } from "lucide-react";
import { SectionTabs } from "@/components/shell/section-tabs";

/** The Settings section: general settings and the Milestone Library. */
export function SettingsTabs() {
  return (
    <SectionTabs
      label="Settings section"
      tabs={[
        { href: "/settings", label: "General", icon: Settings },
        { href: "/settings/library", label: "Milestone Library", icon: Library },
      ]}
    />
  );
}
