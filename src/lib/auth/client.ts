import { SITE_ACCESS_REQUIRED_CODE } from "@/lib/auth/site-access";

export interface SiteAccessStatus {
  protectionEnabled: boolean;
  unlocked: boolean;
}

export function isSiteAccessRequiredResponse(
  response: Response,
  payload?: { code?: string } | null,
): boolean {
  return response.status === 401 || payload?.code === SITE_ACCESS_REQUIRED_CODE;
}

export async function fetchSiteAccessStatus(): Promise<SiteAccessStatus> {
  const response = await fetch("/api/auth/status", { credentials: "same-origin" });
  if (!response.ok) {
    return { protectionEnabled: true, unlocked: false };
  }
  return (await response.json()) as SiteAccessStatus;
}

export async function unlockSiteAccess(password: string): Promise<void> {
  const response = await fetch("/api/auth/unlock", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password }),
  });
  const payload = (await response.json().catch(() => null)) as { error?: string } | null;
  if (!response.ok) {
    throw new Error(payload?.error || `解锁失败 (${response.status})`);
  }
}

export async function lockSiteAccess(): Promise<void> {
  const response = await fetch("/api/auth/lock", {
    method: "POST",
    credentials: "same-origin",
  });
  if (!response.ok) {
    throw new Error(`锁定失败 (${response.status})`);
  }
}
