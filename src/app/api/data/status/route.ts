import { NextResponse } from "next/server";
import { withSiteAccess } from "@/lib/auth/server";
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
    const message = error instanceof Error ? error.message : "Failed to read status";
    return NextResponse.json({ error: message, configured: true }, { status: 500 });
  }
});
