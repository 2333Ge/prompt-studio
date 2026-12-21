"use client";

import type { Table } from "dexie";
import { create } from "zustand";
import { getDb, type SyncOutboxEntry } from "@/lib/db";
import { useSettingsStore } from "@/lib/stores";
import { pullSyncChanges, pushSyncChanges } from "@/lib/sync/client";
import { SYNC_COLLECTIONS, type SyncCollection } from "@/lib/sync/collections";
import type { SyncMutation } from "@/lib/sync/types";

export type SyncStatus =
  | "idle"
  | "syncing"
  | "synced"
  | "offline"
  | "auth_required"
  | "error";

interface SyncStoreState {
  status: SyncStatus;
  pendingCount: number;
  lastSyncedAt: string | null;
  lastError: string | null;
  setSyncState: (patch: Partial<Omit<SyncStoreState, "setSyncState">>) => void;
}

export const useSyncStore = create<SyncStoreState>((set) => ({
  status: "idle",
  pendingCount: 0,
  lastSyncedAt: null,
  lastError: null,
  setSyncState: (patch) => set((state) => ({ ...state, ...patch })),
}));

const META_CURSOR_KEY = "cursor";
const META_LAST_SYNCED_KEY = "lastSyncedAt";
const PUSH_DEBOUNCE_MS = 400;
const VISIBLE_SYNC_THROTTLE_MS = 10_000;
const FOCUS_SYNC_THROTTLE_MS = 15_000;

const localDataListeners = new Set<() => void>();

export function subscribeLocalDataChanged(listener: () => void): () => void {
  localDataListeners.add(listener);
  return () => {
    localDataListeners.delete(listener);
  };
}

export function notifyLocalDataChanged() {
  for (const listener of localDataListeners) {
    try {
      listener();
    } catch (error) {
      console.error("localDataChanged listener error:", error);
    }
  }
}

export function isCloudSyncEnabled(): boolean {
  if (typeof window === "undefined") return false;
  return useSettingsStore.getState().cloudDataEnabled;
}

export function makeOutboxKey(collection: SyncCollection, entityId: string): string {
  return `${collection}:${entityId}`;
}

export function buildOutboxUpsertEntry(
  collection: SyncCollection,
  item: { id: string },
  timestamp = Date.now(),
): SyncOutboxEntry {
  return {
    key: makeOutboxKey(collection, item.id),
    collection,
    entityId: item.id,
    op: "upsert",
    payload: item as unknown as Record<string, unknown>,
    updatedAt: timestamp,
  };
}

export function buildOutboxDeleteEntry(
  collection: SyncCollection,
  entityId: string,
  timestamp = Date.now(),
): SyncOutboxEntry {
  return {
    key: makeOutboxKey(collection, entityId),
    collection,
    entityId,
    op: "delete",
    updatedAt: timestamp,
  };
}

export type OutboxInput =
  | { op: "upsert"; collection: SyncCollection; item: { id: string } }
  | { op: "delete"; collection: SyncCollection; id: string };

let pushTimer: ReturnType<typeof setTimeout> | null = null;
let syncInFlight: Promise<void> | null = null;
let resyncRequested = false;
let lastSyncAttemptAt = 0;

function updatePendingCount(count: number) {
  useSyncStore.getState().setSyncState({ pendingCount: Math.max(0, count) });
}

export async function refreshPendingCount(): Promise<number> {
  if (typeof window === "undefined") return 0;
  const count = await getDb().syncOutbox.count();
  updatePendingCount(count);
  return count;
}

export function schedulePush() {
  if (!isCloudSyncEnabled()) return;
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    pushTimer = null;
    void syncNow();
  }, PUSH_DEBOUNCE_MS);
  void refreshPendingCount();
}

export async function recordOutboxUpsert(
  collection: SyncCollection,
  item: { id: string },
): Promise<void> {
  if (!isCloudSyncEnabled()) return;
  await getDb().syncOutbox.put(buildOutboxUpsertEntry(collection, item));
  schedulePush();
}

export async function recordOutboxDelete(
  collection: SyncCollection,
  id: string,
): Promise<void> {
  if (!isCloudSyncEnabled()) return;
  await getDb().syncOutbox.put(buildOutboxDeleteEntry(collection, id));
  schedulePush();
}

export async function recordOutboxBatch(entries: OutboxInput[]): Promise<void> {
  if (!isCloudSyncEnabled() || entries.length === 0) return;
  const now = Date.now();
  const rows = entries.map((entry, idx) =>
    entry.op === "delete"
      ? buildOutboxDeleteEntry(entry.collection, entry.id, now + idx * 0.001)
      : buildOutboxUpsertEntry(entry.collection, entry.item, now + idx * 0.001),
  );
  await getDb().syncOutbox.bulkPut(rows);
  schedulePush();
}

