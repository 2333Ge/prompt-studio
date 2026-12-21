import "server-only";

import { neon, type NeonQueryFunction, type NeonQueryPromise } from "@neondatabase/serverless";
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
import type {
  SyncChange,
  SyncMutation,
  SyncPullResponse,
  SyncPushResponse,
} from "@/lib/sync/types";
import type { ExportBundle } from "@/types";

export type { SyncCollection };
export { isSyncCollection } from "@/lib/sync/collections";

const PUSH_BATCH_SIZE = 80;

function toIso(value: string | Date): string {
  return new Date(value).toISOString();
}

function toSeq(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "bigint") return Number(value);
  if (typeof value === "string") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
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
      // Fast metadata check: avoid DDL / table locks on every serverless cold start.
      const columns = await sql`
        SELECT column_name
        FROM information_schema.columns
        WHERE table_schema = 'public'
          AND table_name = 'sync_entities'
          AND column_name IN ('sync_seq', 'deleted_at')
      `;
      if (columns.length >= 2) {
        return;
      }

      await sql`CREATE SEQUENCE IF NOT EXISTS sync_entities_seq`;
      await sql`
        CREATE TABLE IF NOT EXISTS sync_entities (
          collection TEXT NOT NULL,
          id TEXT NOT NULL,
          data JSONB NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          deleted_at TIMESTAMPTZ NULL,
          sync_seq BIGINT NOT NULL DEFAULT nextval('sync_entities_seq'),
          PRIMARY KEY (collection, id)
        )
      `;
      await sql`ALTER TABLE sync_entities ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ NULL`;
      await sql`ALTER TABLE sync_entities ADD COLUMN IF NOT EXISTS sync_seq BIGINT`;
      await sql`ALTER TABLE sync_entities ALTER COLUMN sync_seq SET DEFAULT nextval('sync_entities_seq')`;
      await sql`UPDATE sync_entities SET sync_seq = nextval('sync_entities_seq') WHERE sync_seq IS NULL`;
      await sql`ALTER TABLE sync_entities ALTER COLUMN sync_seq SET NOT NULL`;
      await sql`
        CREATE INDEX IF NOT EXISTS sync_entities_collection_updated_idx
        ON sync_entities (collection, updated_at DESC)
      `;
      await sql`
        CREATE INDEX IF NOT EXISTS sync_entities_sync_seq_idx
        ON sync_entities (sync_seq ASC)
      `;
    })().catch((error) => {
      schemaReady = null;
      throw error;
    });
  }
  await schemaReady;
}

function hydrateRow<T extends { id: string }>(
  collection: SyncCollection,
  id: string,
  data: Record<string, unknown>,
  updatedAt: string | Date,
): T {
  return sanitizeEntityForClient(collection, { ...data, id }, toIso(updatedAt)) as T;
}

