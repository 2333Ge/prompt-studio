import "server-only";

import { neon, type NeonQueryFunction } from "@neondatabase/serverless";
import { emptyExportBundle, isExportBundle } from "@/lib/sync/bundle";
import { SYNC_COLLECTIONS, type SyncCollection } from "@/lib/sync/collections";
import {
  collectionUsesRowCreatedAt,
  collectionUsesRowTimestamp,
  collectionUsesRowUpdatedAt,
  extractRowTimestamp,
  sanitizeEntityForClient,
  sanitizeEntityForStorage,
} from "@/lib/sync/sanitize";
import type { ExportBundle } from "@/types";

export type { SyncCollection };
export { isSyncCollection } from "@/lib/sync/collections";

function toIso(value: string | Date): string {
  return new Date(value).toISOString();
}

export function isSyncDbConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim());
}

function getSql(): NeonQueryFunction<false, false> {
  const url = process.env.DATABASE_URL?.trim();
  if (!url) {
    throw new Error("DATABASE_URL is not configured");
  }
  return neon(url);
}

let schemaReady: Promise<void> | null = null;

export async function ensureSyncSchema(): Promise<void> {
  if (!schemaReady) {
    schemaReady = (async () => {
      const sql = getSql();
      await sql`
        CREATE TABLE IF NOT EXISTS sync_entities (
          collection TEXT NOT NULL,
          id TEXT NOT NULL,
          data JSONB NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY (collection, id)
        )
      `;
      await sql`
        CREATE INDEX IF NOT EXISTS sync_entities_collection_updated_idx
        ON sync_entities (collection, updated_at DESC)
      `;
      await sql`DROP TABLE IF EXISTS sync_snapshots`;
      await slimExistingEntities(sql);
    })().catch((error) => {
      schemaReady = null;
      throw error;
    });
  }
  await schemaReady;
}

async function slimExistingEntities(sql: NeonQueryFunction<false, false>) {
  const rows = await sql`SELECT collection, id, data, updated_at FROM sync_entities`;
  for (const row of rows) {
    const item = row as {
      collection: SyncCollection;
      id: string;
      data: Record<string, unknown>;
      updated_at: string | Date;
    };
    if (!SYNC_COLLECTIONS.includes(item.collection)) continue;
    const raw = { ...item.data, id: item.id };
    const stored = sanitizeEntityForStorage(item.collection, raw);
    const before = JSON.stringify(item.data);
    const after = JSON.stringify(stored);
    const legacyCreatedAt =
      collectionUsesRowCreatedAt(item.collection) && typeof item.data.createdAt === "string"
        ? item.data.createdAt
        : null;
    if (before === after && !legacyCreatedAt) continue;
    const data = JSON.stringify(stored);
    if (legacyCreatedAt) {
      await sql`
        UPDATE sync_entities
        SET data = ${data}::jsonb, updated_at = ${legacyCreatedAt}::timestamptz
        WHERE collection = ${item.collection} AND id = ${item.id}
      `;
    } else {
      await sql`
        UPDATE sync_entities
        SET data = ${data}::jsonb
        WHERE collection = ${item.collection} AND id = ${item.id}
      `;
    }
  }
}

async function replaceAllEntities(
  sql: NeonQueryFunction<false, false>,
  bundle: ExportBundle,
) {
  await sql`DELETE FROM sync_entities`;
  for (const collection of SYNC_COLLECTIONS) {
    const items = bundle[collection] as unknown as Array<Record<string, unknown> & { id: string }>;
    for (const item of items) {
      const stored = sanitizeEntityForStorage(collection, item);
      const data = JSON.stringify(stored);
      const fromBundle = extractRowTimestamp(collection, item);
      const updatedAt = fromBundle ?? new Date().toISOString();
      await sql`
        INSERT INTO sync_entities (collection, id, data, updated_at)
        VALUES (${collection}, ${item.id}, ${data}::jsonb, ${updatedAt}::timestamptz)
      `;
    }
  }
}

function hydrateRow<T extends { id: string }>(
  collection: SyncCollection,
  id: string,
  data: Record<string, unknown>,
  updatedAt: string | Date,
): T {
  return sanitizeEntityForClient(collection, { ...data, id }, toIso(updatedAt)) as T;
}

export async function listEntities<T extends { id: string }>(
  collection: SyncCollection,
): Promise<T[]> {
  await ensureSyncSchema();
  const sql = getSql();
  const rows = await sql`
    SELECT id, data, updated_at FROM sync_entities
    WHERE collection = ${collection}
    ORDER BY updated_at DESC
  `;
  return rows.map((row) => {
    const item = row as { id: string; data: Record<string, unknown>; updated_at: string | Date };
    return hydrateRow<T>(collection, item.id, item.data, item.updated_at);
  });
}

