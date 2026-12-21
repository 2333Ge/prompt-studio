import Dexie, { type Table } from "dexie";
import type { SyncCollection } from "@/lib/sync/collections";
import type {
  Category,
  Prompt,
  PromptResult,
  PromptTag,
  PromptVersion,
  Tag,
  VariableSchema,
} from "@/types";

export interface SyncOutboxEntry {
  /** `${collection}:${entityId}` so rapid edits coalesce cleanly. */
  key: string;
  collection: SyncCollection;
  entityId: string;
  op: "upsert" | "delete";
  payload?: Record<string, unknown>;
  updatedAt: number;
}

export interface SyncMetaEntry {
  key: string;
  value: unknown;
}

export class PromptStudioDB extends Dexie {
  prompts!: Table<Prompt, string>;
  categories!: Table<Category, string>;
  tags!: Table<Tag, string>;
  promptTags!: Table<PromptTag, string>;
  variableSchemas!: Table<VariableSchema, string>;
  versions!: Table<PromptVersion, string>;
  results!: Table<PromptResult, string>;
  syncOutbox!: Table<SyncOutboxEntry, string>;
  syncMeta!: Table<SyncMetaEntry, string>;

  constructor() {
    super("PromptStudioDB");

    this.version(1).stores({
      prompts:
        "id, title, categoryId, isFavorite, isPrivate, rating, updatedAt, lastUsedAt, schemaId, currentVersionId",
      categories: "id, name, updatedAt",
      tags: "id, name",
      promptTags: "id, promptId, tagId, [promptId+tagId]",
      variableSchemas: "id, name, updatedAt",
      versions: "id, promptId, createdAt",
      results: "id, promptId, modelName, createdAt",
    });

    this.version(2).stores({
      prompts:
        "id, title, categoryId, isFavorite, isPrivate, rating, updatedAt, lastUsedAt, schemaId, currentVersionId",
      categories: "id, name, updatedAt",
      tags: "id, name",
      promptTags: "id, promptId, tagId, [promptId+tagId]",
      variableSchemas: "id, name, updatedAt, isTemplate",
      globalVariableFields: "id, key, updatedAt",
      versions: "id, promptId, createdAt",
      results: "id, promptId, modelName, createdAt",
    });

    this.version(3).stores({
      prompts:
        "id, title, categoryId, isFavorite, isPrivate, rating, updatedAt, lastUsedAt, schemaId, currentVersionId",
      categories: "id, name, updatedAt",
      tags: "id, name",
      promptTags: "id, promptId, tagId, [promptId+tagId]",
      variableSchemas: "id, name, updatedAt, isTemplate",
      versions: "id, promptId, createdAt",
      results: "id, promptId, modelName, createdAt",
    });

    this.version(4)
      .stores({
        prompts: "id, title, categoryId, isFavorite, isPrivate, updatedAt, schemaId, currentVersionId",
        categories: "id, name",
        tags: "id, name",
        promptTags: "id, promptId, tagId, [promptId+tagId]",
        variableSchemas: "id, name, updatedAt, isTemplate",
        versions: "id, promptId, createdAt",
        results: "id, promptId, modelName, createdAt",
      })
      .upgrade(async (tx) => {
        const { sanitizeEntityForClient } = await import("@/lib/sync/sanitize");
        const slim = async (
          tableName:
            | "prompts"
            | "categories"
            | "tags"
            | "promptTags"
            | "variableSchemas"
            | "versions"
            | "results",
          collection:
            | "prompts"
            | "categories"
            | "tags"
            | "promptTags"
            | "variableSchemas"
            | "versions"
            | "results",
        ) => {
          const table = tx.table(tableName);
          const rows = await table.toArray();
          for (const row of rows) {
            const next = sanitizeEntityForClient(
              collection,
              row as Record<string, unknown> & { id: string },
            );
            await table.put(next);
          }
        };
        await slim("prompts", "prompts");
        await slim("categories", "categories");
        await slim("tags", "tags");
        await slim("promptTags", "promptTags");
        await slim("variableSchemas", "variableSchemas");
        await slim("versions", "versions");
        await slim("results", "results");
      });

    this.version(5).stores({
      prompts: "id, title, categoryId, isFavorite, isPrivate, updatedAt, schemaId, currentVersionId",
      categories: "id, name",
      tags: "id, name",
      promptTags: "id, promptId, tagId, [promptId+tagId]",
      variableSchemas: "id, name, updatedAt, isTemplate",
      versions: "id, promptId, createdAt",
      results: "id, promptId, modelName, createdAt",
      syncOutbox: "key, collection, entityId, updatedAt",
      syncMeta: "key",
    });
  }
}

let dbInstance: PromptStudioDB | null = null;

export function getDb(): PromptStudioDB {
  if (typeof window === "undefined") {
    throw new Error("IndexedDB is only available in the browser");
  }

  if (!dbInstance) {
    dbInstance = new PromptStudioDB();
  }

  return dbInstance;
}
