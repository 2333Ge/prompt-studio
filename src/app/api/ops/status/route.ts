import { NextResponse } from "next/server";
import { withSiteAccess } from "@/lib/auth/server";
import { jsonServerError } from "@/lib/api/http";
import { getCachedOpsStatus } from "@/lib/ops/server";

export const runtime = "nodejs";

export const GET = withSiteAccess(async () => {
  try {
    const status = await getCachedOpsStatus();
    return NextResponse.json(status);
  } catch (error) {
    return jsonServerError(error, "Failed to read usage");
  }
});
