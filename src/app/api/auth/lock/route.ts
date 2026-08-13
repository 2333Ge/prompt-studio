import { NextResponse } from "next/server";
import { siteAccessCookieOptions } from "@/lib/auth/site-access";

export const runtime = "nodejs";

export async function POST() {
  const response = NextResponse.json({ ok: true, unlocked: false });
  response.cookies.set({
    ...siteAccessCookieOptions(0),
    value: "",
  });
  return response;
}
