import { NextResponse } from "next/server";
import { withSiteAccess } from "@/lib/auth/server";
import { jsonServerError, requireSyncDbConfigured } from "@/lib/api/http";
import { exportAllEntities } from "@/lib/sync/db";

export const runtime = "nodejs";

export const GET = withSiteAccess(async () => {
  const syncError = requireSyncDbConfigured();
  if (syncError) return syncError;

  try {
    const { bundle, updatedAt } = await exportAllEntities();
    return NextResponse.json({ bundle, updatedAt });
  } catch (error) {
    return jsonServerError(error, "Export failed");
  }
});
