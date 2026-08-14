import { isSiteAccessRequiredResponse } from "@/lib/auth/client";
import { assertResponseOk, requestSameOrigin } from "@/lib/http/client";
import { notifyCloudAuthRequired } from "@/lib/sync/cloud-auth";
import type { SyncCollection } from "@/lib/sync/collections";
import type { ExportBundle } from "@/types";

export interface DataStatus {
  configured: boolean;
  updatedAt: string | null;
  promptCount?: number;
  tagCount?: number;
  categoryCount?: number;
  schemaCount?: number;
}

const listCache = new Map<string, { id: string }[]>();

function listCacheKey(collection: SyncCollection, query?: Record<string, string>) {
  const params = new URLSearchParams(query);
  const qs = params.toString();
  return qs ? `${collection}?${qs}` : collection;
}

function invalidateListCache(collection?: SyncCollection) {
  if (!collection) {
    listCache.clear();
    return;
  }
  const prefix = `${collection}`;
  for (const key of listCache.keys()) {
    if (key === prefix || key.startsWith(`${prefix}?`)) {
      listCache.delete(key);
    }
  }
}

async function requestJson(input: string, init?: RequestInit) {
  const result = await requestSameOrigin(input, init);
  if (isSiteAccessRequiredResponse(result.response, result.payload)) {
    notifyCloudAuthRequired();
    throw new Error("SITE_ACCESS_REQUIRED");
  }
  return result;
}

export async function fetchDataStatus(): Promise<DataStatus> {
  const { response, payload } = await requestJson("/api/data/status");
  assertResponseOk(response, payload, "读取状态失败");
  return {
    configured: Boolean(payload?.configured),
    updatedAt: (payload?.updatedAt as string | null) ?? null,
    promptCount: payload?.promptCount as number | undefined,
    tagCount: payload?.tagCount as number | undefined,
    categoryCount: payload?.categoryCount as number | undefined,
    schemaCount: payload?.schemaCount as number | undefined,
  };
}

export async function listCollection<T extends { id: string }>(
  collection: SyncCollection,
  query?: Record<string, string>,
): Promise<T[]> {
  const key = listCacheKey(collection, query);
  const cached = listCache.get(key);
  if (cached) return cached as T[];

  const params = new URLSearchParams(query);
  const qs = params.toString();
  const { response, payload } = await requestJson(
    `/api/data/${collection}${qs ? `?${qs}` : ""}`,
  );
  assertResponseOk(response, payload, `读取 ${collection} 失败`);
  const items = (payload?.items as T[]) ?? [];
  listCache.set(key, items);
  return items;
}

export async function getCollectionItem<T extends { id: string }>(
  collection: SyncCollection,
  id: string,
): Promise<T | null> {
  const { response, payload } = await requestJson(
    `/api/data/${collection}?id=${encodeURIComponent(id)}`,
  );
  if (response.status === 404) return null;
  assertResponseOk(response, payload, "读取失败");
  return (payload?.item as T) ?? null;
}

export async function upsertCollectionItem<T extends { id: string }>(
  collection: SyncCollection,
  item: T,
): Promise<T> {
  const { response, payload } = await requestJson(`/api/data/${collection}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ item }),
  });
  assertResponseOk(response, payload, "保存失败");
  invalidateListCache();
  return (payload?.item as T) ?? item;
}

export async function deleteCollectionItem(collection: SyncCollection, id: string): Promise<void> {
  const { response, payload } = await requestJson(
    `/api/data/${collection}?id=${encodeURIComponent(id)}`,
    { method: "DELETE" },
  );
  assertResponseOk(response, payload, "删除失败");
  invalidateListCache();
}

export async function importDataBundle(bundle: ExportBundle): Promise<{ updatedAt: string }> {
  const { response, payload } = await requestJson("/api/data/import", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ bundle }),
  });
  assertResponseOk(response, payload, "导入失败");
  invalidateListCache();
  return { updatedAt: (payload?.updatedAt as string) ?? new Date().toISOString() };
}

export async function exportDataBundle(): Promise<{ bundle: ExportBundle; updatedAt: string | null }> {
  const { response, payload } = await requestJson("/api/data/export");
  if (!response.ok || !payload?.bundle) {
    throw new Error((payload?.error as string) || `导出失败 (${response.status})`);
  }
  return {
    bundle: payload.bundle as ExportBundle,
    updatedAt: (payload.updatedAt as string | null) ?? null,
  };
}
