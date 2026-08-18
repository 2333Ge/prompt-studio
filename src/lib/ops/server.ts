import "server-only";

import { OPS_CACHE_TTL_MS } from "@/lib/ops/quotas";
import type { DatabaseUsage, MediaUsage, OpsStatus } from "@/lib/ops/types";
import { isR2Configured, listR2PrefixUsage } from "@/lib/storage/r2-server";
import { getDatabaseUsage, isSyncDbConfigured } from "@/lib/sync/db";

let cache: { expiresAt: number; payload: OpsStatus } | null = null;

export async function getCachedOpsStatus(): Promise<OpsStatus> {
  const now = Date.now();
  if (cache && cache.expiresAt > now) return cache.payload;

  const payload = await loadOpsStatus();
  if (canCache(payload)) {
    cache = { expiresAt: now + OPS_CACHE_TTL_MS, payload };
  }
  return payload;
}

async function loadOpsStatus(): Promise<OpsStatus> {
  const [database, media] = await Promise.all([loadDatabaseUsage(), loadMediaUsage()]);
  return {
    fetchedAt: new Date().toISOString(),
    cacheTtlMs: OPS_CACHE_TTL_MS,
    database,
    media,
  };
}

async function loadDatabaseUsage(): Promise<DatabaseUsage> {
  if (!isSyncDbConfigured()) return { configured: false };
  try {
    const usage = await getDatabaseUsage();
    return { configured: true, ...usage };
  } catch (error) {
    return {
      configured: true,
      error: error instanceof Error ? error.message : "读取数据库占用失败",
    };
  }
}

async function loadMediaUsage(): Promise<MediaUsage> {
  if (!isR2Configured()) return { configured: false };
  try {
    const usage = await listR2PrefixUsage();
    return { configured: true, ...usage };
  } catch (error) {
    return {
      configured: true,
      error: error instanceof Error ? error.message : "读取图床占用失败",
    };
  }
}

function canCache(payload: OpsStatus): boolean {
  const dbOk = !payload.database.configured || !("error" in payload.database);
  const mediaOk = !payload.media.configured || !("error" in payload.media);
  return dbOk && mediaOk;
}
