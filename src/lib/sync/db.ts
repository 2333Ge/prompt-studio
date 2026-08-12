import "server-only";

import { neon, type NeonQueryFunction } from "@neondatabase/serverless";
import { emptyExportBundle, isExportBundle } from "@/lib/sync/bundle";
import { SYNC_COLLECTIONS, type SyncCollection } from "@/lib/sync/collections";
import type { ExportBundle } from "@/types";

export type { SyncCollection };
export { isSyncCollection } from "@/lib/sync/collections";

const SNAPSHOT_ID = "default";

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
      await sql`
        CREATE TABLE IF NOT EXISTS sync_snapshots (
          id TEXT PRIMARY KEY,
          payload JSONB NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
      await migrateSnapshotIntoEntities(sql);
    })().catch((error) => {
      schemaReady = null;
      throw error;
    });
  }
  await schemaReady;
}

async function migrateSnapshotIntoEntities(sql: NeonQueryFunction<false, false>) {
  const countRows = await sql`SELECT COUNT(*)::int AS count FROM sync_entities`;
  const count = Number((countRows[0] as { count: number }).count ?? 0);
  if (count > 0) return;

  const rows = await sql`
    SELECT payload FROM sync_snapshots WHERE id = ${SNAPSHOT_ID} LIMIT 1
  `;
  if (rows.length === 0) return;
  const payload = (rows[0] as { payload: unknown }).payload;
  if (!isExportBundle(payload)) return;
  await replaceAllEntities(sql, payload);
}

async function replaceAllEntities(
  sql: NeonQueryFunction<false, false>,
  bundle: ExportBundle,
) {
  await sql`DELETE FROM sync_entities`;
  for (const collection of SYNC_COLLECTIONS) {
    const items = bundle[collection] as Array<{ id: string }>;
    for (const item of items) {
      const data = JSON.stringify(item);
      await sql`
        INSERT INTO sync_entities (collection, id, data, updated_at)
        VALUES (${collection}, ${item.id}, ${data}::jsonb, NOW())
      `;
    }
  }
}

export async function listEntities<T extends { id: string }>(
  collection: SyncCollection,
): Promise<T[]> {
  await ensureSyncSchema();
  const sql = getSql();
  const rows = await sql`
    SELECT data FROM sync_entities
    WHERE collection = ${collection}
    ORDER BY updated_at DESC
  `;
  return rows.map((row) => (row as { data: T }).data);
}

export async function getEntity<T extends { id: string }>(
  collection: SyncCollection,
  id: string,
): Promise<T | null> {
  await ensureSyncSchema();
  const sql = getSql();
  const rows = await sql`
    SELECT data FROM sync_entities
    WHERE collection = ${collection} AND id = ${id}
    LIMIT 1
  `;
  if (rows.length === 0) return null;
  return (rows[0] as { data: T }).data;
}

export async function upsertEntity<T extends { id: string }>(
  collection: SyncCollection,
  entity: T,
): Promise<{ updatedAt: string }> {
  await ensureSyncSchema();
  const sql = getSql();
  const data = JSON.stringify(entity);
  const rows = await sql`
    INSERT INTO sync_entities (collection, id, data, updated_at)
    VALUES (${collection}, ${entity.id}, ${data}::jsonb, NOW())
    ON CONFLICT (collection, id) DO UPDATE
      SET data = EXCLUDED.data,
          updated_at = NOW()
    RETURNING updated_at
  `;
  const updatedAt = (rows[0] as { updated_at: string | Date }).updated_at;
  return { updatedAt: new Date(updatedAt).toISOString() };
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
  const payload = JSON.stringify(bundle);
  const rows = await sql`
    INSERT INTO sync_snapshots (id, payload, updated_at)
    VALUES (${SNAPSHOT_ID}, ${payload}::jsonb, NOW())
    ON CONFLICT (id) DO UPDATE
      SET payload = EXCLUDED.payload,
          updated_at = NOW()
    RETURNING updated_at
  `;
  const updatedAt = (rows[0] as { updated_at: string | Date }).updated_at;
  return { updatedAt: new Date(updatedAt).toISOString() };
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
    updatedAt: raw ? new Date(raw).toISOString() : null,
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
    const ts = new Date(item.updated_at).toISOString();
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

export { isExportBundle };
