export const SITE_ACCESS_COOKIE = "ps_site_access";
export const SITE_ACCESS_COOKIE_MAX_AGE = 60 * 60 * 24 * 30;
export const SITE_ACCESS_REQUIRED_CODE = "SITE_ACCESS_REQUIRED";

/** Paths under /api that stay reachable without unlock (auth itself). */
export const SITE_ACCESS_PUBLIC_API_PREFIXES = ["/api/auth/"] as const;

export function getSiteAccessPassword(): string {
  return process.env.SITE_ACCESS_PASSWORD?.trim() ?? "";
}

export function isSiteAccessProtectionEnabled(): boolean {
  return getSiteAccessPassword().length > 0;
}

export function isPublicApiPath(pathname: string): boolean {
  return SITE_ACCESS_PUBLIC_API_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

export async function deriveAccessToken(password: string): Promise<string> {
  const data = new TextEncoder().encode(`prompt-studio-access:v1:${password}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export async function getExpectedAccessToken(): Promise<string | null> {
  const password = getSiteAccessPassword();
  if (!password) return null;
  return deriveAccessToken(password);
}

export function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i += 1) {
    mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return mismatch === 0;
}

export async function isValidAccessToken(token: string | undefined | null): Promise<boolean> {
  if (!isSiteAccessProtectionEnabled()) return true;
  if (!token) return false;
  const expected = await getExpectedAccessToken();
  if (!expected) return true;
  return timingSafeEqual(token, expected);
}

export async function verifySitePassword(password: string): Promise<boolean> {
  const expectedPassword = getSiteAccessPassword();
  if (!expectedPassword) return true;
  return timingSafeEqual(password, expectedPassword);
}

export function siteAccessCookieOptions(maxAge: number) {
  return {
    name: SITE_ACCESS_COOKIE,
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge,
  };
}
