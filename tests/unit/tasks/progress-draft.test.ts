import { beforeEach, describe, expect, it, vi } from "vitest";

const recordProgressAction = vi.hoisted(() => vi.fn());
const toastError = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: toastError, success: vi.fn() }) }));
vi.mock("@/app/(app)/gantt/actions", () => ({ recordProgressAction }));

import { newTaskFields } from "@/domain/gantt";
import type { Task } from "@/domain/types";
import { createGanttApi } from "@/components/gantt/api";
import { createGanttStore } from "@/components/gantt/store";
import { getDraft, recordDraft, setDraft } from "@/components/tasks/progress-draft";

const AT = "2026-12-31T04:00:00.000Z";
const task: Task = {
  id: "t1",
  projectId: "p1",
  parentId: null,
  order: 1,
  ...newTaskFields("2026-12-31"),
  item: "Order gates",
  targetTime: "",
  section: "",
  category: "",
  postponed: 0,
  lastModified: AT,
  archived: false,
  createdAt: AT,
};
const saved = (progress: string) => ({ ok: true, data: { upserts: [{ ...task, progress }], removedIds: [] } });
/** Refused at once: no automatic retries, and nothing in the message but Reload. */
const refused = { ok: false, error: "The app was updated.", code: "STALE_DEPLOYMENT" };

function setup() {
  const store = createGanttStore([task], AT);
  return { store, api: createGanttApi({ store, today: () => "2026-12-31" }) };
}

beforeEach(() => {
  vi.clearAllMocks();
  setDraft("t1", "");
});

describe("progress typed on a task's card", () => {
  it("leaves the box when it is recorded", async () => {
    const { api, store } = setup();
    recordProgressAction.mockResolvedValue(saved("Called the supplier."));
    setDraft("t1", "  Called the supplier. ");
    expect(recordDraft(api, "t1")).toBe(true);
    expect(getDraft("t1")).toBe("");
    await vi.waitFor(() => expect(api.pending()).toBe(0));
    expect(recordProgressAction).toHaveBeenCalledWith(expect.any(String), { taskId: "t1", text: "Called the supplier." });
    expect(store.getState().tasks.t1.progress).toBe("Called the supplier.");
    expect(getDraft("t1")).toBe("");
  });

  it("comes back when it can't be saved, before what was typed since", async () => {
    const { api, store } = setup();
    recordProgressAction.mockResolvedValue(refused);
    setDraft("t1", "First.");
    recordDraft(api, "t1");
    setDraft("t1", "Second.");
    await vi.waitFor(() => expect(getDraft("t1")).toBe("First.\n\nSecond."));
    expect(store.getState().tasks.t1.progress).toBe("");
    expect(api.recentLog().t1).toEqual([]);
    expect(toastError).toHaveBeenCalledOnce();
  });

  it("is taken out again when Retry saves it, and not doubled when Retry fails", async () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ status: 204 }));
      const { api } = setup();
      recordProgressAction.mockResolvedValue({ ok: false, error: "Notion is busy.", code: "BUSY" });
      setDraft("t1", "First.");
      recordDraft(api, "t1");
      await vi.runAllTimersAsync();
      expect(getDraft("t1")).toBe("First.");
      const retry = () => (toastError.mock.lastCall![1] as { action: { onClick: () => void } }).action.onClick();

      retry();
      await vi.runAllTimersAsync();
      expect(getDraft("t1")).toBe("First.");

      setDraft("t1", "First.\n\nSecond.");
      recordProgressAction.mockResolvedValue(saved("First."));
      retry();
      await vi.runAllTimersAsync();
      expect(getDraft("t1")).toBe("Second.");
      // Every attempt was the same user action: one operation id, so never two entries.
      expect(new Set(recordProgressAction.mock.calls.map((c) => c[0])).size).toBe(1);
    } finally {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  });
});
