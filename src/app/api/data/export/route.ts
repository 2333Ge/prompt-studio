import { NextResponse } from "next/server";
import { withSiteAccess } from "@/lib/auth/server";
import { exportAllEntities, isSyncDbConfigured } from "@/lib/sync/db";

export const runtime = "nodejs";

export const GET = withSiteAccess(async () => {
  if (!isSyncDbConfigured()) {
    return NextResponse.json({ error: "Database sync is not configured" }, { status: 503 });
  }

  try {
    const { bundle, updatedAt } = await exportAllEntities();
    return NextResponse.json({ bundle, updatedAt });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Export failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
});
