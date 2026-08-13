import { flattenTagName } from "@/lib/db/migrate-tags";
import { sanitizeTagStyle } from "@/lib/tag-style";
import { extractImageUrls, mergeImageUrls } from "@/lib/storage/media-adapter";
import { generateId } from "@/lib/utils";
import type {
  Category,
  Prompt,
  PromptQueryOptions,
  PromptResult,
  PromptVersion,
  PromptWithRelations,
  Tag,
  VariableSchema,
} from "@/types";

export const nowIso = () => new Date().toISOString();

function matchesSearch(prompt: PromptWithRelations, search: string): boolean {
  const keyword = search.toLowerCase();
  return (
    prompt.title.toLowerCase().includes(keyword) ||
    prompt.notes.toLowerCase().includes(keyword) ||
    prompt.content.toLowerCase().includes(keyword) ||
    prompt.tags.some((tag) => tag.name.toLowerCase().includes(keyword))
  );
}

function compareTitles(left: string, right: string, sortOrder: "asc" | "desc"): number {
  const result = left.localeCompare(right, "zh-CN", { numeric: true, sensitivity: "base" });
  return sortOrder === "asc" ? result : -result;
}

export function sortPrompts(
  prompts: PromptWithRelations[],
  options?: PromptQueryOptions,
): PromptWithRelations[] {
  const sortBy = options?.sortBy ?? "updatedAt";
  const sortOrder = options?.sortOrder ?? "desc";

  return [...prompts].sort((a, b) => {
    const left = a[sortBy];
    const right = b[sortBy];

    if (left == null && right == null) return 0;
    if (left == null) return 1;
    if (right == null) return -1;

    if (typeof left === "string" && typeof right === "string") {
      return compareTitles(left, right, sortOrder);
    }

    if (typeof left === "number" && typeof right === "number") {
      return sortOrder === "asc" ? left - right : right - left;
    }

    return 0;
  });
}

export function filterAndSortPrompts(
  hydrated: PromptWithRelations[],
  options: PromptQueryOptions = {},
): PromptWithRelations[] {
  let result = hydrated;

  if (options.categoryId) {
    result = result.filter((prompt) => prompt.categoryId === options.categoryId);
  }
  if (options.tagIds?.length) {
    result = result.filter((prompt) =>
      options.tagIds!.every((tagId) => prompt.tags.some((tag) => tag.id === tagId)),
    );
  }
  if (options.isFavorite) {
    result = result.filter((prompt) => prompt.isFavorite);
  }
  if (options.privateFilter === "private") {
    result = result.filter((prompt) => prompt.isPrivate);
  } else if (options.privateFilter === "public") {
    result = result.filter((prompt) => !prompt.isPrivate);
  }
  if (options.minRating) {
    result = result.filter((prompt) => prompt.rating >= (options.minRating ?? 0));
  }
  if (options.search) {
    result = result.filter((prompt) => matchesSearch(prompt, options.search!));
  }

  return sortPrompts(result, options);
}

export function coversFromResults(rows: PromptResult[]): Record<string, string[]> {
  const covers: Record<string, string[]> = {};
  for (const row of rows) {
    const current = covers[row.promptId] ?? [];
    if (current.length >= 3) continue;
    const next = mergeImageUrls(current, row.imageUrls, extractImageUrls(row.content)).slice(0, 3);
    if (next.length > 0) covers[row.promptId] = next;
  }
  return covers;
}

export function buildPrompt(
  input: Partial<Prompt> & Pick<Prompt, "title">,
  timestamp = nowIso(),
): Prompt {
  return {
    id: generateId(),
    title: input.title,
    content: input.content ?? "",
    notes: input.notes ?? "",
    categoryId: input.categoryId ?? null,
    rating: input.rating ?? 0,
    isFavorite: input.isFavorite ?? false,
    isPrivate: input.isPrivate ?? false,
    schemaId: input.schemaId ?? null,
    currentVersionId: null,
    mediaRefs: input.mediaRefs ?? [],
    variableValues: input.variableValues ?? {},
    createdAt: timestamp,
    updatedAt: timestamp,
    lastUsedAt: null,
  };
}

export function buildCategory(name: string, timestamp = nowIso()): Category {
  return {
    id: generateId(),
    name,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

export function buildTag(name: string, timestamp = nowIso()): Tag {
  return { id: generateId(), name: flattenTagName(name.trim()), createdAt: timestamp };
}

export function buildVersion(input: Omit<PromptVersion, "id" | "createdAt">): PromptVersion {
  return { ...input, id: generateId(), createdAt: nowIso() };
}

export function buildResult(input: Omit<PromptResult, "id" | "createdAt">): PromptResult {
  return { ...input, id: generateId(), createdAt: nowIso() };
}

export function buildSchema(
  input: Pick<VariableSchema, "name" | "fields"> & Partial<Pick<VariableSchema, "isTemplate">>,
  timestamp = nowIso(),
): VariableSchema {
  return {
    id: generateId(),
    name: input.name,
    fields: input.fields,
    isTemplate: input.isTemplate ?? false,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

export function prepareTagUpdate(
  existing: Tag,
  input: Partial<Pick<Tag, "name" | "style">>,
  otherTags: Tag[],
): Tag {
  const next: Tag = { ...existing, updatedAt: nowIso() };

  if (input.name !== undefined) {
    const flatName = flattenTagName(input.name.trim());
    if (!flatName) throw new Error("Tag name cannot be empty");
    const duplicate = otherTags.find(
      (tag) => tag.id !== existing.id && tag.name.toLowerCase() === flatName.toLowerCase(),
    );
    if (duplicate) throw new Error("Tag name already exists");
    next.name = flatName;
  }

  if (input.style !== undefined) {
    const sanitized = sanitizeTagStyle(input.style);
    if (sanitized) next.style = sanitized;
    else delete next.style;
  }

  return next;
}

export function requireCategoryName(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("Category name required");
  return trimmed;
}

export function findCategoryByName(categories: Category[], name: string): Category | undefined {
  return categories.find((category) => category.name.toLowerCase() === name.toLowerCase());
}

export function findTagByName(tags: Tag[], name: string): Tag | undefined {
  return tags.find((tag) => tag.name.toLowerCase() === name.toLowerCase());
}

export function duplicatePromptFields(source: PromptWithRelations, schemaId: string | null) {
  return {
    title: `${source.title} (副本)`,
    content: source.content,
    notes: source.notes,
    categoryId: source.categoryId,
    rating: source.rating,
    isFavorite: source.isFavorite,
    isPrivate: source.isPrivate,
    schemaId,
    variableValues: { ...(source.variableValues ?? {}) },
  };
}