function buildUpsertQuery(
  sql: NeonQueryFunction<false, false>,
  collection: SyncCollection,
  entity: Record<string, unknown> & { id: string },
): NeonQueryPromise<false, false> {
  const stored = sanitizeEntityForStorage(collection, entity);
  const data = JSON.stringify(stored);
  const preferred = collectionUsesRowTimestamp(collection)
    ? extractRowTimestamp(collection, entity)
    : null;

  if (collectionUsesRowUpdatedAt(collection) && preferred) {
    return sql`
      INSERT INTO sync_entities (collection, id, data, updated_at, deleted_at, sync_seq)
      VALUES (${collection}, ${entity.id}, ${data}::jsonb, ${preferred}::timestamptz, NULL, nextval('sync_entities_seq'))
      ON CONFLICT (collection, id) DO UPDATE
        SET data = EXCLUDED.data,
            updated_at = ${preferred}::timestamptz,
            deleted_at = NULL,
            sync_seq = nextval('sync_entities_seq')
      RETURNING updated_at, sync_seq::text
    `;
  }

  if (collectionUsesRowCreatedAt(collection)) {
    const insertAt = preferred ?? new Date().toISOString();
    return sql`
      INSERT INTO sync_entities (collection, id, data, updated_at, deleted_at, sync_seq)
      VALUES (${collection}, ${entity.id}, ${data}::jsonb, ${insertAt}::timestamptz, NULL, nextval('sync_entities_seq'))
      ON CONFLICT (collection, id) DO UPDATE
        SET data = EXCLUDED.data,
            deleted_at = NULL,
            sync_seq = nextval('sync_entities_seq')
      RETURNING updated_at, sync_seq::text
    `;
  }

  if (preferred) {
    return sql`
      INSERT INTO sync_entities (collection, id, data, updated_at, deleted_at, sync_seq)
      VALUES (${collection}, ${entity.id}, ${data}::jsonb, ${preferred}::timestamptz, NULL, nextval('sync_entities_seq'))
      ON CONFLICT (collection, id) DO UPDATE
        SET data = EXCLUDED.data,
            updated_at = ${preferred}::timestamptz,
            deleted_at = NULL,
            sync_seq = nextval('sync_entities_seq')
      RETURNING updated_at, sync_seq::text
    `;
  }

  return sql`
    INSERT INTO sync_entities (collection, id, data, updated_at, deleted_at, sync_seq)
    VALUES (${collection}, ${entity.id}, ${data}::jsonb, NOW(), NULL, nextval('sync_entities_seq'))
    ON CONFLICT (collection, id) DO UPDATE
      SET data = EXCLUDED.data,
          updated_at = NOW(),
          deleted_at = NULL,
          sync_seq = nextval('sync_entities_seq')
    RETURNING updated_at, sync_seq::text
  `;
}

function buildDeleteQuery(
  sql: NeonQueryFunction<false, false>,
  collection: SyncCollection,
  id: string,
): NeonQueryPromise<false, false> {
  return sql`
    INSERT INTO sync_entities (collection, id, data, updated_at, deleted_at, sync_seq)
    VALUES (${collection}, ${id}, '{}'::jsonb, NOW(), NOW(), nextval('sync_entities_seq'))
    ON CONFLICT (collection, id) DO UPDATE
      SET deleted_at = NOW(),
          sync_seq = nextval('sync_entities_seq')
  `;
}

async function getCurrentCursor(sql: NeonQueryFunction<false, false>): Promise<number> {
  const rows = await sql`SELECT COALESCE(MAX(sync_seq), 0)::text AS cursor FROM sync_entities`;
  return toSeq((rows[0] as { cursor?: unknown } | undefined)?.cursor);
}

export async function pullSyncChanges(sinceSeq: number): Promise<SyncPullResponse> {
  await ensureSyncSchema();
  const sql = getSql();
  const normalizedSince = Number.isFinite(sinceSeq) && sinceSeq > 0 ? Math.floor(sinceSeq) : 0;

  if (normalizedSince <= 0) {
    const [rows, cursor] = await Promise.all([
      sql`
        SELECT collection, id, data, updated_at, sync_seq::text AS sync_seq
        FROM sync_entities
        WHERE deleted_at IS NULL
        ORDER BY sync_seq ASC
      `,
      getCurrentCursor(sql),
    ]);

    const changes: SyncChange[] = [];
    for (const row of rows) {
      const item = row as {
        collection: SyncCollection;
        id: string;
        data: Record<string, unknown>;
        updated_at: string | Date;
        sync_seq: unknown;
      };
      if (!SYNC_COLLECTIONS.includes(item.collection)) continue;
      changes.push({
        collection: item.collection,
        id: item.id,
        seq: toSeq(item.sync_seq),
        deleted: false,
        item: hydrateRow<Record<string, unknown> & { id: string }>(
          item.collection,
          item.id,
          item.data,
          item.updated_at,
        ),
      });
    }

    return { full: true, cursor, changes };
  }

  const rows = await sql`
    SELECT collection, id, data, updated_at, deleted_at, sync_seq::text AS sync_seq
    FROM sync_entities
    WHERE sync_seq > ${normalizedSince}
    ORDER BY sync_seq ASC
  `;

  let cursor = normalizedSince;
  const changes: SyncChange[] = [];
  for (const row of rows) {
    const item = row as {
      collection: SyncCollection;
      id: string;
      data: Record<string, unknown>;
      updated_at: string | Date;
      deleted_at: string | Date | null;
      sync_seq: unknown;
    };
    const seq = toSeq(item.sync_seq);
    if (seq > cursor) cursor = seq;
    if (!SYNC_COLLECTIONS.includes(item.collection)) continue;

    if (item.deleted_at != null) {
      changes.push({
        collection: item.collection,
        id: item.id,
        seq,
        deleted: true,
      });
    } else {
      changes.push({
        collection: item.collection,
        id: item.id,
        seq,
        deleted: false,
        item: hydrateRow<Record<string, unknown> & { id: string }>(
          item.collection,
          item.id,
          item.data,
          item.updated_at,
        ),
      });
    }
  }

  return { full: false, cursor, changes };
}

