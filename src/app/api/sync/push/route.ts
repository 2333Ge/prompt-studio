import { NextResponse } from "next/server";
import { withSiteAccess } from "@/lib/auth/server";
import {
  jsonError,
  jsonServerError,
  parseJsonBody,
  requireSyncDbConfigured,
} from "@/lib/api/http";
import { isSyncCollection } from "@/lib/sync/collections";
import { pushSyncMutations } from "@/lib/sync/db";
import type { SyncMutation } from "@/lib/sync/types";

export const runtime = "nodejs";

function parseMutations(value: unknown): SyncMutation[] | null {
  if (!Array.isArray(value)) return null;
  const result: SyncMutation[] = [];

  for (const entry of value) {
    if (!entry || typeof entry !== "object") return null;
    const row = entry as Record<string, unknown>;
    if (typeof row.collection !== "string" || !isSyncCollection(row.collection)) return null;
    if (typeof row.id !== "string" || !row.id) return null;

    if (row.op === "delete") {
      result.push({ op: "delete", collection: row.collection, id: row.id });
      continue;
    }

    if (row.op === "upsert") {
      if (!row.item || typeof row.item !== "object" || Array.isArray(row.item)) return null;
      result.push({
        op: "upsert",
        collection: row.collection,
        id: row.id,
        item: row.item as Record<string, unknown>,
      });
      continue;
    }

    return null;
  }

  return result;
}

export const POST = withSiteAccess(async (request: Request) => {
  const syncError = requireSyncDbConfigured();
  if (syncError) return syncError;

  const parsed = await parseJsonBody(request);
  if (!parsed.ok) return parsed.response;

  const mutations = parseMutations(
    parsed.body && typeof parsed.body === "object"
      ? (parsed.body as { mutations?: unknown }).mutations
      : null,
  );
  if (!mutations) {
    return jsonError("Invalid mutations payload", 400);
  }

  try {
    const result = await pushSyncMutations(mutations);
    return NextResponse.json(result, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return jsonServerError(error, "Sync push failed");
  }
});
