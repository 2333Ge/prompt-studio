import { getDb } from "@/lib/db";
import { migrateFlatTagNames } from "@/lib/db/migrate-tags";
import { setDataSourceMode } from "@/lib/repositories/active";
import { importExportRepository as dexieImportExportRepository } from "@/lib/repositories/dexie-repositories";
import { seedIfEmpty } from "@/lib/seed";
import { useSettingsStore } from "@/lib/stores";
import { exportDataBundle } from "@/lib/sync/client";

export { setCloudAuthHandler, notifyCloudAuthRequired } from "@/lib/sync/cloud-auth";

/** Switch to cloud repos; pages fetch their own collections. */
export function activateCloudMode() {
  setDataSourceMode("cloud");
}

/** Leave cloud: download all collections into IndexedDB, then use local. */
export async function deactivateCloudModeToLocal() {
  const { bundle } = await exportDataBundle();
  setDataSourceMode("local");
  await getDb().open();
  await dexieImportExportRepository.importBundle(bundle, "overwrite");
}

/**
 * Leave cloud without downloading (auth broken / offline).
 * Uses existing IndexedDB; may be stale or empty after long cloud use.
 */
export async function fallbackCloudModeToLocal() {
  setDataSourceMode("local");
  await getDb().open();
  await migrateFlatTagNames();
  await seedIfEmpty();
}

/** Persist local mode and reload so all pages drop cloud repos. */
export async function switchToOfflineLocal() {
  useSettingsStore.getState().disableCloudData();
  await fallbackCloudModeToLocal();
  window.location.reload();
}
