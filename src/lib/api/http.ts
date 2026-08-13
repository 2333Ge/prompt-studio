import { NextResponse } from "next/server";
import { isSyncCollection, type SyncCollection } from "@/lib/sync/collections";
import { isSyncDbConfigured } from "@/lib/sync/db";

export function jsonError(error: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error, ...extra }, { status });
}

export function jsonServerError(error: unknown, fallback: string, extra?: Record<string, unknown>) {
  const message = error instanceof Error ? error.message : fallback;
  return jsonError(message, 500, extra);
}

export async function parseJsonBody(request: Request): Promise<
  { ok: true; body: unknown } | { ok: false; response: NextResponse }
> {
  try {
    return { ok: true, body: await request.json() };
  } catch {
    return { ok: false, response: jsonError("Invalid JSON body", 400) };
  }
}

/** Returns a 503 response when sync DB is missing; otherwise null. */
export function requireSyncDbConfigured(): NextResponse | null {
  if (isSyncDbConfigured()) return null;
  return jsonError("Database sync is not configured", 503);
}

export async function resolveSyncCollection(
  params: Promise<{ collection: string }>,
): Promise<{ ok: true; collection: SyncCollection } | { ok: false; response: NextResponse }> {
  const { collection: raw } = await params;
  if (!isSyncCollection(raw)) {
    return { ok: false, response: jsonError("Unknown collection", 404) };
  }
  return { ok: true, collection: raw };
}
