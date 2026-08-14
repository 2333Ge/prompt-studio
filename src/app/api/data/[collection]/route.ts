import { NextResponse } from "next/server";
import { withSiteAccess } from "@/lib/auth/server";
import {
  jsonError,
  jsonServerError,
  parseJsonBody,
  requireSyncDbConfigured,
  resolveSyncCollection,
} from "@/lib/api/http";
import type { SyncCollection } from "@/lib/sync/collections";
import {
  cascadeDeleteEntity,
  getEntity,
  listEntities,
  upsertEntity,
} from "@/lib/sync/db";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ collection: string }> };

async function resolveConfiguredCollection(
  context: RouteContext,
): Promise<{ ok: true; collection: SyncCollection } | { ok: false; response: NextResponse }> {
  const syncError = requireSyncDbConfigured();
  if (syncError) return { ok: false, response: syncError };
  return resolveSyncCollection(context.params);
}

export const GET = withSiteAccess(async (request: Request, context: RouteContext) => {
  const resolved = await resolveConfiguredCollection(context);
  if (!resolved.ok) return resolved.response;
  const { collection } = resolved;

  try {
    const url = new URL(request.url);
    const id = url.searchParams.get("id");
    if (id) {
      const item = await getEntity(collection, id);
      if (!item) return jsonError("Not found", 404);
      return NextResponse.json({ item });
    }

    let items = await listEntities<Record<string, unknown> & { id: string }>(collection);
    const promptId = url.searchParams.get("promptId");
    if (promptId && (collection === "promptTags" || collection === "versions" || collection === "results")) {
      items = items.filter((item) => item.promptId === promptId);
    }
    if (collection === "variableSchemas" && url.searchParams.get("template") === "1") {
      items = items.filter((item) => Boolean(item.isTemplate));
    }
    if (collection === "prompts" && url.searchParams.get("includePrivate") !== "1") {
      items = items.filter((item) => !item.isPrivate);
    }

    return NextResponse.json({ items });
  } catch (error) {
    return jsonServerError(error, "List failed");
  }
});

export const PUT = withSiteAccess(async (request: Request, context: RouteContext) => {
  const resolved = await resolveConfiguredCollection(context);
  if (!resolved.ok) return resolved.response;
  const { collection } = resolved;

  const parsed = await parseJsonBody(request);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;

  const item =
    body && typeof body === "object" && "item" in body
      ? (body as { item: unknown }).item
      : body;

  if (!item || typeof item !== "object" || typeof (item as { id: unknown }).id !== "string") {
    return jsonError("Body must be an entity with string id", 400);
  }

  try {
    const { updatedAt } = await upsertEntity(collection, item as { id: string });
    const saved = await getEntity(collection, (item as { id: string }).id);
    return NextResponse.json({ item: saved ?? item, updatedAt });
  } catch (error) {
    return jsonServerError(error, "Upsert failed");
  }
});

export const DELETE = withSiteAccess(async (request: Request, context: RouteContext) => {
  const resolved = await resolveConfiguredCollection(context);
  if (!resolved.ok) return resolved.response;
  const { collection } = resolved;

  const id = new URL(request.url).searchParams.get("id");
  if (!id) {
    return jsonError("Missing id", 400);
  }

  try {
    await cascadeDeleteEntity(collection, id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    return jsonServerError(error, "Delete failed");
  }
});
