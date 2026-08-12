import { NextResponse } from "next/server";
import { withSiteAccess } from "@/lib/auth/server";
import { isSyncCollection, type SyncCollection } from "@/lib/sync/collections";
import {
  cascadeDeleteEntity,
  getEntity,
  isSyncDbConfigured,
  listEntities,
  upsertEntity,
} from "@/lib/sync/db";

export const runtime = "nodejs";

type RouteContext = { params: Promise<{ collection: string }> };

export const GET = withSiteAccess(async (request: Request, context: RouteContext) => {
  if (!isSyncDbConfigured()) {
    return NextResponse.json({ error: "Database sync is not configured" }, { status: 503 });
  }

  const { collection: raw } = await context.params;
  if (!isSyncCollection(raw)) {
    return NextResponse.json({ error: "Unknown collection" }, { status: 404 });
  }
  const collection: SyncCollection = raw;

  try {
    const url = new URL(request.url);
    const id = url.searchParams.get("id");
    if (id) {
      const item = await getEntity(collection, id);
      if (!item) return NextResponse.json({ error: "Not found" }, { status: 404 });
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
    const message = error instanceof Error ? error.message : "List failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
});

export const PUT = withSiteAccess(async (request: Request, context: RouteContext) => {
  if (!isSyncDbConfigured()) {
    return NextResponse.json({ error: "Database sync is not configured" }, { status: 503 });
  }

  const { collection: raw } = await context.params;
  if (!isSyncCollection(raw)) {
    return NextResponse.json({ error: "Unknown collection" }, { status: 404 });
  }
  const collection: SyncCollection = raw;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const item =
    body && typeof body === "object" && "item" in body
      ? (body as { item: unknown }).item
      : body;

  if (!item || typeof item !== "object" || typeof (item as { id: unknown }).id !== "string") {
    return NextResponse.json({ error: "Body must be an entity with string id" }, { status: 400 });
  }

  try {
    const { updatedAt } = await upsertEntity(collection, item as { id: string });
    return NextResponse.json({ item, updatedAt });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Upsert failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
});

export const DELETE = withSiteAccess(async (request: Request, context: RouteContext) => {
  if (!isSyncDbConfigured()) {
    return NextResponse.json({ error: "Database sync is not configured" }, { status: 503 });
  }

  const { collection: raw } = await context.params;
  if (!isSyncCollection(raw)) {
    return NextResponse.json({ error: "Unknown collection" }, { status: 404 });
  }
  const collection: SyncCollection = raw;

  const id = new URL(request.url).searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "Missing id" }, { status: 400 });
  }

  try {
    await cascadeDeleteEntity(collection, id);
    return NextResponse.json({ ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Delete failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
});
