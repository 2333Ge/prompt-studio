import { getDb } from "@/lib/db";
import { migrateFlatTagNames } from "@/lib/db/migrate-tags";
import { setDataSourceMode } from "@/lib/repositories/active";
import { seedIfEmpty } from "@/lib/seed";
import { useSettingsStore } from "@/lib/stores";
import {
  clearSyncState,
  setLocalSyncCursor,
  syncNow,
} from "@/lib/sync/engine";

export { setCloudAuthHandler, notifyCloudAuthRequired } from "@/lib/sync/cloud-auth";

/** Enable cloud sync mode against Neon while keeping Dexie as the primary store. */
export function activateCloudMode() {
  setDataSourceMode("cloud");
}

/** Pull initial snapshot from Neon after enabling cloud sync. */
export async function enableCloudSyncRuntime(options?: {
  uploadedCursor?: number;
  forceFull?: boolean;
}) {
  useSettingsStore.getState().enableCloudData();
  setDataSourceMode("cloud");
  if (options?.uploadedCursor != null && options.uploadedCursor > 0) {
    await setLocalSyncCursor(options.uploadedCursor);
    return;
  }
  await syncNow({ forceFull: options?.forceFull ?? true });
}

/** Leave cloud sync gracefully: flush pending outbox, clear sync metadata, keep local Dexie data. */
export async function deactivateCloudModeToLocal() {
  try {
    await syncNow();
  } catch (error) {
    if (error instanceof Error && error.message === "SITE_ACCESS_REQUIRED") {
      throw error;
    }
    // Best-effort flush; continue disabling if remote is unreachable.
  }
  await clearSyncState();
  setDataSourceMode("local");
  useSettingsStore.getState().disableCloudData();
}

/**
 * Leave cloud without syncing (auth broken / offline).
 * Keeps existing local IndexedDB data as-is.
 */
export async function fallbackCloudModeToLocal() {
  await clearSyncState();
  setDataSourceMode("local");
  await getDb().open();
  await migrateFlatTagNames();
  await seedIfEmpty();
}

/** Persist local mode and clear cloud sync state. */
export async function switchToOfflineLocal() {
  useSettingsStore.getState().disableCloudData();
  await fallbackCloudModeToLocal();
}
