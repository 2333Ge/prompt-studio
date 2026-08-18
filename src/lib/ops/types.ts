import type { SyncCollection } from "@/lib/sync/collections";

export interface CollectionUsage {
  name: SyncCollection;
  count: number;
  jsonBytes: number;
}

export type DatabaseUsage =
  | { configured: false }
  | { configured: true; error: string }
  | {
      configured: true;
      allDbBytes: number;
      currentDbBytes: number;
      tableBytes: number;
      updatedAt: string | null;
      collections: CollectionUsage[];
    };

export type MediaUsage =
  | { configured: false }
  | { configured: true; error: string }
  | {
      configured: true;
      objectCount: number;
      totalBytes: number;
      last7Days: { objectCount: number; bytes: number };
    };

export interface OpsStatus {
  fetchedAt: string;
  cacheTtlMs: number;
  database: DatabaseUsage;
  media: MediaUsage;
}
