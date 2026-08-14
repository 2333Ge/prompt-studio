import { flattenTagName } from "@/lib/db/migrate-tags";
import {
  deleteCollectionItem,
  getCollectionItem,
  listCollection,
  upsertCollectionItem,
} from "@/lib/sync/client";
import { type SyncCollection } from "@/lib/sync/collections";
import { sanitizeEntityForClient } from "@/lib/sync/sanitize";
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
import { findGlobalField } from "@/lib/variables/global-field-registry";
import type {
  CategoryRepository,
  ImportExportRepository,
  PromptRepository,
  ResultRepository,
  SchemaRepository,
  TagRepository,
  VersionRepository,
} from "./interfaces";
import {
  buildCategory,
  buildPrompt,
  buildResult,
  buildSchema,
  buildTag,
  buildVersion,
  coversFromResults,
  duplicatePromptFields,
  filterAndSortPrompts,
  findCategoryByName,
  findTagByName,
  nowIso,
  prepareTagUpdate,
  requireCategoryName,
} from "./shared";

function sanitizeLocalItem<T extends { id: string }>(
  collection: SyncCollection,
  item: T,
): T {
  return sanitizeEntityForClient(
    collection,
    item as unknown as Record<string, unknown> & { id: string },
  ) as T;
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
      ? caches?.schemas
        ? Promise.resolve(caches.schemas.get(prompt.schemaId) ?? null)
        : getCollectionItem<VariableSchema>("variableSchemas", prompt.schemaId)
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
    const [prompts, promptTags, tags, categories] = await Promise.all([
      listCollection<Prompt>("prompts", { includePrivate }),
      listCollection<PromptTag>("promptTags"),
      listCollection<Tag>("tags"),
      listCollection<Category>("categories"),
    ]);

    const caches = {
      promptTags,
      tags: new Map(tags.map((tag) => [tag.id, tag])),
      categories: new Map(categories.map((category) => [category.id, category])),
      schemas: new Map<string, VariableSchema>(),
    };

    const hydrated = await Promise.all(prompts.map((prompt) => hydratePrompt(prompt, caches)));
    return filterAndSortPrompts(hydrated, options);
  }

  async create(input: Partial<Prompt> & Pick<Prompt, "title">): Promise<PromptWithRelations> {
    const prompt = buildPrompt(input);
    await upsertCollectionItem("prompts", prompt);
    return hydratePrompt(prompt);
  }

  async update(id: string, input: Partial<Prompt>): Promise<PromptWithRelations> {
    const existing = await getCollectionItem<Prompt>("prompts", id);
    if (!existing) throw new Error("Prompt not found");
    const updated: Prompt = { ...existing, ...input, id, updatedAt: nowIso() };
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

    const duplicate = await this.create(duplicatePromptFields(source, schemaId));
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
}

export class HttpCategoryRepository implements CategoryRepository {
  async getAll(): Promise<Category[]> {
    const items = await listCollection<Category>("categories");
    return items.sort((a, b) => a.name.localeCompare(b.name, "zh-CN"));
  }

  async create(name: string): Promise<Category> {
    const category = buildCategory(name);
    await upsertCollectionItem("categories", category);
    return category;
  }

  async update(id: string, name: string): Promise<Category> {
    const existing = await getCollectionItem<Category>("categories", id);
    if (!existing) throw new Error("Category not found");
    const updated = { ...existing, name };
    await upsertCollectionItem("categories", updated);
    return updated;
  }

  async delete(id: string): Promise<void> {
    await deleteCollectionItem("categories", id);
  }

  async findOrCreate(name: string): Promise<Category> {
    const trimmed = requireCategoryName(name);
    const found = findCategoryByName(await this.getAll(), trimmed);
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
    const tag = buildTag(name);
    await upsertCollectionItem("tags", tag);
    return tag;
  }

  async update(id: string, input: Partial<Pick<Tag, "name" | "style">>): Promise<Tag> {
    const existing = await getCollectionItem<Tag>("tags", id);
    if (!existing) throw new Error("Tag not found");

    const next = prepareTagUpdate(existing, input, await this.getAll());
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
      const found = findTagByName(existing, name);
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

const listByPromptInflight = new Map<string, Promise<unknown>>();

async function listSortedByPromptId<T extends { id: string; createdAt: string }>(
  collection: "versions" | "results",
  promptId: string,
): Promise<T[]> {
  const key = `${collection}:${promptId}`;
  const existing = listByPromptInflight.get(key);
  if (existing) return existing as Promise<T[]>;

  const promise = listCollection<T>(collection, { promptId })
    .then((items) => items.sort((a, b) => b.createdAt.localeCompare(a.createdAt)))
    .finally(() => {
      listByPromptInflight.delete(key);
    });
  listByPromptInflight.set(key, promise);
  return promise;
}

export class HttpVersionRepository implements VersionRepository {
  async getByPromptId(promptId: string): Promise<PromptVersion[]> {
    return listSortedByPromptId<PromptVersion>("versions", promptId);
  }

  async create(input: Omit<PromptVersion, "id" | "createdAt">): Promise<PromptVersion> {
    const version = buildVersion(input);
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
    return listSortedByPromptId<PromptResult>("results", promptId);
  }

  async create(input: Omit<PromptResult, "id" | "createdAt">): Promise<PromptResult> {
    const result = buildResult(input);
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
    return coversFromResults(rows);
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
    return findGlobalField(key);
  }

  async create(
    input: Pick<VariableSchema, "name" | "fields"> & Partial<Pick<VariableSchema, "isTemplate">>,
  ): Promise<VariableSchema> {
    const schema = buildSchema(input);
    await upsertCollectionItem("variableSchemas", schema);
    return schema;
  }

  async update(
    id: string,
    input: Partial<Pick<VariableSchema, "name" | "fields" | "isTemplate">>,
  ): Promise<VariableSchema> {
    const existing = await getCollectionItem<VariableSchema>("variableSchemas", id);
    if (!existing) throw new Error("Schema not found");
    const updated = { ...existing, ...input, updatedAt: nowIso() };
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
      exportedAt: nowIso(),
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

    const upsert = async <T extends { id: string }>(
      collection: Parameters<typeof upsertCollectionItem>[0],
      item: T,
    ) => {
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

    for (const category of bundle.categories) {
      await upsert("categories", sanitizeLocalItem("categories", category));
    }
    for (const tag of bundle.tags) {
      await upsert("tags", sanitizeLocalItem("tags", { ...tag, name: flattenTagName(tag.name) }));
    }
    for (const schema of bundle.variableSchemas) {
      await upsert("variableSchemas", sanitizeLocalItem("variableSchemas", schema));
    }
    for (const prompt of bundle.prompts) {
      await upsert("prompts", sanitizeLocalItem("prompts", prompt));
    }
    for (const promptTag of bundle.promptTags) {
      await upsert("promptTags", sanitizeLocalItem("promptTags", promptTag));
    }
    for (const version of bundle.versions) {
      await upsert("versions", sanitizeLocalItem("versions", version));
    }
    for (const result of bundle.results) {
      await upsert("results", sanitizeLocalItem("results", result));
    }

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
