import { NextResponse } from "next/server";
import { withSiteAccess } from "@/lib/auth/server";
import { jsonServerError, requireSyncDbConfigured } from "@/lib/api/http";
import { pullSyncChanges } from "@/lib/sync/db";

export const runtime = "nodejs";

export const GET = withSiteAccess(async (request: Request) => {
  const syncError = requireSyncDbConfigured();
  if (syncError) return syncError;

  try {
    const url = new URL(request.url);
    const rawSince = url.searchParams.get("since");
    const parsed = rawSince ? Number(rawSince) : 0;
    const since = Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 0;

    const result = await pullSyncChanges(since);
    return NextResponse.json(result, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return jsonServerError(error, "Sync pull failed");
  }
});
