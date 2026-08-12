import { NextResponse } from "next/server";
import { withSiteAccess } from "@/lib/auth/server";
import { getSyncSnapshot, isExportBundle, isSyncDbConfigured, putSyncSnapshot } from "@/lib/sync/db";

export const runtime = "nodejs";

export const GET = withSiteAccess(async () => {
  if (!isSyncDbConfigured()) {
    return NextResponse.json({ error: "Database sync is not configured" }, { status: 503 });
  }

  try {
    const snapshot = await getSyncSnapshot();
    if (!snapshot) {
      return NextResponse.json({ error: "No cloud snapshot yet" }, { status: 404 });
    }
    return NextResponse.json({
      bundle: snapshot.bundle,
      updatedAt: snapshot.updatedAt,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Pull failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
});

export const PUT = withSiteAccess(async (request: Request) => {
  if (!isSyncDbConfigured()) {
    return NextResponse.json({ error: "Database sync is not configured" }, { status: 503 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const bundle = body && typeof body === "object" && "bundle" in body
    ? (body as { bundle: unknown }).bundle
    : body;

  if (!isExportBundle(bundle)) {
    return NextResponse.json({ error: "Invalid ExportBundle payload" }, { status: 400 });
  }

  try {
    const { updatedAt } = await putSyncSnapshot(bundle);
    return NextResponse.json({
      updatedAt,
      promptCount: bundle.prompts.length,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Push failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
});
