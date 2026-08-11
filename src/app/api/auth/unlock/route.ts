import { NextResponse } from "next/server";
import {
  SITE_ACCESS_COOKIE,
  SITE_ACCESS_COOKIE_MAX_AGE,
  deriveAccessToken,
  isSiteAccessProtectionEnabled,
  verifySitePassword,
} from "@/lib/auth/site-access";

export const runtime = "nodejs";

export async function POST(request: Request) {
  if (!isSiteAccessProtectionEnabled()) {
    return NextResponse.json({ ok: true, unlocked: true, protectionEnabled: false });
  }

  let password = "";
  try {
    const body = (await request.json()) as { password?: unknown };
    password = typeof body.password === "string" ? body.password : "";
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (!(await verifySitePassword(password))) {
    return NextResponse.json({ error: "密码错误" }, { status: 401 });
  }

  const token = await deriveAccessToken(password);
  const response = NextResponse.json({ ok: true, unlocked: true, protectionEnabled: true });
  response.cookies.set({
    name: SITE_ACCESS_COOKIE,
    value: token,
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SITE_ACCESS_COOKIE_MAX_AGE,
  });
  return response;
}