export async function getEntity<T extends { id: string }>(
  collection: SyncCollection,
  id: string,
): Promise<T | null> {
  await ensureSyncSchema();
  const sql = getSql();
  const rows = await sql`
    SELECT id, data, updated_at FROM sync_entities
    WHERE collection = ${collection} AND id = ${id}
    LIMIT 1
  `;
  if (rows.length === 0) return null;
  const item = rows[0] as { id: string; data: Record<string, unknown>; updated_at: string | Date };
  return hydrateRow<T>(collection, item.id, item.data, item.updated_at);
}

export async function upsertEntity<T extends { id: string }>(
  collection: SyncCollection,
  entity: T,
): Promise<{ updatedAt: string }> {
  await ensureSyncSchema();
  const sql = getSql();
  const raw = entity as unknown as Record<string, unknown> & { id: string };
  const stored = sanitizeEntityForStorage(collection, raw);
  const data = JSON.stringify(stored);
  const preferred = collectionUsesRowTimestamp(collection)
    ? extractRowTimestamp(collection, raw)
    : null;

  let rows: Record<string, unknown>[];
  if (collectionUsesRowUpdatedAt(collection) && preferred) {
    rows = await sql`
      INSERT INTO sync_entities (collection, id, data, updated_at)
      VALUES (${collection}, ${entity.id}, ${data}::jsonb, ${preferred}::timestamptz)
      ON CONFLICT (collection, id) DO UPDATE
        SET data = EXCLUDED.data,
            updated_at = ${preferred}::timestamptz
      RETURNING updated_at
    `;
  } else if (collectionUsesRowCreatedAt(collection)) {
    // Append-only: keep original updated_at on conflict (acts as createdAt).
    const insertAt = preferred ?? new Date().toISOString();
    rows = await sql`
      INSERT INTO sync_entities (collection, id, data, updated_at)
      VALUES (${collection}, ${entity.id}, ${data}::jsonb, ${insertAt}::timestamptz)
      ON CONFLICT (collection, id) DO UPDATE
        SET data = EXCLUDED.data
      RETURNING updated_at
    `;
  } else if (preferred) {
    rows = await sql`
      INSERT INTO sync_entities (collection, id, data, updated_at)
      VALUES (${collection}, ${entity.id}, ${data}::jsonb, ${preferred}::timestamptz)
      ON CONFLICT (collection, id) DO UPDATE
        SET data = EXCLUDED.data,
            updated_at = ${preferred}::timestamptz
      RETURNING updated_at
    `;
  } else {
    rows = await sql`
      INSERT INTO sync_entities (collection, id, data, updated_at)
      VALUES (${collection}, ${entity.id}, ${data}::jsonb, NOW())
      ON CONFLICT (collection, id) DO UPDATE
        SET data = EXCLUDED.data,
            updated_at = NOW()
      RETURNING updated_at
    `;
  }
  const updatedAt = (rows[0] as { updated_at: string | Date }).updated_at;
  return { updatedAt: toIso(updatedAt) };
}

export async function deleteEntity(collection: SyncCollection, id: string): Promise<void> {
  await ensureSyncSchema();
  const sql = getSql();
  await sql`
    DELETE FROM sync_entities
    WHERE collection = ${collection} AND id = ${id}
  `;
}

export async function deleteEntitiesWhere(
  collection: SyncCollection,
  predicate: (data: Record<string, unknown>) => boolean,
): Promise<number> {
  const items = await listEntities<Record<string, unknown> & { id: string }>(collection);
  let removed = 0;
  for (const item of items) {
    if (predicate(item)) {
      await deleteEntity(collection, item.id);
      removed += 1;
    }
  }
  return removed;
}

export async function cascadeDeleteEntity(collection: SyncCollection, id: string): Promise<void> {
  if (collection === "tags") {
    await deleteEntitiesWhere("promptTags", (row) => row.tagId === id);
  }
  if (collection === "prompts") {
    await deleteEntitiesWhere("promptTags", (row) => row.promptId === id);
    await deleteEntitiesWhere("versions", (row) => row.promptId === id);
    await deleteEntitiesWhere("results", (row) => row.promptId === id);
  }
  if (collection === "categories") {
    const prompts = await listEntities<{ id: string; categoryId: string | null }>("prompts");
    for (const prompt of prompts) {
      if (prompt.categoryId === id) {
        await upsertEntity("prompts", { ...prompt, categoryId: null });
      }
    }
  }
  await deleteEntity(collection, id);
}

