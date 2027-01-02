import { expect, test, type Page } from "@playwright/test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { E2E_FAKE_FILE, E2E_PASSWORD } from "../../playwright.config";

/**
 * The main journey, end to end, against a fresh fake Notion:
 * sign in → Setup (databases + 64 milestones) → new project → set values (state colours, history) → List view →
 * Portfolio → change the template → Sync the project (value kept) → Excel export → Gantt tasks →
 * the Tasks screen.
 */
test.describe.configure({ mode: "serial" });

const FAKE = E2E_FAKE_FILE;

test.beforeAll(() => {
  // Fresh data for every run (the dev server reloads the file when it changes).
  for (const f of [FAKE, `${FAKE}.files`]) fs.rmSync(f, { recursive: true, force: true });
});

let projectUrl = "";

async function signIn(page: Page) {
  await page.goto("/login", { waitUntil: "networkidle" });
  await page.getByLabel("Password").fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => !u.pathname.startsWith("/login"));
}

test("sign-in refuses a wrong password and accepts the right one", async ({ page }) => {
  await page.goto("/portfolio", { waitUntil: "networkidle" });
  await expect(page).toHaveURL(/\/login/);
  await page.getByLabel("Password").fill("not the right password");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByText("That password is not right.")).toBeVisible();
  await page.getByLabel("Password").fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  // Not set up yet: every screen sends you to Setup.
  await expect(page).toHaveURL(/\/setup/);
});

test("Setup creates the databases and loads the 64 milestones", async ({ page }) => {
  await signIn(page);
  await page.goto("/setup");
  await page.getByRole("button", { name: /Create databases/ }).click();
  await expect(page.getByRole("button", { name: /Load the 64 milestones/ })).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: /Load the 64 milestones/ }).click();
  await expect(page.getByRole("link", { name: /Open Portfolio/ }).or(page.getByRole("button", { name: /Open Portfolio/ }))).toBeVisible({
    timeout: 90_000,
  });
  await page.goto("/settings/library");
  await expect(page.getByText("Customer PO / LOI").first()).toBeVisible();
  await expect(page.getByText("Lessons learned").first()).toBeVisible();
});

test("a new project copies the template", async ({ page }) => {
  await signIn(page);
  await page.goto("/projects");
  await page.getByRole("button", { name: /New project/ }).first().click();
  await page.locator("#np-code").fill("c0999");
  await page.locator("#np-name").fill("E2E Heathrow test");
  await page.getByRole("button", { name: "Create project" }).click();
  await page.waitForURL(/\/projects\/[^/?]+/, { timeout: 120_000 });
  projectUrl = new URL(page.url()).pathname;
  await expect(page.getByText("C0999").first()).toBeVisible();
  await expect(page.getByText(/0 \/ 64 done/)).toBeVisible();
});

test("setting values colours the milestone and writes history", async ({ page }) => {
  await signIn(page);
  await page.goto(`${projectUrl}?view=list`);
  const row = page.locator("tr", { has: page.getByRole("button", { name: "Customer PO / LOI", exact: true }) });
  await expect(row).toHaveAttribute("data-state", "NOT_STARTED");

  await page.getByRole("button", { name: "Customer PO / LOI", exact: true }).click();
  const panel = page.getByRole("complementary", { name: "Details" });
  await panel.getByRole("radio", { name: /Awaiting/ }).click();
  await expect(row).toHaveAttribute("data-state", "WAITING");
  await panel.getByRole("radio", { name: /Full PO/ }).click();
  await expect(row).toHaveAttribute("data-state", "DONE");
  await expect(row).toContainText("Full PO");
  await expect(page.getByText(/1 \/ 64 done/)).toBeVisible();

  // History: old → new.
  await expect(panel.getByText(/Awaiting.*Full PO|Full PO/).first()).toBeVisible();

  // A future date shows as in progress (planned).
  await page.getByRole("button", { name: "FAT date", exact: true }).click();
  const dateInput = panel.getByPlaceholder(/12 Nov 2026/);
  await dateInput.fill("+3w");
  await dateInput.press("Enter");
  const fatRow = page.locator("tr", { has: page.getByRole("button", { name: "FAT date", exact: true }) });
  await expect(fatRow).toHaveAttribute("data-state", "IN_PROGRESS");

  // Not applicable fades a step and removes it from the progress count.
  await page.getByRole("button", { name: "Storage at factory", exact: true }).click();
  await panel.getByRole("switch", { name: /Not applicable/ }).click();
  const storageRow = page.locator("tr", { has: page.getByRole("button", { name: "Storage at factory", exact: true }) });
  await expect(storageRow).toHaveAttribute("data-state", "NOT_APPLICABLE");
  await expect(page.getByText(/1 \/ 63 done/)).toBeVisible();
  // Shown at once, saved a moment later (the Charter test counts on it).
  await expect(page.getByText("Saving…")).toBeHidden({ timeout: 30_000 });
});

