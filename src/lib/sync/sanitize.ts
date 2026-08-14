import type { SyncCollection } from "@/lib/sync/collections";
import { sanitizeTagStyle } from "@/lib/tag-style";
import { pickVariableValues } from "@/lib/variables/parser";
import type {
  Tag,
  VariableSchema,
} from "@/types";

const COLLECTIONS_WITH_ROW_UPDATED_AT = new Set<SyncCollection>(["prompts", "variableSchemas"]);
const COLLECTIONS_WITH_ROW_CREATED_AT = new Set<SyncCollection>(["versions", "results"]);

export function collectionUsesRowUpdatedAt(collection: SyncCollection): boolean {
  return COLLECTIONS_WITH_ROW_UPDATED_AT.has(collection);
}

export function collectionUsesRowCreatedAt(collection: SyncCollection): boolean {
  return COLLECTIONS_WITH_ROW_CREATED_AT.has(collection);
}

/** Collections whose table updated_at is the client timestamp (updatedAt or createdAt). */
export function collectionUsesRowTimestamp(collection: SyncCollection): boolean {
  return collectionUsesRowUpdatedAt(collection) || collectionUsesRowCreatedAt(collection);
}

function pickString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function pickNullableString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function pickBoolean(value: unknown, fallback = false): boolean {
  return typeof value === "boolean" ? value : fallback;
}

/** Persistable JSON for Neon (no id; timestamps owned by table column where applicable). */
export function sanitizeEntityForStorage(
  collection: SyncCollection,
  raw: Record<string, unknown> & { id: string },
): Record<string, unknown> {
  switch (collection) {
    case "categories":
      return { name: pickString(raw.name) };
    case "tags": {
      const item: Record<string, unknown> = {
        name: pickString(raw.name),
      };
      const style = sanitizeTagStyle(raw.style as Tag["style"]);
      if (style) item.style = style;
      return item;
    }
    case "promptTags":
      return {
        promptId: pickString(raw.promptId),
        tagId: pickString(raw.tagId),
      };
    case "variableSchemas": {
      const item: Record<string, unknown> = {
        name: pickString(raw.name),
        fields:
          raw.fields && typeof raw.fields === "object"
            ? (raw.fields as VariableSchema["fields"])
            : {},
      };
      if (raw.isTemplate === true) item.isTemplate = true;
      return item;
    }
    case "prompts": {
      const content = pickString(raw.content);
      const item: Record<string, unknown> = {
        title: pickString(raw.title),
        content,
        notes: pickString(raw.notes),
        categoryId: pickNullableString(raw.categoryId),
        isFavorite: pickBoolean(raw.isFavorite),
        isPrivate: pickBoolean(raw.isPrivate),
        schemaId: pickNullableString(raw.schemaId),
        currentVersionId: pickNullableString(raw.currentVersionId),
      };
      if (raw.variableValues && typeof raw.variableValues === "object") {
        const filtered = pickVariableValues(
          content,
          raw.variableValues as Record<string, unknown>,
        );
        if (Object.keys(filtered).length > 0) item.variableValues = filtered;
      }
      return item;
    }
    case "versions":
      return {
        promptId: pickString(raw.promptId),
        content: pickString(raw.content),
        note: pickString(raw.note),
      };
    case "results": {
      const item: Record<string, unknown> = {
        promptId: pickString(raw.promptId),
        modelName: pickString(raw.modelName),
        content: pickString(raw.content),
        note: pickString(raw.note),
      };
      if (Array.isArray(raw.imageUrls)) {
        item.imageUrls = raw.imageUrls.filter((url): url is string => typeof url === "string");
      }
      return item;
    }
    default:
      return {};
  }
}

/** Local Dexie / API consumers: reinject id and row-owned timestamps. */
export function sanitizeEntityForClient(
  collection: SyncCollection,
  raw: Record<string, unknown> & { id: string },
  rowUpdatedAt?: string | null,
): Record<string, unknown> & { id: string } {
  const stored = sanitizeEntityForStorage(collection, raw);
  const withId: Record<string, unknown> & { id: string } = { ...stored, id: raw.id };

  if (collectionUsesRowUpdatedAt(collection)) {
    const fallback =
      (typeof raw.updatedAt === "string" && raw.updatedAt) ||
      rowUpdatedAt ||
      new Date().toISOString();
    return { ...withId, updatedAt: rowUpdatedAt || fallback };
  }

  if (collectionUsesRowCreatedAt(collection)) {
    const fallback =
      (typeof raw.createdAt === "string" && raw.createdAt) ||
      rowUpdatedAt ||
      new Date().toISOString();
    return { ...withId, createdAt: rowUpdatedAt || fallback };
  }

  return withId;
}

export function extractRowTimestamp(
  collection: SyncCollection,
  raw: Record<string, unknown>,
): string | null {
  if (collectionUsesRowUpdatedAt(collection)) {
    if (typeof raw.updatedAt === "string" && raw.updatedAt) return raw.updatedAt;
    return null;
  }
  if (collectionUsesRowCreatedAt(collection)) {
    if (typeof raw.createdAt === "string" && raw.createdAt) return raw.createdAt;
    return null;
  }
  return null;
}
