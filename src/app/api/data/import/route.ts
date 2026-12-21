import { NextResponse } from "next/server";
import { withSiteAccess } from "@/lib/auth/server";
import { jsonError, jsonServerError, parseJsonBody, requireSyncDbConfigured } from "@/lib/api/http";
import { isExportBundle } from "@/lib/sync/bundle";
import { importExportBundle } from "@/lib/sync/db";

export const runtime = "nodejs";

export const POST = withSiteAccess(async (request: Request) => {
  const syncError = requireSyncDbConfigured();
  if (syncError) return syncError;

  const parsed = await parseJsonBody(request);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;

  const bundle =
    body && typeof body === "object" && "bundle" in body
      ? (body as { bundle: unknown }).bundle
      : body;

  if (!isExportBundle(bundle)) {
    return jsonError("Invalid ExportBundle payload", 400);
  }

  try {
    const { updatedAt, cursor } = await importExportBundle(bundle);
    return NextResponse.json({
      updatedAt,
      cursor,
      promptCount: bundle.prompts.length,
      tagCount: bundle.tags.length,
    });
  } catch (error) {
    return jsonServerError(error, "Import failed");
  }
});
