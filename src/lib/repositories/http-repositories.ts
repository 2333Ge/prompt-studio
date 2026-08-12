import { flattenTagName } from "@/lib/db/migrate-tags";
import { sanitizeTagStyle } from "@/lib/tag-style";
import { extractImageUrls, mergeImageUrls } from "@/lib/storage/media-adapter";
import {
  deleteCollectionItem,
  getCollectionItem,
  listCollection,
  upsertCollectionItem,
} from "@/lib/sync/client";
import { generateId } from "@/lib/utils";
import type {
  Category,
  ExportBundle,
  ImportConflictStrategy,
  Prompt,
  PromptQueryOptions,
  PromptResult,
  PromptTag,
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

async function hydratePrompt(
  prompt: Prompt,
  caches?: {
    categories?: Map<string, Category>;
    tags?: Map<string, Tag>;
    promptTags?: PromptTag[];
    schemas?: Map<string, VariableSchema>;
  },
): Promise<PromptWithRelations> {
  const [category, promptTags, schema] = await Promise.all([
    prompt.categoryId
      ? caches?.categories?.get(prompt.categoryId) ??
        getCollectionItem<Category>("categories", prompt.categoryId)
      : Promise.resolve(null),
    caches?.promptTags
      ? Promise.resolve(caches.promptTags.filter((item) => item.promptId === prompt.id))
      : listCollection<PromptTag>("promptTags", { promptId: prompt.id }),
    prompt.schemaId
      ? caches?.schemas?.get(prompt.schemaId) ??
        getCollectionItem<VariableSchema>("variableSchemas", prompt.schemaId)
      : Promise.resolve(null),
  ]);

  const tags: Tag[] = [];
  for (const link of promptTags) {
    const tag =
      caches?.tags?.get(link.tagId) ?? (await getCollectionItem<Tag>("tags", link.tagId));
    if (tag) tags.push(tag);
  }

  return {
    ...prompt,
    category: category ?? null,
    tags,
    schema: schema ?? null,
  };
}

export class HttpPromptRepository implements PromptRepository {
  async getById(id: string, includePrivate = false): Promise<PromptWithRelations | null> {
    const prompt = await getCollectionItem<Prompt>("prompts", id);
    if (!prompt) return null;
    if (prompt.isPrivate && !includePrivate) return null;
    return hydratePrompt(prompt);
  }

  async query(options: PromptQueryOptions = {}): Promise<PromptWithRelations[]> {
    const includePrivate = options.includePrivate ? "1" : "0";
    const [prompts, promptTags, tags, categories, schemas] = await Promise.all([
      listCollection<Prompt>("prompts", { includePrivate }),
      listCollection<PromptTag>("promptTags"),
      listCollection<Tag>("tags"),
      listCollection<Category>("categories"),
      listCollection<VariableSchema>("variableSchemas"),
    ]);

    const caches = {
      promptTags,
      tags: new Map(tags.map((tag) => [tag.id, tag])),
      categories: new Map(categories.map((category) => [category.id, category])),
      schemas: new Map(schemas.map((schema) => [schema.id, schema])),
    };

    let hydrated = await Promise.all(prompts.map((prompt) => hydratePrompt(prompt, caches)));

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
    await upsertCollectionItem("prompts", prompt);
    return hydratePrompt(prompt);
  }

  async update(id: string, input: Partial<Prompt>): Promise<PromptWithRelations> {
    const existing = await getCollectionItem<Prompt>("prompts", id);
    if (!existing) throw new Error("Prompt not found");
    const updated: Prompt = { ...existing, ...input, id, updatedAt: now() };
    await upsertCollectionItem("prompts", updated);
    return hydratePrompt(updated);
  }

  async delete(id: string): Promise<void> {
    await deleteCollectionItem("prompts", id);
  }

  async duplicate(id: string): Promise<PromptWithRelations> {
    const source = await this.getById(id, true);
    if (!source) throw new Error("Prompt not found");

    let schemaId = source.schemaId;
    if (source.schema) {
      const cloned = await httpSchemaRepository.clone(source.schema.id, `${source.schema.name} (副本)`);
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
    const existing = await listCollection<PromptTag>("promptTags", { promptId });
    await Promise.all(existing.map((item) => deleteCollectionItem("promptTags", item.id)));
    await Promise.all(
      tagIds.map((tagId) =>
        upsertCollectionItem("promptTags", { id: generateId(), promptId, tagId }),
      ),
    );
  }

  async touchLastUsed(id: string): Promise<void> {
    await this.update(id, { lastUsedAt: now() });
  }
}

export class HttpCategoryRepository implements CategoryRepository {
  async getAll(): Promise<Category[]> {
    const items = await listCollection<Category>("categories");
    return items.sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
  }

  async create(name: string): Promise<Category> {
    const timestamp = now();
    const category: Category = {
      id: generateId(),
      name,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    await upsertCollectionItem("categories", category);
    return category;
  }

  async update(id: string, name: string): Promise<Category> {
    const existing = await getCollectionItem<Category>("categories", id);
    if (!existing) throw new Error("Category not found");
    const updated = { ...existing, name, updatedAt: now() };
    await upsertCollectionItem("categories", updated);
    return updated;
  }

  async delete(id: string): Promise<void> {
    await deleteCollectionItem("categories", id);
  }

  async findOrCreate(name: string): Promise<Category> {
    const trimmed = name.trim();
    if (!trimmed) throw new Error("Category name required");
    const found = (await this.getAll()).find(
      (category) => category.name.toLowerCase() === trimmed.toLowerCase(),
    );
    if (found) return found;
    return this.create(trimmed);
  }
}

export class HttpTagRepository implements TagRepository {
  async getAll(): Promise<Tag[]> {
    const items = await listCollection<Tag>("tags");
    return items.sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
  }

  async getById(id: string): Promise<Tag | null> {
    return getCollectionItem<Tag>("tags", id);
  }

  async create(name: string): Promise<Tag> {
    const flatName = flattenTagName(name.trim());
    const tag: Tag = { id: generateId(), name: flatName, createdAt: now() };
    await upsertCollectionItem("tags", tag);
    return tag;
  }

  async update(id: string, input: Partial<Pick<Tag, "name" | "style">>): Promise<Tag> {
    const existing = await getCollectionItem<Tag>("tags", id);
    if (!existing) throw new Error("Tag not found");

    const next: Tag = { ...existing, updatedAt: now() };

    if (input.name !== undefined) {
      const flatName = flattenTagName(input.name.trim());
      if (!flatName) throw new Error("Tag name cannot be empty");
      const duplicate = (await this.getAll()).find(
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

    await upsertCollectionItem("tags", next);
    return next;
  }

  async delete(id: string): Promise<void> {
    await deleteCollectionItem("tags", id);
  }

  async findOrCreate(names: string[]): Promise<Tag[]> {
    const existing = await this.getAll();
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

export class HttpVersionRepository implements VersionRepository {
  async getByPromptId(promptId: string): Promise<PromptVersion[]> {
    const items = await listCollection<PromptVersion>("versions", { promptId });
    return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async create(input: Omit<PromptVersion, "id" | "createdAt">): Promise<PromptVersion> {
    const version: PromptVersion = { ...input, id: generateId(), createdAt: now() };
    await upsertCollectionItem("versions", version);
    return version;
  }

  async getById(id: string): Promise<PromptVersion | null> {
    return getCollectionItem<PromptVersion>("versions", id);
  }

  async delete(id: string): Promise<void> {
    const version = await this.getById(id);
    if (!version) return;
    const prompt = await getCollectionItem<Prompt>("prompts", version.promptId);
    if (prompt?.currentVersionId === id) {
      await upsertCollectionItem("prompts", { ...prompt, currentVersionId: null });
    }
    await deleteCollectionItem("versions", id);
  }
}

export class HttpResultRepository implements ResultRepository {
  async getByPromptId(promptId: string): Promise<PromptResult[]> {
    const items = await listCollection<PromptResult>("results", { promptId });
    return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async create(input: Omit<PromptResult, "id" | "createdAt">): Promise<PromptResult> {
    const result: PromptResult = { ...input, id: generateId(), createdAt: now() };
    await upsertCollectionItem("results", result);
    return result;
  }

  async delete(id: string): Promise<void> {
    await deleteCollectionItem("results", id);
  }

  async getCoverImageUrls(promptIds: string[]): Promise<Record<string, string[]>> {
    if (promptIds.length === 0) return {};
    const idSet = new Set(promptIds);
    const rows = (await listCollection<PromptResult>("results"))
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

export class HttpSchemaRepository implements SchemaRepository {
  async getById(id: string): Promise<VariableSchema | null> {
    return getCollectionItem<VariableSchema>("variableSchemas", id);
  }

  async getAll(): Promise<VariableSchema[]> {
    const items = await listCollection<VariableSchema>("variableSchemas");
    return items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  async getTemplates(): Promise<VariableSchema[]> {
    return listCollection<VariableSchema>("variableSchemas", { template: "1" });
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
    await upsertCollectionItem("variableSchemas", schema);
    return schema;
  }

  async update(
    id: string,
    input: Partial<Pick<VariableSchema, "name" | "fields" | "isTemplate">>,
  ): Promise<VariableSchema> {
    const existing = await getCollectionItem<VariableSchema>("variableSchemas", id);
    if (!existing) throw new Error("Schema not found");
    const updated = { ...existing, ...input, updatedAt: now() };
    await upsertCollectionItem("variableSchemas", updated);
    return updated;
  }

  async delete(id: string): Promise<void> {
    await deleteCollectionItem("variableSchemas", id);
  }

  async clone(id: string, name?: string): Promise<VariableSchema> {
    const existing = await getCollectionItem<VariableSchema>("variableSchemas", id);
    if (!existing) throw new Error("Schema not found");
    return this.create({
      name: name ?? `${existing.name} (副本)`,
      fields: structuredClone(existing.fields),
      isTemplate: existing.isTemplate,
    });
  }
}

export class HttpImportExportRepository implements ImportExportRepository {
  async exportAll(includePrivate: boolean): Promise<ExportBundle> {
    const [prompts, categories, tags, promptTags, variableSchemas, versions, results] =
      await Promise.all([
        listCollection<Prompt>("prompts", { includePrivate: includePrivate ? "1" : "0" }),
        listCollection<Category>("categories"),
        listCollection<Tag>("tags"),
        listCollection<PromptTag>("promptTags"),
        listCollection<VariableSchema>("variableSchemas"),
        listCollection<PromptVersion>("versions"),
        listCollection<PromptResult>("results"),
      ]);

    const ids = new Set(prompts.map((prompt) => prompt.id));
    return {
      version: 2,
      exportedAt: now(),
      prompts,
      categories,
      tags,
      promptTags: promptTags.filter((item) => ids.has(item.promptId)),
      variableSchemas,
      versions: versions.filter((item) => ids.has(item.promptId)),
      results: results.filter((item) => ids.has(item.promptId)),
    };
  }

  async exportPrompts(promptIds: string[], includePrivate: boolean): Promise<ExportBundle> {
    const all = await this.exportAll(includePrivate);
    const idSet = new Set(promptIds);
    const prompts = all.prompts.filter((prompt) => idSet.has(prompt.id));
    const ids = new Set(prompts.map((prompt) => prompt.id));
    return {
      ...all,
      prompts,
      promptTags: all.promptTags.filter((item) => ids.has(item.promptId)),
      versions: all.versions.filter((item) => ids.has(item.promptId)),
      results: all.results.filter((item) => ids.has(item.promptId)),
    };
  }

  async importBundle(
    bundle: ExportBundle,
    strategy: ImportConflictStrategy,
  ): Promise<{ imported: number; skipped: number }> {
    let imported = 0;
    let skipped = 0;

    const upsert = async <T extends { id: string }>(collection: Parameters<typeof upsertCollectionItem>[0], item: T) => {
      const existing = await getCollectionItem(collection, item.id);
      if (existing && strategy === "skip") {
        skipped += 1;
        return;
      }
      if (existing && strategy === "rename") {
        const renamed = { ...item, id: generateId() };
        await upsertCollectionItem(collection, renamed);
        imported += 1;
        return;
      }
      await upsertCollectionItem(collection, item);
      imported += 1;
    };

    for (const category of bundle.categories) await upsert("categories", category);
    for (const tag of bundle.tags) await upsert("tags", { ...tag, name: flattenTagName(tag.name) });
    for (const schema of bundle.variableSchemas) await upsert("variableSchemas", schema);
    for (const prompt of bundle.prompts) await upsert("prompts", prompt);
    for (const promptTag of bundle.promptTags) await upsert("promptTags", promptTag);
    for (const version of bundle.versions) await upsert("versions", version);
    for (const result of bundle.results) await upsert("results", result);

    return { imported, skipped };
  }
}

export const httpPromptRepository = new HttpPromptRepository();
export const httpCategoryRepository = new HttpCategoryRepository();
export const httpTagRepository = new HttpTagRepository();
export const httpVersionRepository = new HttpVersionRepository();
export const httpResultRepository = new HttpResultRepository();
export const httpSchemaRepository = new HttpSchemaRepository();
export const httpImportExportRepository = new HttpImportExportRepository();