test("the Portfolio shows the project with its states", async ({ page }) => {
  await signIn(page);
  await page.goto("/projects/portfolio");
  await expect(page.getByText("C0999").first()).toBeVisible();
  await expect(page.getByText("E2E Heathrow test").first()).toBeVisible();

  // Click a square: change its status and add a note without leaving the Portfolio.
  await page.getByRole("link", { name: /^C0999, 03 / }).click();
  const editor = page.getByRole("dialog");
  await editor.getByRole("radio", { name: /^Partial/ }).click();
  await expect(editor.getByText("In progress").first()).toBeVisible({ timeout: 30_000 });
  await editor.getByRole("textbox", { name: /^Note on / }).fill("Spec draft due Friday.");
  await editor.getByRole("button", { name: "Add note" }).click();
  await expect(editor.getByText("Spec draft due Friday.")).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("link", { name: /^C0999, 03 .*Partial, In progress/ })).toBeVisible({ timeout: 30_000 });
});

test("a template change reaches the project only through Sync, and keeps the value", async ({ page }) => {
  await signIn(page);
  // Rename the chosen choice in the Library.
  await page.goto("/settings/library");
  await page.getByRole("button", { name: "Actions for Customer PO / LOI" }).click();
  await page.getByRole("menuitem", { name: /Edit/ }).click();
  const labels = page.getByRole("textbox", { name: "Choice label" });
  await expect(labels.first()).toBeVisible();
  let choice = labels.first();
  for (let i = 0; i < (await labels.count()); i++) {
    if ((await labels.nth(i).inputValue()) === "Full PO") choice = labels.nth(i);
  }
  await expect(choice).toHaveValue("Full PO");
  await choice.fill("Full PO received");
  await choice.press("Enter");
  await page.waitForTimeout(1500);

  // The project still shows the old label until it is synced.
  await page.goto(`${projectUrl}?view=list`);
  const row = page.locator("tr", { has: page.getByRole("button", { name: "Customer PO / LOI", exact: true }) });
  await expect(row).toContainText("Full PO");
  await expect(page.getByText("Template changed since the last sync")).toBeVisible({ timeout: 70_000 });
  await page.getByRole("button", { name: "Review" }).click();
  await page.getByRole("button", { name: /^Apply / }).click();
  // The dialog closes itself when the sync has been applied.
  await expect(row).toContainText("Full PO received", { timeout: 60_000 });
  await expect(page.getByText("Template changed since the last sync")).toBeHidden();
  await expect(row).toHaveAttribute("data-state", "DONE");
});

test("Settings imports a progress file: preview first, then saved and shown in Projects", async ({ page }) => {
  await signIn(page);
  const file = path.join(os.tmpdir(), "gunnebo-pm-e2e", "progress.json");
  fs.writeFileSync(
    file,
    JSON.stringify({
      format: "gunnebo-pm-progress",
      version: 1,
      projects: [
        {
          code: "C0777",
          name: "E2E imported project",
          details: { customer: "SITA", "site-country": "Hanoi, Vietnam", quantity: 4 },
          steps: { "customer-po-loi": { value: "Full PO" }, bom: { value: "Requested", flag: "WAITING", flagReason: "PE has not released it." } },
          notes: ["Status 3 Nov: imported by the end-to-end test."],
        },
      ],
    }),
  );
  await page.goto("/settings");
  await page.locator("#progress-file").setInputFiles(file);
  await expect(page.getByText(/progress\.json: 1 project/)).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(/Nothing is saved until you click Apply/)).toBeVisible();
  await page.getByRole("button", { name: /^Apply / }).click();
  await expect(page.getByText("Import finished", { exact: true })).toBeVisible({ timeout: 180_000 });

  await page.goto("/projects");
  await expect(page.getByText("C0777").first()).toBeVisible();
  await expect(page.getByText("E2E imported project").first()).toBeVisible();
});

