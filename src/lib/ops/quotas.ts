import { SYNC_COLLECTIONS, type SyncCollection } from "@/lib/sync/collections";

/** Neon Free: 0.5 GB storage per project. https://neon.com/docs/introduction/plans */
export const NEON_FREE_STORAGE_BYTES = 512 * 1024 * 1024;

/** R2 Standard free tier: 10 GB-month. https://developers.cloudflare.com/r2/pricing/ */
export const R2_FREE_STORAGE_BYTES = 10 * 1024 * 1024 * 1024;

export const OPS_CACHE_TTL_MS = 10 * 60 * 1000;

export const COLLECTION_LABELS: Record<SyncCollection, string> = {
  prompts: "Prompt",
  categories: "分类",
  tags: "标签",
  promptTags: "标签关联",
  variableSchemas: "变量模板",
  versions: "版本",
  results: "结果",
};

export const COLLECTION_ORDER = SYNC_COLLECTIONS;
