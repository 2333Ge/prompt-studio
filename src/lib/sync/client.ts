import { isSiteAccessRequiredResponse } from "@/lib/auth/client";
import type { ExportBundle } from "@/types";

export interface SyncStatus {
  configured: boolean;
  updatedAt: string | null;
  promptCount?: number;
}

export async function fetchSyncStatus(): Promise<SyncStatus> {
  const response = await fetch("/api/sync/status", { credentials: "same-origin" });
  const payload = (await response.json().catch(() => null)) as
    | (SyncStatus & { error?: string; code?: string })
    | null;

  if (isSiteAccessRequiredResponse(response, payload)) {
    throw new Error("SITE_ACCESS_REQUIRED");
  }
  if (!response.ok) {
    throw new Error(payload?.error || `读取同步状态失败 (${response.status})`);
  }
  return {
    configured: Boolean(payload?.configured),
    updatedAt: payload?.updatedAt ?? null,
    promptCount: payload?.promptCount,
  };
}

export async function pushSyncBundle(bundle: ExportBundle): Promise<{ updatedAt: string; promptCount: number }> {
  const response = await fetch("/api/sync", {
    method: "PUT",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ bundle }),
  });
  const payload = (await response.json().catch(() => null)) as
    | { updatedAt?: string; promptCount?: number; error?: string; code?: string }
    | null;

  if (isSiteAccessRequiredResponse(response, payload)) {
    throw new Error("SITE_ACCESS_REQUIRED");
  }
  if (!response.ok) {
    throw new Error(payload?.error || `推送失败 (${response.status})`);
  }
  return {
    updatedAt: payload?.updatedAt ?? new Date().toISOString(),
    promptCount: payload?.promptCount ?? bundle.prompts.length,
  };
}

export async function pullSyncBundle(): Promise<{ bundle: ExportBundle; updatedAt: string }> {
  const response = await fetch("/api/sync", { credentials: "same-origin" });
  const payload = (await response.json().catch(() => null)) as
    | { bundle?: ExportBundle; updatedAt?: string; error?: string; code?: string }
    | null;

  if (isSiteAccessRequiredResponse(response, payload)) {
    throw new Error("SITE_ACCESS_REQUIRED");
  }
  if (response.status === 404) {
    throw new Error("云端还没有快照，请先在本机推送");
  }
  if (!response.ok || !payload?.bundle) {
    throw new Error(payload?.error || `拉取失败 (${response.status})`);
  }
  return {
    bundle: payload.bundle,
    updatedAt: payload.updatedAt ?? new Date().toISOString(),
  };
}
