import { NextResponse } from "next/server";
import { withSiteAccess } from "@/lib/auth/server";
import { isR2Configured } from "@/lib/storage/r2-server";

export const runtime = "nodejs";

export const GET = withSiteAccess(async () => {
  return NextResponse.json({ configured: isR2Configured() });
});
