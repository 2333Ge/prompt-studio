import { isSiteAccessRequiredResponse } from "@/lib/auth/client";
import { assertResponseOk, requestSameOrigin } from "@/lib/http/client";
import { notifyCloudAuthRequired } from "@/lib/sync/cloud-auth";
import type { SyncMutation, SyncPullResponse, SyncPushResponse } from "@/lib/sync/types";
import type { ExportBundle } from "@/types";

export interface DataStatus {
  configured: boolean;
  updatedAt: string | null;
  promptCount?: number;
  tagCount?: number;
  categoryCount?: number;
  schemaCount?: number;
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

export async function pullSyncChanges(since: number): Promise<SyncPullResponse> {
  const { response, payload } = await requestJson(`/api/sync/pull?since=${encodeURIComponent(String(since))}`, {
    cache: "no-store",
  });
  assertResponseOk(response, payload, "同步拉取失败");
  return {
    full: Boolean(payload?.full),
    cursor: Number(payload?.cursor ?? 0),
    changes: Array.isArray(payload?.changes) ? (payload.changes as SyncPullResponse["changes"]) : [],
  };
}

export async function pushSyncChanges(
  mutations: SyncMutation[],
  options?: { keepalive?: boolean },
): Promise<SyncPushResponse> {
  const { response, payload } = await requestJson("/api/sync/push", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mutations }),
    keepalive: options?.keepalive,
  });
  assertResponseOk(response, payload, "同步推送失败");
  return {
    applied: Number(payload?.applied ?? 0),
    cursor: Number(payload?.cursor ?? 0),
  };
}

export async function importDataBundle(
  bundle: ExportBundle,
): Promise<{ updatedAt: string; cursor: number }> {
  const { response, payload } = await requestJson("/api/data/import", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ bundle }),
  });
  assertResponseOk(response, payload, "导入失败");
  return {
    updatedAt: (payload?.updatedAt as string) ?? new Date().toISOString(),
    cursor: Number(payload?.cursor ?? 0),
  };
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
