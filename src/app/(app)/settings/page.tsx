import { PageHeader } from "@/components/shell/page-header";
import { SettingsTabs } from "@/components/admin/settings-tabs";
import { SettingsScreen } from "@/components/admin/settings-screen";
import { getSettingsData } from "@/server/queries";
import { readSetupStatus } from "../setup/status";
import { requireReadyStorage } from "@/server/guards";

export const metadata = { title: "Settings" };
/** Server Actions on this page include imports that write many Notion rows: allow the full 5 minutes. */
export const maxDuration = 300;

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireReadyStorage();
  const [settings, status, sp] = await Promise.all([getSettingsData(), readSetupStatus(), searchParams]);
  const job = typeof sp.job === "string" ? sp.job : null;
  const kind = typeof sp.kind === "string" ? sp.kind : null;
  return (
    <>
      <PageHeader title="Settings" tabs={<SettingsTabs />} description="Your name, logo, time zone, backups, maintenance and the Notion connection." />
      <SettingsScreen
        settings={settings}
        status={status}
        now={new Date().toISOString()}
        resumeJob={job && kind ? { jobId: job, kind } : null}
      />
    </>
  );
}
