import { SITE_ACCESS_REQUIRED_CODE } from "@/lib/auth/site-access";
import { assertResponseOk, requestSameOrigin } from "@/lib/http/client";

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
  const { response, payload } = await requestSameOrigin("/api/auth/status");
  if (!response.ok) {
    return { protectionEnabled: true, unlocked: false };
  }
  return {
    protectionEnabled: Boolean(payload?.protectionEnabled),
    unlocked: Boolean(payload?.unlocked),
  };
}

export async function unlockSiteAccess(password: string): Promise<void> {
  const { response, payload } = await requestSameOrigin("/api/auth/unlock", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ password }),
  });
  assertResponseOk(response, payload, "解锁失败");
}

export async function lockSiteAccess(): Promise<void> {
  const { response } = await requestSameOrigin("/api/auth/lock", {
    method: "POST",
  });
  if (!response.ok) {
    throw new Error(`锁定失败 (${response.status})`);
  }
}
