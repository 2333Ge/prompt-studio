import { flattenTagName } from "@/lib/db/migrate-tags";
import { sanitizeTagStyle } from "@/lib/tag-style";
import { generateId } from "@/lib/utils";
import { extractImageUrls, mergeImageUrls } from "@/lib/storage/media-adapter";
import {
  getMemoryTables,
  memoryToBundle,
  scheduleMemoryPersist,
} from "@/lib/sync/memory-store";
import type {
  Category,
  ExportBundle,
  ImportConflictStrategy,
  Prompt,
  PromptQueryOptions,
  PromptResult,
  PromptVersion,
  PromptWithRelations,
  Tag,
  VariableFieldDefinition,
  VariableSchema,
} from "@/types";
import type {
  CategoryRepository,
  ImportExportRepository,
  PromptRepository,
  ResultRepository,
  SchemaRepository,
  TagRepository,
  VersionRepository,
} from "./interfaces";

const now = () => new Date().toISOString();

function hydratePrompt(prompt: Prompt): PromptWithRelations {
  const db = getMemoryTables();
  const category = prompt.categoryId ? db.categories.get(prompt.categoryId) : undefined;
  const promptTags = [...db.promptTags.values()].filter((item) => item.promptId === prompt.id);
  const tags = promptTags
    .map((item) => db.tags.get(item.tagId))
    .filter(Boolean) as Tag[];
  const schema = prompt.schemaId ? db.variableSchemas.get(prompt.schemaId) : undefined;

  return {
    ...prompt,
    category: category ?? null,
    tags,
    schema: schema ?? null,
  };
}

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

