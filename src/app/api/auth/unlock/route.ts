import { NextResponse } from "next/server";
import { jsonError, parseJsonBody } from "@/lib/api/http";
import {
  SITE_ACCESS_COOKIE_MAX_AGE,
  deriveAccessToken,
  isSiteAccessProtectionEnabled,
  siteAccessCookieOptions,
  verifySitePassword,
} from "@/lib/auth/site-access";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!isSiteAccessProtectionEnabled()) {
    return NextResponse.json({ ok: true, unlocked: true, protectionEnabled: false });
  }

  const parsed = await parseJsonBody(request);
  if (!parsed.ok) return parsed.response;

  const password =
    parsed.body && typeof parsed.body === "object" && "password" in parsed.body
      ? typeof (parsed.body as { password: unknown }).password === "string"
        ? (parsed.body as { password: string }).password
        : ""
      : "";

  if (!(await verifySitePassword(password))) {
    return jsonError("密码错误", 401);
  }

  const token = await deriveAccessToken(password);
  const response = NextResponse.json({ ok: true, unlocked: true, protectionEnabled: true });
  response.cookies.set({
    ...siteAccessCookieOptions(SITE_ACCESS_COOKIE_MAX_AGE),
    value: token,
  });
  return response;
}
