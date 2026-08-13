import { NextResponse } from "next/server";
import { withSiteAccess } from "@/lib/auth/server";
import { jsonServerError } from "@/lib/api/http";
import { getSyncStatusCounts, isSyncDbConfigured } from "@/lib/sync/db";

export const runtime = "nodejs";

export const GET = withSiteAccess(async () => {
  if (!isSyncDbConfigured()) {
    return NextResponse.json({ configured: false, updatedAt: null });
  }

  try {
    const status = await getSyncStatusCounts();
    return NextResponse.json(status);
  } catch (error) {
    return jsonServerError(error, "Failed to read status", { configured: true });
  }
});
