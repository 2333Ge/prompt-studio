import { NextResponse } from "next/server";
import { withSiteAccess } from "@/lib/auth/server";
import { isExportBundle } from "@/lib/sync/bundle";
import { importExportBundle, isSyncDbConfigured } from "@/lib/sync/db";

export const runtime = "nodejs";

export const POST = withSiteAccess(async (request: Request) => {
  if (!isSyncDbConfigured()) {
    return NextResponse.json({ error: "Database sync is not configured" }, { status: 503 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const bundle =
    body && typeof body === "object" && "bundle" in body
      ? (body as { bundle: unknown }).bundle
      : body;

  if (!isExportBundle(bundle)) {
    return NextResponse.json({ error: "Invalid ExportBundle payload" }, { status: 400 });
  }

  try {
    const { updatedAt } = await importExportBundle(bundle);
    return NextResponse.json({
      updatedAt,
      promptCount: bundle.prompts.length,
      tagCount: bundle.tags.length,
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Import failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
});
