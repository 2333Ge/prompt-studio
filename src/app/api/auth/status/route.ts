import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import {
  SITE_ACCESS_COOKIE,
  isSiteAccessProtectionEnabled,
  isValidAccessToken,
} from "@/lib/auth/site-access";

export const runtime = "nodejs";

export async function GET() {
  const protectionEnabled = isSiteAccessProtectionEnabled();
  if (!protectionEnabled) {
    return NextResponse.json({ protectionEnabled: false, unlocked: true });
  }

  const jar = await cookies();
  const unlocked = await isValidAccessToken(jar.get(SITE_ACCESS_COOKIE)?.value);
  return NextResponse.json({ protectionEnabled: true, unlocked });
}
