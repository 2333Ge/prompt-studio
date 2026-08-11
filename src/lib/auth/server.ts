import "server-only";

import { cookies } from "next/headers";
import {
  SITE_ACCESS_COOKIE,
  isSiteAccessProtectionEnabled,
  isValidAccessToken,
} from "@/lib/auth/site-access";
import { unauthorizedSiteAccessResponse } from "@/lib/auth/guard";

/**
 * Route handlers: defense-in-depth check (use even when middleware already guards).
 * Returns a 401 response when locked; otherwise null.
 *
 * @example
 * export async function POST(request: Request) {
 *   const denied = await requireSiteAccess();
 *   if (denied) return denied;
 *   ...
 * }
 */
export async function requireSiteAccess(): Promise<Response | null> {
  if (!isSiteAccessProtectionEnabled()) return null;
  const jar = await cookies();
  if (await isValidAccessToken(jar.get(SITE_ACCESS_COOKIE)?.value)) return null;
  return unauthorizedSiteAccessResponse();
}

/**
 * Wraps a route handler so new `/api/*` endpoints inherit the same gate.
 *
 * @example
 * import { withSiteAccess } from "@/lib/auth/server";
 *
 * export const POST = withSiteAccess(async (request) => {
 *   return NextResponse.json({ ok: true });
 * });
 */
export function withSiteAccess<Args extends unknown[]>(
  handler: (...args: Args) => Response | Promise<Response>,
): (...args: Args) => Promise<Response> {
  return async (...args: Args) => {
    const denied = await requireSiteAccess();
    if (denied) return denied;
    return handler(...args);
  };
}
