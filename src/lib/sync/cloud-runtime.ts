import { pushSyncBundle, pullSyncBundle } from "@/lib/sync/client";
import {
  flushMemoryPersist,
  loadMemoryFromBundle,
  memoryToBundle,
  resetMemoryTables,
  setMemoryPersistHandler,
} from "@/lib/sync/memory-store";
import { getDb } from "@/lib/db";
import { importExportRepository as dexieImportExportRepository } from "@/lib/repositories/dexie-repositories";
import { setDataSourceMode } from "@/lib/repositories/active";
import type { ExportBundle } from "@/types";
import { toast } from "sonner";

export type CloudAuthHandler = () => void;

let authHandler: CloudAuthHandler | null = null;
let persisting = false;

export function setCloudAuthHandler(handler: CloudAuthHandler | null) {
  authHandler = handler;
}

function notifyAuthRequired() {
  authHandler?.();
}

async function persistMemoryToCloud() {
  if (persisting) return;
  persisting = true;
  try {
    await pushSyncBundle(memoryToBundle());
  } catch (error) {
    if (error instanceof Error && error.message === "SITE_ACCESS_REQUIRED") {
      notifyAuthRequired();
      return;
    }
    throw error;
  } finally {
    persisting = false;
  }
}

export async function activateCloudMode(bundle: ExportBundle) {
  resetMemoryTables(bundle);
  setMemoryPersistHandler(() => {
    void persistMemoryToCloud().catch((error) => {
      console.error(error);
      if (!(error instanceof Error && error.message === "SITE_ACCESS_REQUIRED")) {
        toast.error(error instanceof Error ? error.message : "云端保存失败");
      }
    });
  });
  setDataSourceMode("cloud");
  await pushSyncBundle(bundle).catch((error) => {
    if (error instanceof Error && error.message === "SITE_ACCESS_REQUIRED") {
      notifyAuthRequired();
      throw error;
    }
    throw error;
  });
}

export async function hydrateCloudModeFromRemote() {
  try {
    const { bundle } = await pullSyncBundle();
    loadMemoryFromBundle(bundle);
  } catch (error) {
    if (error instanceof Error && error.message === "SITE_ACCESS_REQUIRED") {
      notifyAuthRequired();
      throw error;
    }
    if (error instanceof Error && error.message.includes("还没有快照")) {
      resetMemoryTables();
    } else {
      throw error;
    }
  }
  setMemoryPersistHandler(() => {
    void persistMemoryToCloud().catch((error) => {
      console.error(error);
      if (!(error instanceof Error && error.message === "SITE_ACCESS_REQUIRED")) {
        toast.error(error instanceof Error ? error.message : "云端保存失败");
      }
    });
  });
  setDataSourceMode("cloud");
}

export async function flushCloudPersist() {
  await flushMemoryPersist();
}

/** Leave cloud mode: write current cloud/memory snapshot into IndexedDB, then use local. */
export async function deactivateCloudModeToLocal() {
  await flushMemoryPersist();
  const bundle = memoryToBundle();
  setMemoryPersistHandler(null);
  setDataSourceMode("local");
  await getDb().open();
  await dexieImportExportRepository.importBundle(bundle, "overwrite");
  resetMemoryTables();
}

export function deactivateCloudRuntime() {
  setMemoryPersistHandler(null);
  setDataSourceMode("local");
  resetMemoryTables();
}
