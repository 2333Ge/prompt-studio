import { NextResponse } from "next/server";
import { withSiteAccess } from "@/lib/auth/server";
import { getSyncSnapshot, isSyncDbConfigured } from "@/lib/sync/db";

export const runtime = "nodejs";

export const GET = withSiteAccess(async () => {
  if (!isSyncDbConfigured()) {
    return NextResponse.json({ configured: false, updatedAt: null });
  }

  try {
    const snapshot = await getSyncSnapshot();
    return NextResponse.json({
      configured: true,
      updatedAt: snapshot?.updatedAt ?? null,
      promptCount: snapshot?.bundle.prompts.length ?? 0,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Failed to read sync status";
    return NextResponse.json({ error: message, configured: true }, { status: 500 });
  }
});