function getCollectionTable(collection: SyncCollection): Table<{ id: string }, string> {
  const db = getDb();
  return db[collection] as unknown as Table<{ id: string }, string>;
}

function toMutations(entries: SyncOutboxEntry[]): SyncMutation[] {
  return entries.map((entry) =>
    entry.op === "delete"
      ? { op: "delete", collection: entry.collection, id: entry.entityId }
      : {
          op: "upsert",
          collection: entry.collection,
          id: entry.entityId,
          item: { ...(entry.payload ?? {}), id: entry.entityId },
        },
  );
}

async function pushPending(options?: { keepalive?: boolean }): Promise<void> {
  const db = getDb();
  const entries = await db.syncOutbox.orderBy("updatedAt").toArray();
  updatePendingCount(entries.length);
  if (entries.length === 0) return;

  const snapshot = entries.map((entry) => ({ key: entry.key, updatedAt: entry.updatedAt }));
  await pushSyncChanges(toMutations(entries), options);

  await db.transaction("rw", db.syncOutbox, async () => {
    for (const item of snapshot) {
      const current = await db.syncOutbox.get(item.key);
      if (current && current.updatedAt <= item.updatedAt) {
        await db.syncOutbox.delete(item.key);
      }
    }
  });

  await refreshPendingCount();
}

async function pullRemote(forceFull: boolean): Promise<number> {
  const db = getDb();
  const cursorRow = forceFull ? undefined : await db.syncMeta.get(META_CURSOR_KEY);
  const since = typeof cursorRow?.value === "number" && cursorRow.value > 0 ? cursorRow.value : 0;

  const res = await pullSyncChanges(since);
  const tables = SYNC_COLLECTIONS.map((c) => getCollectionTable(c));

  let applied = 0;
  const nowIso = new Date().toISOString();

  await db.transaction("rw", [...tables, db.syncMeta, db.syncOutbox], async () => {
    const outboxKeys = await db.syncOutbox.toCollection().primaryKeys();
    const protectedKeys = new Set<string>(outboxKeys);

    const upsertsByCollection = new Map<SyncCollection, Array<{ id: string }>>();
    const deletesByCollection = new Map<SyncCollection, string[]>();

    for (const change of res.changes) {
      const key = makeOutboxKey(change.collection, change.id);
      if (protectedKeys.has(key)) continue;

      if (change.deleted) {
        const list = deletesByCollection.get(change.collection) ?? [];
        list.push(change.id);
        deletesByCollection.set(change.collection, list);
      } else {
        const list = upsertsByCollection.get(change.collection) ?? [];
        list.push(change.item);
        upsertsByCollection.set(change.collection, list);
      }
    }

    if (res.full) {
      for (const collection of SYNC_COLLECTIONS) {
        const table = getCollectionTable(collection);
        const existingKeys = await table.toCollection().primaryKeys();
        const incomingIds = new Set((upsertsByCollection.get(collection) ?? []).map((item) => item.id));
        const toRemove = existingKeys.filter(
          (id) => !protectedKeys.has(makeOutboxKey(collection, id)) && !incomingIds.has(id),
        );
        if (toRemove.length > 0) {
          await table.bulkDelete(toRemove);
          applied += toRemove.length;
        }
      }
    } else {
      for (const [collection, ids] of deletesByCollection) {
        if (ids.length === 0) continue;
        await getCollectionTable(collection).bulkDelete(ids);
        applied += ids.length;
      }
    }

    for (const [collection, items] of upsertsByCollection) {
      if (items.length === 0) continue;
      await getCollectionTable(collection).bulkPut(items);
      applied += items.length;
    }

    await db.syncMeta.bulkPut([
      { key: META_CURSOR_KEY, value: res.cursor },
      { key: META_LAST_SYNCED_KEY, value: nowIso },
    ]);
  });

  useSyncStore.getState().setSyncState({ lastSyncedAt: nowIso });
  return applied;
}

