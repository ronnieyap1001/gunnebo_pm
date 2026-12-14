"use server";

import { updateTag } from "next/cache";
import { z } from "zod";
import { fail, ok, type ActionResult } from "@/lib/action-result";
import { runAction, runQuery } from "@/server/actions/run";
import { bumpEpoch, resetEpochCache } from "@/server/auth/epoch";
import { endSession, startSession } from "@/server/auth/session";
import { TAGS } from "@/server/queries";
import { getRepo, getStorageAdmin } from "@/server/repo";
import {
  exportBackupPage,
  listProjectIdsForRepair,
  recordBackup,
  repairMirrorsBatch,
  setDisplayName,
  setLogo,
  setTimeZone,
  startOver,
  startResetTemplate,
  verifyHistoryPage,
  type VerifyHistoryResult,
} from "@/server/services";
import { progressFileSchema, runProgressImport, type ProgressReport } from "@/server/services/progressImport";

const ALL_TAGS = [TAGS.library, TAGS.projectFields, TAGS.settings, TAGS.schema];
const text = (max: number) => z.string().max(max);
// Storage cursors can be long (the backup cursor carries the ids already read at the same timestamp).
const cursorSchema = z.string().max(1_500_000).nullable();

function refreshAllTags() {
  for (const tag of ALL_TAGS) updateTag(tag);
}

export async function saveDisplayNameAction(opId: string, name: string): Promise<ActionResult<{ name: string }>> {
  const parsed = text(200).safeParse(name);
  if (!parsed.success) return fail("Enter a name of at most 80 characters.", "VALIDATION");
  return runAction(
    opId,
    async (ctx) => {
      await setDisplayName(ctx, parsed.data);
      return { name: parsed.data.trim().replace(/\s+/g, " ") };
    },
    { tags: [TAGS.settings] },
  );
}

export async function saveLogoAction(opId: string, logo: string | null): Promise<ActionResult<{ logo: string | null }>> {
  const parsed = text(160_000).nullable().safeParse(logo);
  if (!parsed.success) return fail("The logo is too large. Try a smaller picture.", "VALIDATION");
  return runAction(
    opId,
    async (ctx) => {
      await setLogo(ctx, parsed.data);
      return { logo: parsed.data };
    },
    { tags: [TAGS.settings] },
  );
}

export async function saveTimeZoneAction(opId: string, timeZone: string): Promise<ActionResult<{ timeZone: string }>> {
  const parsed = text(100).safeParse(timeZone);
  if (!parsed.success) return fail("Enter a time zone such as Asia/Singapore.", "VALIDATION");
  return runAction(
    opId,
    async (ctx) => {
      await setTimeZone(ctx, parsed.data);
      return { timeZone: parsed.data.trim() };
    },
    { tags: [TAGS.settings] },
  );
}

// ---------------------------------------------------------------------------
// Backup (the browser pages through every database and builds one file)
// ---------------------------------------------------------------------------

export async function backupDatabasesAction(): Promise<ActionResult<string[]>> {
  return runQuery(async () => getStorageAdmin().databaseNames());
}

export async function backupPageAction(database: string, cursor: string | null): Promise<ActionResult<{ rows: unknown[]; nextCursor: string | null }>> {
  const db = text(100).safeParse(database);
  const cur = cursorSchema.safeParse(cursor);
  if (!db.success || !cur.success) return fail("The backup request was not valid. Start the backup again.", "VALIDATION");
  return runQuery(() => exportBackupPage(getStorageAdmin(), db.data, cur.data));
}

export async function recordBackupAction(opId: string): Promise<ActionResult<{ at: string }>> {
  return runAction(opId, async (ctx) => ({ at: await recordBackup(ctx) }), { tags: [TAGS.settings] });
}

// ---------------------------------------------------------------------------
// Maintenance
// ---------------------------------------------------------------------------

export async function verifyHistoryAction(opId: string, cursor: string | null): Promise<ActionResult<VerifyHistoryResult>> {
  const cur = cursorSchema.safeParse(cursor);
  if (!cur.success) return fail("The check was interrupted. Start it again.", "VALIDATION");
  return runAction(opId, (ctx) => verifyHistoryPage(ctx, cur.data, 100));
}

export async function repairListAction(): Promise<ActionResult<string[]>> {
  return runQuery(() => listProjectIdsForRepair(getRepo()));
}

export async function repairBatchAction(opId: string, projectIds: string[]): Promise<ActionResult<{ checked: number; repaired: string[] }>> {
  const ids = z.array(text(100)).max(5).safeParse(projectIds);
  if (!ids.success) return fail("Repair at most 5 projects at a time.", "VALIDATION");
  return runAction(opId, (ctx) => repairMirrorsBatch(ctx, ids.data));
}

/** "Reload from Notion": forget cached database ids and cached library / fields / settings. */
export async function reloadFromNotionAction(): Promise<ActionResult<null>> {
  return runQuery(async () => {
    await getStorageAdmin().resetCaches();
    refreshAllTags();
    return null;
  });
}

/** "Reset template to seed": a resumable import job (continue with continueImportAction from Setup). */
export async function startResetTemplateAction(opId: string): Promise<ActionResult<{ total: number }>> {
  return runAction(
    opId,
    async (ctx) => {
      const r = await startResetTemplate(ctx);
      return { total: r.total };
    },
    { tags: ALL_TAGS },
  );
}

/** "Start over": moves every app database to Notion's trash; Setup runs again afterwards. */
export async function startOverAction(confirmation: string): Promise<ActionResult<null>> {
  const parsed = text(20).safeParse(confirmation);
  if (!parsed.success || parsed.data !== "RESET") return fail("Type RESET to confirm.", "VALIDATION");
  return runQuery(async () => {
    await startOver(getStorageAdmin(), parsed.data);
    refreshAllTags();
    // The settings (including the sign-out counter) were moved to the trash: re-issue this browser's session so it
    // matches the fresh counter instead of signing the user out a minute later.
    resetEpochCache();
    await startSession();
    return null;
  });
}

// ---------------------------------------------------------------------------
// Import progress (a file prepared from emails: projects, details, milestone values, notes)
// ---------------------------------------------------------------------------

/** Plans the whole file against the app and writes nothing. */
export async function previewProgressImportAction(file: unknown): Promise<ActionResult<ProgressReport>> {
  return runQuery(() => runProgressImport(getRepo(), file, { apply: false }));
}

/**
 * Applies one project of the file (the browser calls it once per project, so each call stays well inside the
 * server's time limit). Safe to repeat: a retry after a timeout continues where the first call stopped.
 */
export async function applyProgressProjectAction(file: unknown): Promise<ActionResult<ProgressReport>> {
  const parsed = progressFileSchema.safeParse(file);
  if (!parsed.success || parsed.data.projects.length !== 1) {
    return fail("Send one project at a time. Reload the page and try again.", "VALIDATION");
  }
  return runQuery(async () => {
    const report = await runProgressImport(getRepo(), parsed.data, { apply: true });
    // New dropdown choices (for example a new customer) change the project fields.
    updateTag(TAGS.projectFields);
    return report;
  });
}

// ---------------------------------------------------------------------------
// Security
// ---------------------------------------------------------------------------

/** Invalidates every session (all browsers and devices), then ends this one. The browser goes to /login. */
export async function signOutEverywhereAction(): Promise<ActionResult<null>> {
  const r = await runQuery(async () => {
    await bumpEpoch();
    return null;
  });
  if (!r.ok) return r;
  await endSession();
  return ok(null);
}
