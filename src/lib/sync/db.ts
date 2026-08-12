import "server-only";

import { neon, type NeonQueryFunction } from "@neondatabase/serverless";
import type { ExportBundle } from "@/types";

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
        CREATE TABLE IF NOT EXISTS sync_snapshots (
          id TEXT PRIMARY KEY,
          payload JSONB NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `;
    })().catch((error) => {
      schemaReady = null;
      throw error;
    });
  }
  await schemaReady;
}

export async function getSyncSnapshot(): Promise<{
  bundle: ExportBundle;
  updatedAt: string;
} | null> {
  await ensureSyncSchema();
  const sql = getSql();
  const rows = await sql`
    SELECT payload, updated_at
    FROM sync_snapshots
    WHERE id = ${SNAPSHOT_ID}
    LIMIT 1
  `;
  if (rows.length === 0) return null;
  const row = rows[0] as { payload: ExportBundle; updated_at: string | Date };
  return {
    bundle: row.payload,
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

export async function putSyncSnapshot(bundle: ExportBundle): Promise<{ updatedAt: string }> {
  await ensureSyncSchema();
  const sql = getSql();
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

export function isExportBundle(value: unknown): value is ExportBundle {
  if (!value || typeof value !== "object") return false;
  const bundle = value as Record<string, unknown>;
  return (
    typeof bundle.version === "number" &&
    typeof bundle.exportedAt === "string" &&
    Array.isArray(bundle.prompts) &&
    Array.isArray(bundle.categories) &&
    Array.isArray(bundle.tags) &&
    Array.isArray(bundle.promptTags) &&
    Array.isArray(bundle.variableSchemas) &&
    Array.isArray(bundle.versions) &&
    Array.isArray(bundle.results)
  );
}
