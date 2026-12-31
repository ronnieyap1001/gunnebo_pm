import { requireReadyStorage } from "@/server/guards";
import { getCachedAppSettings, getGanttData } from "@/server/queries";
import { TasksBoard } from "@/components/tasks/tasks-board";

export const metadata = { title: "Tasks" };

type SearchParams = Record<string, string | string[] | undefined>;

/** Task management: every task (issue type Task) of every project, as a Grid (default) or a Board (?view=board). */
export default async function TasksPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requireReadyStorage();
  const sp = await searchParams;
  const [data, settings] = await Promise.all([getGanttData(), getCachedAppSettings()]);
  return <TasksBoard data={data} displayName={settings.displayName} initialView={sp.view === "board" ? "board" : "grid"} />;
}
