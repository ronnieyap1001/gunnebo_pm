import { requireReadyStorage } from "@/server/guards";
import { getCachedAppSettings, getGanttData } from "@/server/queries";
import { GanttScreen } from "@/components/gantt/gantt-screen";

export const metadata = { title: "Gantt" };

type SearchParams = Record<string, string | string[] | undefined>;

export default async function GanttPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requireReadyStorage();
  const sp = await searchParams;
  const project = typeof sp.project === "string" && sp.project.length > 0 && sp.project.length <= 200 ? sp.project : null;
  const [data, settings] = await Promise.all([getGanttData(), getCachedAppSettings()]);
  return <GanttScreen data={data} displayName={settings.displayName} focusProjectId={project} />;
}
