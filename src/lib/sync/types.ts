import type { SyncCollection } from "@/lib/sync/collections";

export type SyncMutation =
  | {
      op: "upsert";
      collection: SyncCollection;
      id: string;
      item: Record<string, unknown>;
    }
  | {
      op: "delete";
      collection: SyncCollection;
      id: string;
    };

export type SyncChange =
  | {
      collection: SyncCollection;
      id: string;
      seq: number;
      deleted: false;
      item: Record<string, unknown> & { id: string };
    }
  | {
      collection: SyncCollection;
      id: string;
      seq: number;
      deleted: true;
    };

export interface SyncPullResponse {
  full: boolean;
  cursor: number;
  changes: SyncChange[];
}

export interface SyncPushResponse {
  applied: number;
  cursor: number;
}
