import { NextResponse, type NextRequest } from "next/server";
import {
  SITE_ACCESS_COOKIE,
  SITE_ACCESS_REQUIRED_CODE,
  isPublicApiPath,
  isSiteAccessProtectionEnabled,
  isValidAccessToken,
} from "@/lib/auth/site-access";

export function unauthorizedSiteAccessResponse(): NextResponse {
  return NextResponse.json(
    { error: "Unauthorized", code: SITE_ACCESS_REQUIRED_CODE },
    { status: 401 },
  );
}

/** Edge / middleware: reject protected API calls without a valid cookie. */
export async function guardApiRequest(request: NextRequest): Promise<NextResponse | null> {
  if (!isSiteAccessProtectionEnabled()) return null;
  if (isPublicApiPath(request.nextUrl.pathname)) return null;

  const token = request.cookies.get(SITE_ACCESS_COOKIE)?.value;
  if (await isValidAccessToken(token)) return null;
  return unauthorizedSiteAccessResponse();
}
