export const SYNC_COLLECTIONS = [
  "prompts",
  "categories",
  "tags",
  "promptTags",
  "variableSchemas",
  "versions",
  "results",
] as const;

export type SyncCollection = (typeof SYNC_COLLECTIONS)[number];

export function isSyncCollection(value: string): value is SyncCollection {
  return (SYNC_COLLECTIONS as readonly string[]).includes(value);
}