export async function pushSyncMutations(mutations: SyncMutation[]): Promise<SyncPushResponse> {
  await ensureSyncSchema();
  const sql = getSql();

  if (mutations.length === 0) {
    const cursor = await getCurrentCursor(sql);
    return { applied: 0, cursor };
  }

  for (let i = 0; i < mutations.length; i += PUSH_BATCH_SIZE) {
    const batch = mutations.slice(i, i + PUSH_BATCH_SIZE);
    await sql.transaction((txn) =>
      batch.map((mutation) => {
        if (mutation.op === "delete") {
          return buildDeleteQuery(txn as unknown as NeonQueryFunction<false, false>, mutation.collection, mutation.id);
        }
        return buildUpsertQuery(
          txn as unknown as NeonQueryFunction<false, false>,
          mutation.collection,
          { ...mutation.item, id: mutation.id },
        );
      }),
    );
  }

  const cursor = await getCurrentCursor(sql);
  return { applied: mutations.length, cursor };
}

async function replaceAllEntities(
  sql: NeonQueryFunction<false, false>,
  bundle: ExportBundle,
) {
  await sql`
    UPDATE sync_entities
    SET deleted_at = NOW(),
        sync_seq = nextval('sync_entities_seq')
    WHERE deleted_at IS NULL
  `;

  const upserts: Array<{
    collection: SyncCollection;
    item: Record<string, unknown> & { id: string };
  }> = [];

  for (const collection of SYNC_COLLECTIONS) {
    const items = bundle[collection] as unknown as Array<Record<string, unknown> & { id: string }>;
    for (const item of items) {
      upserts.push({ collection, item });
    }
  }

  for (let i = 0; i < upserts.length; i += PUSH_BATCH_SIZE) {
    const batch = upserts.slice(i, i + PUSH_BATCH_SIZE);
    await sql.transaction((txn) =>
      batch.map((entry) =>
        buildUpsertQuery(
          txn as unknown as NeonQueryFunction<false, false>,
          entry.collection,
          entry.item,
        ),
      ),
    );
  }
}

export async function listEntities<T extends { id: string }>(
  collection: SyncCollection,
  filters?: {
    promptId?: string | null;
    templateOnly?: boolean;
    excludePrivate?: boolean;
  },
): Promise<T[]> {
  await ensureSyncSchema();
  const sql = getSql();

  let rows: Record<string, unknown>[];
  if (
    filters?.promptId &&
    (collection === "promptTags" || collection === "versions" || collection === "results")
  ) {
    rows = await sql`
      SELECT id, data, updated_at FROM sync_entities
      WHERE collection = ${collection}
        AND deleted_at IS NULL
        AND data->>'promptId' = ${filters.promptId}
      ORDER BY updated_at DESC
    `;
  } else if (collection === "variableSchemas" && filters?.templateOnly) {
    rows = await sql`
      SELECT id, data, updated_at FROM sync_entities
      WHERE collection = ${collection}
        AND deleted_at IS NULL
        AND COALESCE((data->>'isTemplate')::boolean, false) = true
      ORDER BY updated_at DESC
    `;
  } else if (collection === "prompts" && filters?.excludePrivate) {
    rows = await sql`
      SELECT id, data, updated_at FROM sync_entities
      WHERE collection = ${collection}
        AND deleted_at IS NULL
        AND COALESCE((data->>'isPrivate')::boolean, false) = false
      ORDER BY updated_at DESC
    `;
  } else {
    rows = await sql`
      SELECT id, data, updated_at FROM sync_entities
      WHERE collection = ${collection}
        AND deleted_at IS NULL
      ORDER BY updated_at DESC
    `;
  }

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
    WHERE collection = ${collection}
      AND id = ${id}
      AND deleted_at IS NULL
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
  const rows = (await buildUpsertQuery(sql, collection, raw)) as Array<{
    updated_at: string | Date;
  }>;
  const updatedAt = rows[0].updated_at;
  return { updatedAt: toIso(updatedAt) };
}

