import { requireReadyStorage } from "@/server/guards";
import { getGanttData } from "@/server/queries";
import { TasksBoard } from "@/components/tasks/tasks-board";

export const metadata = { title: "Tasks" };

/** Task management: a Planner style board of every task (issue type Task) of every project. */
export default async function TasksPage() {
  await requireReadyStorage();
  const data = await getGanttData();
  return <TasksBoard data={data} />;
}