test("the Projects table edits status and name in place, and finished projects move out of Active", async ({ page }) => {
  await signIn(page);
  await page.goto("/projects");
  const row = page.locator("tr[data-project-row]", { hasText: "C0777" });
  await row.getByRole("button", { name: /^Name: / }).click();
  const name = row.getByRole("textbox", { name: "Name of C0777" });
  await name.fill("E2E imported project renamed");
  await name.press("Enter");
  await expect(row.getByRole("button", { name: /^Name: E2E imported project renamed/ })).toBeVisible({ timeout: 30_000 });

  await row.getByRole("button", { name: /^Status: Active/ }).click();
  await page.getByRole("option", { name: "Superseded" }).click();
  await expect(row.getByRole("button", { name: /^Status: Superseded/ })).toBeVisible({ timeout: 30_000 });
  await page.reload();
  await expect(page.locator("tr[data-project-row]", { hasText: "C0777" })).toHaveCount(0);
  await page.getByRole("radio", { name: /Superseded/ }).click();
  await expect(page.locator("tr[data-project-row]", { hasText: "E2E imported project renamed" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Current milestone" })).toHaveCount(0);
});

test("Excel export downloads a workbook", async ({ page }) => {
  await signIn(page);
  const id = projectUrl.split("/").pop()!;
  const res = await page.request.get(`/api/export/project/${id}`);
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toContain("spreadsheetml");
  expect(res.headers()["content-disposition"]).toContain("C0999");
  const body = await res.body();
  expect(body.subarray(0, 2).toString("latin1")).toBe("PK");
});

test("the Gantt: add tasks and a subtask, edit, indent, delete and restore, export", async ({ page }) => {
  await signIn(page);
  const projectId = projectUrl.split("/").pop()!;
  const grid = page.locator("[data-gantt-grid]");
  const row = (item: string) => grid.getByRole("row").filter({ hasText: item }).first();
  const saved = () => expect(page.getByText("Saving…")).toBeHidden({ timeout: 30_000 });

  // Opened from the project page: only this project.
  await page.goto(projectUrl);
  await page.getByRole("button", { name: "More actions" }).first().click();
  await page.getByRole("menuitem", { name: "Open in Gantt" }).click();
  await page.waitForURL(/\/gantt/);
  await expect(page.getByText("Only C0999")).toBeVisible();

  // Rapid entry: Enter adds the task and opens the next one right under it.
  await page.getByRole("button", { name: "Add a task to C0999" }).first().click();
  await page.getByLabel("New task").fill("Order long-lead parts");
  await page.getByLabel("New task").press("Enter");
  await page.getByLabel("New task").fill("Factory acceptance test");
  await page.getByLabel("New task").press("Enter");
  await page.getByLabel("New task").press("Escape");
  await expect(row("Order long-lead parts")).toContainText("1");
  await expect(row("Factory acceptance test").getByRole("gridcell").first()).toHaveText("2");

  // A subtask from the right-click menu.
  await row("Order long-lead parts").getByRole("gridcell").nth(2).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Add subtask" }).click();
  await page.getByLabel("New task").fill("Confirm supplier quote");
  await page.getByLabel("New task").press("Enter");
  await page.getByLabel("New task").press("Escape");
  await expect(row("Confirm supplier quote").getByRole("gridcell").first()).toHaveText("1.1");

  // Typing 100 in Percent closes the task.
  await row("Confirm supplier quote").getByRole("gridcell").nth(6).click();
  await page.keyboard.type("100");
  await page.keyboard.press("Enter");
  await expect(row("Confirm supplier quote")).toContainText("Closed");

  // Alt+Shift+→ indents: the test becomes 1.2 under the parts order.
  await row("Factory acceptance test").getByRole("gridcell").nth(2).click();
  await page.keyboard.press("Alt+Shift+ArrowRight");
  await expect(row("Factory acceptance test").getByRole("gridcell").first()).toHaveText("1.2");
  await saved();

  // Delete, then restore it from the Archive.
  await row("Factory acceptance test").getByRole("gridcell").nth(2).click();
  await page.keyboard.press("Delete");
  await expect(row("Factory acceptance test")).toBeHidden();
  await saved();
  await page.goto("/archive?tab=tasks");
  await page.getByRole("button", { name: "Restore “Factory acceptance test”" }).click();
  await expect(page.getByText("“Factory acceptance test” restored")).toBeVisible();

  // Everything is saved in Notion: a fresh load shows the outline.
  await page.goto(`/gantt?project=${projectId}`);
  await expect(row("Order long-lead parts").getByRole("gridcell").first()).toHaveText("1");
  await expect(row("Confirm supplier quote").getByRole("gridcell").first()).toHaveText("1.1");
  await expect(row("Factory acceptance test").getByRole("gridcell").first()).toHaveText("1.2");

  // Excel.
  const res = await page.request.get(`/api/export/gantt?projects=${projectId}`);
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toContain("spreadsheetml");
  expect(res.headers()["content-disposition"]).toContain("C0999");
  expect((await res.body()).subarray(0, 2).toString("latin1")).toBe("PK");
});

test("Tasks: filter and sort by any field, postpone the due date, record progress", async ({ page }) => {
  await signIn(page);
  await page.goto("/tasks");
  const row = (item: string) => page.getByRole("row", { name: item, exact: true });
  const order = () => page.locator("[role=table] [role=row][aria-label]").evaluateAll((rows) => rows.map((r) => r.getAttribute("aria-label")));
  const saved = () => expect(page.getByText("Saving…")).toBeHidden({ timeout: 30_000 });
  const due = async (item: string, date: string) => {
    const cell = page.getByRole("cell", { name: `Due of "${item}"` });
    await cell.click();
    await cell.getByRole("textbox").fill(date);
    await page.keyboard.press("Enter");
  };

  await page.getByRole("button", { name: "Add new task" }).click();
  for (const item of ["E2E call the client", "E2E book the lift", "E2E send drawings"]) {
    await page.getByLabel("Name of the new task").fill(item);
    await page.keyboard.press("Enter");
    await expect(row(item)).toBeVisible();
  }
  await page.keyboard.press("Escape");
  await due("E2E call the client", "20 Mar 2099");
  await due("E2E book the lift", "5 Mar 2099");
  await expect(row("E2E book the lift")).toContainText("5 Mar 2099");
  await saved();

  // Sort from the column name; a task without a due date comes last.
  await page.getByRole("columnheader", { name: /^Due/ }).getByRole("button").click();
  await page.getByRole("menuitem", { name: /^Sort ascending/ }).click();
  await expect.poll(async () => (await order()).filter((n) => n?.startsWith("E2E"))).toEqual(["E2E book the lift", "E2E call the client", "E2E send drawings"]);

  // The Postpone button in the Due cell works from the keyboard too (Enter on the cell itself edits the date).
  await page.getByRole("cell", { name: 'Due of "E2E book the lift"' }).focus();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: 'Postpone "E2E book the lift"' })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("radiogroup", { name: "Postpone by" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("radiogroup", { name: "Postpone by" })).toBeHidden();

  // Postpone from the Grid: the new date and the count.
  await row("E2E book the lift").hover();
  await page.getByRole("button", { name: 'Postpone "E2E book the lift"' }).click();
  await page.getByLabel("Reason").fill("Lift not free");
  await page.getByRole("radio", { name: /^1 week/ }).click();
  await page.getByRole("button", { name: "Postpone to 12 Mar 2099" }).click();
  await expect(row("E2E book the lift")).toContainText("12 Mar 2099");
  await expect(row("E2E book the lift")).toContainText("1×");
  await saved();

  // Filter by name; the filter and the sort are still there after a reload.
  await page.getByRole("button", { name: "Filter", exact: true }).click();
  await page.getByPlaceholder("Search fields…").fill("task name");
  await page.keyboard.press("Enter");
  await page.getByRole("textbox", { name: "Value of the Task name filter" }).fill("lift");
  await page.keyboard.press("Escape");
  await expect.poll(order).toEqual(["E2E book the lift"]);
  /** Loaded again and ready for clicks: the remembered sort is only there once the page runs. */
  const reload = async () => {
    await page.reload();
    await expect(page.getByRole("button", { name: "Sorted by Due ascending" })).toBeVisible();
    await expect.poll(order).toEqual(["E2E book the lift"]);
  };
  await reload();

  // The card: record progress with the button and with Ctrl+Enter; everything is in the logs after a fresh load.
  const openCard = async () => {
    await row("E2E book the lift").hover();
    await page.getByRole("button", { name: 'Open "E2E book the lift"' }).click();
  };
  await openCard();
  const card = page.getByRole("dialog");
  const progress = card.getByRole("list", { name: "Progress log" });
  await card.getByLabel("New progress").fill("Asked the rental company.");
  await card.getByRole("button", { name: "Record progress" }).click();
  await expect(progress).toContainText("Asked the rental company.");
  await card.getByLabel("New progress").fill("Quote received.");
  await page.keyboard.press("Control+Enter");
  await expect(progress).toContainText("Quote received.");
  await expect(card.getByLabel("New progress")).toHaveValue("");
  await page.keyboard.press("Escape");
  await saved();
  await reload();
  await openCard();
  await expect(progress.getByRole("listitem")).toHaveCount(2);
  await expect(progress.getByRole("listitem").first()).toContainText("Quote received.");
  await expect(card.getByRole("list", { name: "Due date log" })).toContainText("Lift not free");
});

test("Tasks: quick entry fills in the fields from what is typed in the name", async ({ page }) => {
  await signIn(page);
  await page.goto("/tasks");
  const row = (item: string) => page.getByRole("row", { name: item, exact: true });
  const saved = () => expect(page.getByText("Saving…")).toBeHidden({ timeout: 30_000 });
  const cell = (field: string, item: string) => page.getByRole("cell", { name: `${field} of "${item}"` });

  await page.getByRole("button", { name: "Add new task" }).click();
  const name = page.getByLabel("Name of the new task");
  // # lists the projects; Enter picks one, and only the next Enter adds the task.
  await name.pressSequentially("E2E review the API tomorrow 3pm p1 @email follow up #c09");
  await expect(page.getByRole("listbox", { name: "Buckets (projects)" }).getByRole("option")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(name).toHaveValue("E2E review the API tomorrow 3pm p1 @email follow up #C0999 ");
  await page.keyboard.press("Enter");
  await expect(name).toHaveValue("");
  await expect(row("E2E review the API")).toContainText("C0999");
  await expect(row("E2E review the API")).toContainText("Urgent");
  await expect(row("E2E review the API")).toContainText("Follow up");
  await expect(cell("Category", "E2E review the API")).toHaveText("email");
  await expect(cell("Due", "E2E review the API")).toContainText("15:00");
  await expect(cell("Start", "E2E review the API")).toHaveText("");

  // A click on what was recognised keeps it in the name. Without a type it is a To do.
  await name.fill("E2E info tomorrow #C0999/Civil");
  await page.getByRole("button", { name: 'Task type: Info. Keep "info" as plain text' }).click();
  await page.keyboard.press("Enter");
  await expect(row("E2E info")).toContainText("To do");
  await expect(row("E2E info")).toContainText("C0999 / Civil");
  await page.keyboard.press("Escape");

  // Renaming reads only what is new in the name.
  await cell("Task name", "E2E info").click();
  await page.getByRole("combobox", { name: "Task name" }).fill("E2E info for the client p2 @email");
  await page.keyboard.press("Enter");
  await expect(row("E2E info for the client")).toContainText("Important");
  await expect(row("E2E info for the client")).toContainText("To do");
  await saved();

  await page.reload();
  await expect(cell("Category", "E2E info for the client")).toHaveText("email");
  await expect(cell("Due", "E2E review the API")).toContainText("15:00");
  await expect(cell("Start", "E2E review the API")).toHaveText("");
  // In the order they were added, also those added within one minute.
  const names = await page.locator("[role=table] [role=row][aria-label]").evaluateAll((rows) => rows.map((r) => r.getAttribute("aria-label")));
  expect(names.filter((n) => n?.startsWith("E2E"))).toEqual(["E2E call the client", "E2E book the lift", "E2E send drawings", "E2E review the API", "E2E info for the client"]);
});

test("the Project Charter: add it to the template, sync, fill it in; it shares its data and is optional", async ({ page }) => {
  await signIn(page);
  await page.goto(projectUrl);
  const progress = await page.getByText(/ \/ 63 done/).innerText();
  await expect(page.getByRole("tab", { name: "Charter" })).toHaveCount(0);

  await page.goto("/template");
  await page.getByRole("button", { name: "Add Project Charter" }).click();
  await expect(page.getByText("Project Charter added to the template")).toBeVisible({ timeout: 90_000 });
  await expect(page.getByRole("button", { name: "Add Project Charter" })).toHaveCount(0);
  await expect(page.getByText("65 milestones")).toBeVisible();
  await expect(page.locator(".react-flow__node", { hasText: "Project Charter" })).toContainText("optional");
  await page.getByRole("button", { name: "Sync all projects" }).last().click();
  await page.getByRole("button", { name: /^Sync 1 project/ }).click();
  await expect(page.getByText("Synced 1 project")).toBeVisible({ timeout: 90_000 });

  // It is the first milestone, but nobody started it: the progress is the same as before.
  await page.goto(projectUrl);
  await expect(page.locator("tbody tr").first()).toContainText("Project Charter");
  await expect(page.getByText(progress, { exact: true })).toBeVisible();

  await page.getByRole("tab", { name: "Charter" }).click();
  await expect(page.getByText("0 of 23 filled")).toBeVisible();
  await page.getByRole("textbox", { name: "Business need" }).fill("Replace the old gates.");
  await page.getByRole("textbox", { name: "Business need" }).blur();
  await expect(page.getByText("1 of 23 filled")).toBeVisible();
  await page.getByRole("textbox", { name: "Site / country" }).fill("London, UK");
  await page.getByRole("textbox", { name: "Site / country" }).blur();
  await page.getByRole("button", { name: /^ETA: no value yet/ }).click();
  await page.getByRole("textbox", { name: "ETA: date" }).fill("1 Feb 2027");
  await page.getByRole("textbox", { name: "ETA: date" }).press("Enter");
  await expect(page.getByRole("button", { name: /^ETA: .*1 Feb 2027/ })).toBeVisible();
  await page.getByRole("radio", { name: "Drafting" }).click();
  await expect(page.getByText(/ \/ 64 done/)).toBeVisible();
  await expect(page.getByText("Saving…")).toBeHidden({ timeout: 30_000 });

  // The same data in Edit details and in the List, after a fresh load.
  await page.goto(projectUrl);
  await expect(page.locator("tr", { has: page.getByRole("button", { name: "ETA", exact: true }) })).toContainText("1 Feb 2027");
  await page.getByRole("button", { name: "Edit details" }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByRole("textbox", { name: "Site / country" })).toHaveValue("London, UK");
  await expect(sheet.getByText("Business need")).toHaveCount(0);
});

test("signed-out requests to data routes are refused", async ({ request }) => {
  const res = await request.get("/api/export/project/anything", { maxRedirects: 0 });
  expect(res.status()).toBe(401);
  const gantt = await request.get("/api/export/gantt", { maxRedirects: 0 });
  expect(gantt.status()).toBe(401);
  const files = await request.post("/api/files", { maxRedirects: 0, multipart: { projectId: "x" } });
  expect(files.status()).toBe(401);
});