export async function importExportBundle(bundle: ExportBundle): Promise<{ updatedAt: string }> {
  await ensureSyncSchema();
  const sql = getSql();
  await replaceAllEntities(sql, bundle);
  const rows = await sql`SELECT MAX(updated_at) AS updated_at FROM sync_entities`;
  const raw = (rows[0] as { updated_at: string | Date | null }).updated_at;
  return { updatedAt: raw ? toIso(raw) : new Date().toISOString() };
}

export async function exportAllEntities(): Promise<{
  bundle: ExportBundle;
  updatedAt: string | null;
}> {
  await ensureSyncSchema();
  const sql = getSql();
  const bundle = emptyExportBundle();
  for (const collection of SYNC_COLLECTIONS) {
    (bundle[collection] as unknown[]) = await listEntities(collection);
  }
  const rows = await sql`SELECT MAX(updated_at) AS updated_at FROM sync_entities`;
  const raw = (rows[0] as { updated_at: string | Date | null }).updated_at;
  return {
    bundle,
    updatedAt: raw ? toIso(raw) : null,
  };
}

export async function getSyncStatusCounts(): Promise<{
  configured: true;
  updatedAt: string | null;
  promptCount: number;
  tagCount: number;
  categoryCount: number;
  schemaCount: number;
}> {
  await ensureSyncSchema();
  const sql = getSql();
  const rows = await sql`
    SELECT collection, COUNT(*)::int AS count, MAX(updated_at) AS updated_at
    FROM sync_entities
    GROUP BY collection
  `;
  const counts: Record<string, number> = {};
  let updatedAt: string | null = null;
  for (const row of rows) {
    const item = row as { collection: string; count: number; updated_at: string | Date };
    counts[item.collection] = item.count;
    const ts = toIso(item.updated_at);
    if (!updatedAt || ts > updatedAt) updatedAt = ts;
  }
  return {
    configured: true,
    updatedAt,
    promptCount: counts.prompts ?? 0,
    tagCount: counts.tags ?? 0,
    categoryCount: counts.categories ?? 0,
    schemaCount: counts.variableSchemas ?? 0,
  };
}

export async function getDatabaseUsage(): Promise<{
  allDbBytes: number;
  currentDbBytes: number;
  tableBytes: number;
  updatedAt: string | null;
  collections: Array<{ name: SyncCollection; count: number; jsonBytes: number }>;
}> {
  await ensureSyncSchema();
  const sql = getSql();
  const [sizeRows, groupRows] = await Promise.all([
    sql`
      SELECT
        pg_database_size(current_database()) AS current_db_bytes,
        pg_total_relation_size('sync_entities') AS table_bytes,
        (SELECT COALESCE(SUM(pg_database_size(datname)), 0) FROM pg_database) AS all_db_bytes
    `,
    sql`
      SELECT
        collection,
        COUNT(*)::int AS count,
        COALESCE(SUM(pg_column_size(data)), 0)::bigint AS json_bytes,
        MAX(updated_at) AS updated_at
      FROM sync_entities
      GROUP BY collection
    `,
  ]);

  const size = (sizeRows[0] ?? {}) as {
    all_db_bytes?: unknown;
    current_db_bytes?: unknown;
    table_bytes?: unknown;
  };
  const byName = new Map<string, { count: number; jsonBytes: number; updatedAt: string | null }>();
  let updatedAt: string | null = null;

  for (const row of groupRows) {
    const item = row as {
      collection: string;
      count: number;
      json_bytes: unknown;
      updated_at: string | Date | null;
    };
    const ts = item.updated_at ? toIso(item.updated_at) : null;
    byName.set(item.collection, {
      count: Number(item.count) || 0,
      jsonBytes: toByteCount(item.json_bytes),
      updatedAt: ts,
    });
    if (ts && (!updatedAt || ts > updatedAt)) updatedAt = ts;
  }

  return {
    allDbBytes: toByteCount(size.all_db_bytes),
    currentDbBytes: toByteCount(size.current_db_bytes),
    tableBytes: toByteCount(size.table_bytes),
    updatedAt,
    collections: SYNC_COLLECTIONS.map((name) => {
      const row = byName.get(name);
      return { name, count: row?.count ?? 0, jsonBytes: row?.jsonBytes ?? 0 };
    }),
  };
}

function toByteCount(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return Math.max(0, value);
  if (typeof value === "bigint") return Math.max(0, Number(value));
  if (typeof value === "string") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
  }
  return 0;
}

export { isExportBundle };