function sortPrompts(prompts: PromptWithRelations[], options?: PromptQueryOptions): PromptWithRelations[] {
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

function touch() {
  scheduleMemoryPersist();
}

export class MemoryPromptRepository implements PromptRepository {
  async getById(id: string, includePrivate = false): Promise<PromptWithRelations | null> {
    const prompt = getMemoryTables().prompts.get(id);
    if (!prompt) return null;
    if (prompt.isPrivate && !includePrivate) return null;
    return hydratePrompt(prompt);
  }

  async query(options: PromptQueryOptions = {}): Promise<PromptWithRelations[]> {
    let prompts = [...getMemoryTables().prompts.values()];

    if (!options.includePrivate) {
      prompts = prompts.filter((prompt) => !prompt.isPrivate);
    }

    let hydrated = prompts.map(hydratePrompt);

    if (options.categoryId) {
      hydrated = hydrated.filter((prompt) => prompt.categoryId === options.categoryId);
    }

    if (options.tagIds?.length) {
      hydrated = hydrated.filter((prompt) =>
        options.tagIds!.every((tagId) => prompt.tags.some((tag) => tag.id === tagId)),
      );
    }

    if (options.isFavorite) {
      hydrated = hydrated.filter((prompt) => prompt.isFavorite);
    }

    if (options.privateFilter === "private") {
      hydrated = hydrated.filter((prompt) => prompt.isPrivate);
    } else if (options.privateFilter === "public") {
      hydrated = hydrated.filter((prompt) => !prompt.isPrivate);
    }

    if (options.minRating) {
      hydrated = hydrated.filter((prompt) => prompt.rating >= (options.minRating ?? 0));
    }

    if (options.search) {
      hydrated = hydrated.filter((prompt) => matchesSearch(prompt, options.search!));
    }

    return sortPrompts(hydrated, options);
  }

  async create(input: Partial<Prompt> & Pick<Prompt, "title">): Promise<PromptWithRelations> {
    const timestamp = now();
    const prompt: Prompt = {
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
    getMemoryTables().prompts.set(prompt.id, prompt);
    touch();
    return hydratePrompt(prompt);
  }

  async update(id: string, input: Partial<Prompt>): Promise<PromptWithRelations> {
    const existing = getMemoryTables().prompts.get(id);
    if (!existing) throw new Error("Prompt not found");
    const updated: Prompt = { ...existing, ...input, id, updatedAt: now() };
    getMemoryTables().prompts.set(id, updated);
    touch();
    return hydratePrompt(updated);
  }

  async delete(id: string): Promise<void> {
    const db = getMemoryTables();
    for (const [key, item] of db.promptTags) {
      if (item.promptId === id) db.promptTags.delete(key);
    }
    for (const [key, item] of db.versions) {
      if (item.promptId === id) db.versions.delete(key);
    }
    for (const [key, item] of db.results) {
      if (item.promptId === id) db.results.delete(key);
    }
    db.prompts.delete(id);
    touch();
  }

  async duplicate(id: string): Promise<PromptWithRelations> {
    const source = await this.getById(id, true);
    if (!source) throw new Error("Prompt not found");

    let schemaId = source.schemaId;
    if (source.schema) {
      const cloned = await memorySchemaRepository.clone(source.schema.id, `${source.schema.name} (副本)`);
      schemaId = cloned.id;
    }

    const duplicate = await this.create({
      title: `${source.title} (副本)`,
      content: source.content,
      notes: source.notes,
      categoryId: source.categoryId,
      rating: source.rating,
      isFavorite: source.isFavorite,
      isPrivate: source.isPrivate,
      schemaId,
      variableValues: { ...(source.variableValues ?? {}) },
    });

    await this.setTags(
      duplicate.id,
      source.tags.map((tag) => tag.id),
    );

    return (await this.getById(duplicate.id, true))!;
  }

  async setTags(promptId: string, tagIds: string[]): Promise<void> {
    const db = getMemoryTables();
    for (const [key, item] of db.promptTags) {
      if (item.promptId === promptId) db.promptTags.delete(key);
    }
    for (const tagId of tagIds) {
      const row = { id: generateId(), promptId, tagId };
      db.promptTags.set(row.id, row);
    }
    touch();
  }

  async touchLastUsed(id: string): Promise<void> {
    await this.update(id, { lastUsedAt: now() });
  }
}

export class MemoryCategoryRepository implements CategoryRepository {
  async getAll(): Promise<Category[]> {
    return [...getMemoryTables().categories.values()].sort((a, b) =>
      a.name.localeCompare(b.name, "zh-CN"),
    );
  }

  async create(name: string): Promise<Category> {
    const timestamp = now();
    const category: Category = {
      id: generateId(),
      name,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    getMemoryTables().categories.set(category.id, category);
    touch();
    return category;
  }

  async update(id: string, name: string): Promise<Category> {
    const existing = getMemoryTables().categories.get(id);
    if (!existing) throw new Error("Category not found");
    const updated = { ...existing, name, updatedAt: now() };
    getMemoryTables().categories.set(id, updated);
    touch();
    return updated;
  }

  async delete(id: string): Promise<void> {
    const db = getMemoryTables();
    for (const [key, prompt] of db.prompts) {
      if (prompt.categoryId === id) {
        db.prompts.set(key, { ...prompt, categoryId: null });
      }
    }
    db.categories.delete(id);
    touch();
  }

  async findOrCreate(name: string): Promise<Category> {
    const trimmed = name.trim();
    if (!trimmed) throw new Error("Category name required");
    const found = [...getMemoryTables().categories.values()].find(
      (category) => category.name.toLowerCase() === trimmed.toLowerCase(),
    );
    if (found) return found;
    return this.create(trimmed);
  }
}

export class MemoryTagRepository implements TagRepository {
  async getAll(): Promise<Tag[]> {
    return [...getMemoryTables().tags.values()].sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
  }

  async getById(id: string): Promise<Tag | null> {
    return getMemoryTables().tags.get(id) ?? null;
  }

  async create(name: string): Promise<Tag> {
    const flatName = flattenTagName(name.trim());
    const tag: Tag = { id: generateId(), name: flatName, createdAt: now() };
    getMemoryTables().tags.set(tag.id, tag);
    touch();
    return tag;
  }

  async update(id: string, input: Partial<Pick<Tag, "name" | "style">>): Promise<Tag> {
    const existing = getMemoryTables().tags.get(id);
    if (!existing) throw new Error("Tag not found");

    const next: Tag = { ...existing, updatedAt: now() };

    if (input.name !== undefined) {
      const flatName = flattenTagName(input.name.trim());
      if (!flatName) throw new Error("Tag name cannot be empty");
      const duplicate = [...getMemoryTables().tags.values()].find(
        (tag) => tag.id !== id && tag.name.toLowerCase() === flatName.toLowerCase(),
      );
      if (duplicate) throw new Error("Tag name already exists");
      next.name = flatName;
    }

    if (input.style !== undefined) {
      const sanitized = sanitizeTagStyle(input.style);
      if (sanitized) next.style = sanitized;
      else delete next.style;
    }

    getMemoryTables().tags.set(id, next);
    touch();
    return next;
  }

  async delete(id: string): Promise<void> {
    const db = getMemoryTables();
    for (const [key, item] of db.promptTags) {
      if (item.tagId === id) db.promptTags.delete(key);
    }
    db.tags.delete(id);
    touch();
  }

  async findOrCreate(names: string[]): Promise<Tag[]> {
    const existing = [...getMemoryTables().tags.values()];
    const results: Tag[] = [];

    for (const rawName of names) {
      const name = flattenTagName(rawName.trim());
      if (!name) continue;
      const found = existing.find((tag) => tag.name.toLowerCase() === name.toLowerCase());
      if (found) {
        results.push(found);
      } else {
        const created = await this.create(name);
        existing.push(created);
        results.push(created);
      }
    }

    return results;
  }
}

export class MemoryVersionRepository implements VersionRepository {
  async getByPromptId(promptId: string): Promise<PromptVersion[]> {
    return [...getMemoryTables().versions.values()]
      .filter((item) => item.promptId === promptId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async create(input: Omit<PromptVersion, "id" | "createdAt">): Promise<PromptVersion> {
    const version: PromptVersion = { ...input, id: generateId(), createdAt: now() };
    getMemoryTables().versions.set(version.id, version);
    touch();
    return version;
  }

  async getById(id: string): Promise<PromptVersion | null> {
    return getMemoryTables().versions.get(id) ?? null;
  }

  async delete(id: string): Promise<void> {
    const db = getMemoryTables();
    const version = db.versions.get(id);
    if (!version) return;
    const prompt = db.prompts.get(version.promptId);
    if (prompt?.currentVersionId === id) {
      db.prompts.set(version.promptId, { ...prompt, currentVersionId: null });
    }
    db.versions.delete(id);
    touch();
  }
}

export class MemoryResultRepository implements ResultRepository {
  async getByPromptId(promptId: string): Promise<PromptResult[]> {
    return [...getMemoryTables().results.values()]
      .filter((item) => item.promptId === promptId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async create(input: Omit<PromptResult, "id" | "createdAt">): Promise<PromptResult> {
    const result: PromptResult = { ...input, id: generateId(), createdAt: now() };
    getMemoryTables().results.set(result.id, result);
    touch();
    return result;
  }

  async delete(id: string): Promise<void> {
    getMemoryTables().results.delete(id);
    touch();
  }

  async getCoverImageUrls(promptIds: string[]): Promise<Record<string, string[]>> {
    if (promptIds.length === 0) return {};
    const idSet = new Set(promptIds);
    const rows = [...getMemoryTables().results.values()]
      .filter((row) => idSet.has(row.promptId))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    const covers: Record<string, string[]> = {};
    for (const row of rows) {
      const current = covers[row.promptId] ?? [];
      if (current.length >= 3) continue;
      const next = mergeImageUrls(current, row.imageUrls, extractImageUrls(row.content)).slice(0, 3);
      if (next.length > 0) covers[row.promptId] = next;
    }
    return covers;
  }
}

export class MemorySchemaRepository implements SchemaRepository {
  async getById(id: string): Promise<VariableSchema | null> {
    return getMemoryTables().variableSchemas.get(id) ?? null;
  }

  async getAll(): Promise<VariableSchema[]> {
    return [...getMemoryTables().variableSchemas.values()].sort((a, b) =>
      b.updatedAt.localeCompare(a.updatedAt),
    );
  }

  async getTemplates(): Promise<VariableSchema[]> {
    return (await this.getAll()).filter((schema) => schema.isTemplate);
  }

  async findTemplateByFieldKey(
    key: string,
  ): Promise<{ schema: VariableSchema; definition: VariableFieldDefinition } | null> {
    const templates = await this.getTemplates();
    for (const schema of templates) {
      if (key in schema.fields) {
        return { schema, definition: schema.fields[key] };
      }
    }
    return null;
  }

  async create(
    input: Pick<VariableSchema, "name" | "fields"> & Partial<Pick<VariableSchema, "isTemplate">>,
  ): Promise<VariableSchema> {
    const timestamp = now();
    const schema: VariableSchema = {
      id: generateId(),
      name: input.name,
      fields: input.fields,
      isTemplate: input.isTemplate ?? false,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    getMemoryTables().variableSchemas.set(schema.id, schema);
    touch();
    return schema;
  }

  async update(
    id: string,
    input: Partial<Pick<VariableSchema, "name" | "fields" | "isTemplate">>,
  ): Promise<VariableSchema> {
    const existing = getMemoryTables().variableSchemas.get(id);
    if (!existing) throw new Error("Schema not found");
    const updated = { ...existing, ...input, updatedAt: now() };
    getMemoryTables().variableSchemas.set(id, updated);
    touch();
    return updated;
  }

  async delete(id: string): Promise<void> {
    getMemoryTables().variableSchemas.delete(id);
    touch();
  }

  async clone(id: string, name?: string): Promise<VariableSchema> {
    const existing = getMemoryTables().variableSchemas.get(id);
    if (!existing) throw new Error("Schema not found");
    return this.create({
      name: name ?? `${existing.name} (副本)`,
      fields: structuredClone(existing.fields),
      isTemplate: existing.isTemplate,
    });
  }
}

export class MemoryImportExportRepository implements ImportExportRepository {
  async exportAll(includePrivate: boolean): Promise<ExportBundle> {
    const prompts = includePrivate
      ? [...getMemoryTables().prompts.values()]
      : [...getMemoryTables().prompts.values()].filter((prompt) => !prompt.isPrivate);
    return this.exportPrompts(
      prompts.map((prompt) => prompt.id),
      includePrivate,
    );
  }

  async exportPrompts(promptIds: string[], includePrivate: boolean): Promise<ExportBundle> {
    const db = getMemoryTables();
    const promptIdSet = new Set(promptIds);
    const prompts = [...db.prompts.values()].filter(
      (prompt) => promptIdSet.has(prompt.id) && (includePrivate || !prompt.isPrivate),
    );
    const ids = new Set(prompts.map((prompt) => prompt.id));

    return {
      version: 2,
      exportedAt: now(),
      prompts,
      categories: [...db.categories.values()],
      tags: [...db.tags.values()],
      promptTags: [...db.promptTags.values()].filter((item) => ids.has(item.promptId)),
      variableSchemas: [...db.variableSchemas.values()],
      versions: [...db.versions.values()].filter((item) => ids.has(item.promptId)),
      results: [...db.results.values()].filter((item) => ids.has(item.promptId)),
    };
  }

  async importBundle(
    bundle: ExportBundle,
    strategy: ImportConflictStrategy,
  ): Promise<{ imported: number; skipped: number }> {
    const db = getMemoryTables();
    let imported = 0;
    let skipped = 0;

    const upsert = <T extends { id: string }>(map: Map<string, T>, item: T) => {
      const existing = map.get(item.id);
      if (existing && strategy === "skip") {
        skipped += 1;
        return;
      }
      if (existing && strategy === "rename") {
        const renamed = { ...item, id: generateId() };
        map.set(renamed.id, renamed);
        imported += 1;
        return;
      }
      map.set(item.id, item);
      imported += 1;
    };

    for (const category of bundle.categories) upsert(db.categories, category);
    for (const tag of bundle.tags) upsert(db.tags, { ...tag, name: flattenTagName(tag.name) });
    for (const schema of bundle.variableSchemas) upsert(db.variableSchemas, schema);
    for (const prompt of bundle.prompts) upsert(db.prompts, prompt);
    for (const promptTag of bundle.promptTags) upsert(db.promptTags, promptTag);
    for (const version of bundle.versions) upsert(db.versions, version);
    for (const result of bundle.results) upsert(db.results, result);

    touch();
    return { imported, skipped };
  }
}

export const memoryPromptRepository = new MemoryPromptRepository();
export const memoryCategoryRepository = new MemoryCategoryRepository();
export const memoryTagRepository = new MemoryTagRepository();
export const memoryVersionRepository = new MemoryVersionRepository();
export const memoryResultRepository = new MemoryResultRepository();
export const memorySchemaRepository = new MemorySchemaRepository();
export const memoryImportExportRepository = new MemoryImportExportRepository();

export function exportMemoryBundle(includePrivate = true): ExportBundle {
  return includePrivate
    ? memoryToBundle()
    : {
        ...memoryToBundle(),
        prompts: memoryToBundle().prompts.filter((prompt) => !prompt.isPrivate),
      };
}
