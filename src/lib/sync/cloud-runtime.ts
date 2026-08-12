import { getDb } from "@/lib/db";
import { setDataSourceMode } from "@/lib/repositories/active";
import { importExportRepository as dexieImportExportRepository } from "@/lib/repositories/dexie-repositories";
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

export function deactivateCloudRuntime() {
  setDataSourceMode("local");
}
