import { requireReadyStorage } from "@/server/guards";
import { getCachedAppSettings, getGanttData } from "@/server/queries";
import { GanttScreen } from "@/components/gantt/gantt-screen";

export const metadata = { title: "Tasks" };

type SearchParams = Record<string, string | string[] | undefined>;

/** Task management: the Gantt of every task (issue type Task) of every project, with its Task type. */
export default async function TasksPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requireReadyStorage();
  const sp = await searchParams;
  const project = typeof sp.project === "string" && sp.project.length > 0 && sp.project.length <= 200 ? sp.project : null;
  const [data, settings] = await Promise.all([getGanttData(), getCachedAppSettings()]);
  return <GanttScreen data={data} displayName={settings.displayName} focusProjectId={project} mode="tasks" />;
}