export async function deleteEntity(collection: SyncCollection, id: string): Promise<void> {
  await ensureSyncSchema();
  const sql = getSql();
  await buildDeleteQuery(sql, collection, id);
}

export async function cascadeDeleteEntity(collection: SyncCollection, id: string): Promise<void> {
  await ensureSyncSchema();
  const sql = getSql();

  if (collection === "tags") {
    await sql`
      UPDATE sync_entities
      SET deleted_at = NOW(), sync_seq = nextval('sync_entities_seq')
      WHERE collection = 'promptTags'
        AND deleted_at IS NULL
        AND data->>'tagId' = ${id}
    `;
  }
  if (collection === "prompts") {
    await sql`
      UPDATE sync_entities
      SET deleted_at = NOW(), sync_seq = nextval('sync_entities_seq')
      WHERE collection IN ('promptTags', 'versions', 'results')
        AND deleted_at IS NULL
        AND data->>'promptId' = ${id}
    `;
  }
  if (collection === "categories") {
    await sql`
      UPDATE sync_entities
      SET data = jsonb_set(data, '{categoryId}', 'null'::jsonb, true),
          sync_seq = nextval('sync_entities_seq')
      WHERE collection = 'prompts'
        AND deleted_at IS NULL
        AND data->>'categoryId' = ${id}
    `;
  }
  await buildDeleteQuery(sql, collection, id);
}

export async function importExportBundle(bundle: ExportBundle): Promise<{
  updatedAt: string;
  cursor: number;
}> {
  await ensureSyncSchema();
  const sql = getSql();
  await replaceAllEntities(sql, bundle);
  const rows = await sql`
    SELECT MAX(updated_at) AS updated_at, COALESCE(MAX(sync_seq), 0)::text AS cursor
    FROM sync_entities
  `;
  const row = (rows[0] ?? {}) as { updated_at: string | Date | null; cursor?: unknown };
  return {
    updatedAt: row.updated_at ? toIso(row.updated_at) : new Date().toISOString(),
    cursor: toSeq(row.cursor),
  };
}

export async function exportAllEntities(): Promise<{
  bundle: ExportBundle;
  updatedAt: string | null;
}> {
  await ensureSyncSchema();
  const sql = getSql();
  const bundle = emptyExportBundle();
  const [rows, metaRows] = await Promise.all([
    sql`
      SELECT collection, id, data, updated_at
      FROM sync_entities
      WHERE deleted_at IS NULL
      ORDER BY updated_at DESC
    `,
    sql`
      SELECT MAX(updated_at) AS updated_at
      FROM sync_entities
      WHERE deleted_at IS NULL
    `,
  ]);

  for (const row of rows) {
    const item = row as {
      collection: SyncCollection;
      id: string;
      data: Record<string, unknown>;
      updated_at: string | Date;
    };
    if (!SYNC_COLLECTIONS.includes(item.collection)) continue;
    (bundle[item.collection] as unknown[]).push(
      hydrateRow(item.collection, item.id, item.data, item.updated_at),
    );
  }

  const raw = (metaRows[0] as { updated_at: string | Date | null } | undefined)?.updated_at ?? null;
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
    WHERE deleted_at IS NULL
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
      WHERE deleted_at IS NULL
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
