import { requireReadyStorage } from "@/server/guards";
import { getGanttData } from "@/server/queries";
import { TasksBoard } from "@/components/tasks/tasks-board";

export const metadata = { title: "Tasks" };

type SearchParams = Record<string, string | string[] | undefined>;

/** Task management: every task (issue type Task) of every project, as a List (default) or a Board (?view=board). */
export default async function TasksPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  await requireReadyStorage();
  const sp = await searchParams;
  const data = await getGanttData();
  return <TasksBoard data={data} initialView={sp.view === "board" ? "board" : "list"} />;
}