export async function runSyncCycle(options?: { forceFull?: boolean }): Promise<void> {
  if (!isCloudSyncEnabled()) return;
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    useSyncStore.getState().setSyncState({ status: "offline", lastError: null });
    return;
  }

  lastSyncAttemptAt = Date.now();
  useSyncStore.getState().setSyncState({ status: "syncing", lastError: null });

  try {
    await pushPending();
    const applied = await pullRemote(Boolean(options?.forceFull));
    useSyncStore.getState().setSyncState({
      status: "synced",
      lastError: null,
    });
    if (applied > 0) {
      notifyLocalDataChanged();
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "同步失败";
    if (message === "SITE_ACCESS_REQUIRED") {
      useSyncStore.getState().setSyncState({
        status: "auth_required",
        lastError: "接口未解锁",
      });
      throw error;
    }
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      useSyncStore.getState().setSyncState({ status: "offline", lastError: null });
      return;
    }
    useSyncStore.getState().setSyncState({ status: "error", lastError: message });
    throw error;
  }
}

export function syncNow(options?: { forceFull?: boolean }): Promise<void> {
  if (pushTimer) {
    clearTimeout(pushTimer);
    pushTimer = null;
  }
  if (syncInFlight) {
    resyncRequested = true;
    return syncInFlight;
  }

  syncInFlight = (async () => {
    try {
      await runSyncCycle(options);
    } finally {
      syncInFlight = null;
      if (resyncRequested) {
        resyncRequested = false;
        void syncNow();
      }
    }
  })();

  return syncInFlight;
}

export async function hasLocalSyncCursor(): Promise<boolean> {
  const row = await getDb().syncMeta.get(META_CURSOR_KEY);
  return typeof row?.value === "number" && row.value > 0;
}

export async function setLocalSyncCursor(cursor: number): Promise<void> {
  const nowIso = new Date().toISOString();
  await getDb().syncMeta.bulkPut([
    { key: META_CURSOR_KEY, value: cursor },
    { key: META_LAST_SYNCED_KEY, value: nowIso },
  ]);
  useSyncStore.getState().setSyncState({ lastSyncedAt: nowIso, status: "synced", lastError: null });
}

export async function loadSyncMetaIntoStore(): Promise<void> {
  const db = getDb();
  const [lastRow, count] = await Promise.all([
    db.syncMeta.get(META_LAST_SYNCED_KEY),
    db.syncOutbox.count(),
  ]);
  useSyncStore.getState().setSyncState({
    lastSyncedAt: typeof lastRow?.value === "string" ? lastRow.value : null,
    pendingCount: count,
  });
}

export async function clearSyncState(): Promise<void> {
  if (pushTimer) {
    clearTimeout(pushTimer);
    pushTimer = null;
  }
  const db = getDb();
  await db.transaction("rw", [db.syncOutbox, db.syncMeta], async () => {
    await db.syncOutbox.clear();
    await db.syncMeta.clear();
  });
  useSyncStore.getState().setSyncState({
    status: "idle",
    pendingCount: 0,
    lastSyncedAt: null,
    lastError: null,
  });
}

async function flushKeepaliveOnExit() {
  if (!isCloudSyncEnabled()) return;
  try {
    const entries = await getDb().syncOutbox.orderBy("updatedAt").toArray();
    if (entries.length === 0) return;
    void fetch("/api/sync/push", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mutations: toMutations(entries) }),
      keepalive: true,
    });
  } catch {
    // Ignore errors during page unload
  }
}

export function startAutoSyncListeners(): () => void {
  if (typeof window === "undefined") return () => {};

  const handleOnline = () => {
    if (!isCloudSyncEnabled()) return;
    void syncNow().catch(() => {});
  };

  const handleVisibility = () => {
    if (!isCloudSyncEnabled()) return;
    if (document.visibilityState === "hidden") {
      if (useSyncStore.getState().pendingCount > 0) {
        void syncNow().catch(() => {});
      }
      return;
    }
    if (Date.now() - lastSyncAttemptAt >= VISIBLE_SYNC_THROTTLE_MS) {
      void syncNow().catch(() => {});
    }
  };

  const handleFocus = () => {
    if (!isCloudSyncEnabled()) return;
    if (Date.now() - lastSyncAttemptAt >= FOCUS_SYNC_THROTTLE_MS) {
      void syncNow().catch(() => {});
    }
  };

  const handlePageHide = () => {
    void flushKeepaliveOnExit();
  };

  window.addEventListener("online", handleOnline);
  document.addEventListener("visibilitychange", handleVisibility);
  window.addEventListener("focus", handleFocus);
  window.addEventListener("pagehide", handlePageHide);

  return () => {
    window.removeEventListener("online", handleOnline);
    document.removeEventListener("visibilitychange", handleVisibility);
    window.removeEventListener("focus", handleFocus);
    window.removeEventListener("pagehide", handlePageHide);
  };
}
