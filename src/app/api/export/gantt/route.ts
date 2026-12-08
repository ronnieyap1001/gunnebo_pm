import { toActionError } from "@/server/actions/run";
import { userOrNull } from "@/server/auth/session";
import { buildGanttXlsx, ganttExportInput, ganttFileName } from "@/server/export/ganttXlsx";
import { getGanttData } from "@/server/queries";
import { contentDisposition, json } from "../../files/http";

export const dynamic = "force-dynamic";

const ID = /^[A-Za-z0-9-]{1,200}$/;
const MAX_PROJECTS = 1000;

/**
 * The Gantt as an .xlsx file: the projects given in `?projects=<id>,<id>` (all projects when the parameter is left
 * out), every task in outline order with WBS, the 13 Gantt fields and Start; a second sheet sums up each project.
 */
export async function GET(req: Request) {
  if (!(await userOrNull())) return json({ ok: false, error: "Session expired. Sign in again", code: "SESSION" }, 401);
  const param = new URL(req.url).searchParams.get("projects");
  let ids: string[] | null = null;
  if (param !== null) {
    ids = param.split(",").map((s) => s.trim()).filter(Boolean);
    if (ids.length > MAX_PROJECTS || ids.some((id) => !ID.test(id))) return json({ ok: false, error: "Those projects can't be exported." }, 400);
    if (ids.length === 0) return json({ ok: false, error: "No projects on screen to export." }, 400);
  }

  try {
    const data = await getGanttData();
    const input = ganttExportInput(data, ids, new Date());
    if (input.projects.length === 0) return json({ ok: false, error: "Those projects were not found. They may have been archived." }, 404);
    const buffer = await buildGanttXlsx(input);
    return new Response(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": contentDisposition(ganttFileName(input, data.today), "attachment"),
        "Content-Length": String(buffer.byteLength),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
      },
    });
  } catch (err) {
    const r = toActionError(err);
    const status = !r.ok && r.code === "BUSY" ? 503 : 500;
    return json({ ok: false, error: r.ok ? "Something went wrong." : r.error }, status);
  }
}
