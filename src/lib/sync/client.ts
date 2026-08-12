import { isSiteAccessRequiredResponse } from "@/lib/auth/client";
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

async function parseJson(response: Response) {
  return (await response.json().catch(() => null)) as Record<string, unknown> | null;
}

function throwIfAuth(response: Response, payload: Record<string, unknown> | null) {
  if (isSiteAccessRequiredResponse(response, payload)) {
    notifyCloudAuthRequired();
    throw new Error("SITE_ACCESS_REQUIRED");
  }
}

export async function fetchDataStatus(): Promise<DataStatus> {
  const response = await fetch("/api/data/status", { credentials: "same-origin" });
  const payload = await parseJson(response);
  throwIfAuth(response, payload);
  if (!response.ok) {
    throw new Error((payload?.error as string) || `读取状态失败 (${response.status})`);
  }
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
  const params = new URLSearchParams(query);
  const qs = params.toString();
  const response = await fetch(`/api/data/${collection}${qs ? `?${qs}` : ""}`, {
    credentials: "same-origin",
  });
  const payload = await parseJson(response);
  throwIfAuth(response, payload);
  if (!response.ok) {
    throw new Error((payload?.error as string) || `读取 ${collection} 失败 (${response.status})`);
  }
  return (payload?.items as T[]) ?? [];
}

export async function getCollectionItem<T extends { id: string }>(
  collection: SyncCollection,
  id: string,
): Promise<T | null> {
  const response = await fetch(`/api/data/${collection}?id=${encodeURIComponent(id)}`, {
    credentials: "same-origin",
  });
  const payload = await parseJson(response);
  throwIfAuth(response, payload);
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error((payload?.error as string) || `读取失败 (${response.status})`);
  }
  return (payload?.item as T) ?? null;
}

export async function upsertCollectionItem<T extends { id: string }>(
  collection: SyncCollection,
  item: T,
): Promise<T> {
  const response = await fetch(`/api/data/${collection}`, {
    method: "PUT",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ item }),
  });
  const payload = await parseJson(response);
  throwIfAuth(response, payload);
  if (!response.ok) {
    throw new Error((payload?.error as string) || `保存失败 (${response.status})`);
  }
  return (payload?.item as T) ?? item;
}

export async function deleteCollectionItem(collection: SyncCollection, id: string): Promise<void> {
  const response = await fetch(`/api/data/${collection}?id=${encodeURIComponent(id)}`, {
    method: "DELETE",
    credentials: "same-origin",
  });
  const payload = await parseJson(response);
  throwIfAuth(response, payload);
  if (!response.ok) {
    throw new Error((payload?.error as string) || `删除失败 (${response.status})`);
  }
}

export async function importDataBundle(bundle: ExportBundle): Promise<{ updatedAt: string }> {
  const response = await fetch("/api/data/import", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ bundle }),
  });
  const payload = await parseJson(response);
  throwIfAuth(response, payload);
  if (!response.ok) {
    throw new Error((payload?.error as string) || `导入失败 (${response.status})`);
  }
  return { updatedAt: (payload?.updatedAt as string) ?? new Date().toISOString() };
}

export async function exportDataBundle(): Promise<{ bundle: ExportBundle; updatedAt: string | null }> {
  const response = await fetch("/api/data/export", { credentials: "same-origin" });
  const payload = await parseJson(response);
  throwIfAuth(response, payload);
  if (!response.ok || !payload?.bundle) {
    throw new Error((payload?.error as string) || `导出失败 (${response.status})`);
  }
  return {
    bundle: payload.bundle as ExportBundle,
    updatedAt: (payload.updatedAt as string | null) ?? null,
  };
}
