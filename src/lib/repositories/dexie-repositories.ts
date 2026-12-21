import type { Table } from "dexie";
import { flattenTagName } from "@/lib/db/migrate-tags";
import { generateId } from "@/lib/utils";
import { getDb, type SyncOutboxEntry } from "@/lib/db";
import {
  buildOutboxDeleteEntry,
  buildOutboxUpsertEntry,
  isCloudSyncEnabled,
  recordOutboxDelete,
  recordOutboxUpsert,
  schedulePush,
} from "@/lib/sync/engine";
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
import { type SyncCollection } from "@/lib/sync/collections";
import { sanitizeEntityForClient } from "@/lib/sync/sanitize";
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

async function hydratePrompt(prompt: Prompt): Promise<PromptWithRelations> {
  const db = getDb();
  const [category, promptTags, schema] = await Promise.all([
    prompt.categoryId ? db.categories.get(prompt.categoryId) : Promise.resolve(undefined),
    db.promptTags.where("promptId").equals(prompt.id).toArray(),
    prompt.schemaId ? db.variableSchemas.get(prompt.schemaId) : Promise.resolve(undefined),
  ]);

  const tagIds = promptTags.map((item) => item.tagId);
  const tags = tagIds.length ? await db.tags.bulkGet(tagIds) : [];

  return {
    ...prompt,
    category: category ?? null,
    tags: tags.filter(Boolean) as Tag[],
    schema: schema ?? null,
  };
}

export class DexiePromptRepository implements PromptRepository {
  async getById(id: string, includePrivate = false): Promise<PromptWithRelations | null> {
    const prompt = await getDb().prompts.get(id);
    if (!prompt) return null;
    if (prompt.isPrivate && !includePrivate) return null;
    return hydratePrompt(prompt);
  }

  async query(options: PromptQueryOptions = {}): Promise<PromptWithRelations[]> {
    const db = getDb();
    const [rawPrompts, categories, tags, promptTags] = await Promise.all([
      db.prompts.toArray(),
      db.categories.toArray(),
      db.tags.toArray(),
      db.promptTags.toArray(),
    ]);

    const prompts = options.includePrivate
      ? rawPrompts
      : rawPrompts.filter((prompt) => !prompt.isPrivate);

    const categoryMap = new Map<string, Category>(categories.map((cat) => [cat.id, cat]));
    const tagMap = new Map<string, Tag>(tags.map((tag) => [tag.id, tag]));
    const tagsByPrompt = new Map<string, Tag[]>();

    for (const link of promptTags) {
      const tag = tagMap.get(link.tagId);
      if (!tag) continue;
      const list = tagsByPrompt.get(link.promptId);
      if (list) list.push(tag);
      else tagsByPrompt.set(link.promptId, [tag]);
    }

    const hydrated: PromptWithRelations[] = prompts.map((prompt) => ({
      ...prompt,
      category: prompt.categoryId ? (categoryMap.get(prompt.categoryId) ?? null) : null,
      tags: tagsByPrompt.get(prompt.id) ?? [],
      schema: null,
    }));

    return filterAndSortPrompts(hydrated, options);
  }

  async create(input: Partial<Prompt> & Pick<Prompt, "title">): Promise<PromptWithRelations> {
    const prompt = buildPrompt(input);
    const db = getDb();
    const sync = isCloudSyncEnabled();
    await db.transaction("rw", [db.prompts, db.syncOutbox], async () => {
      await db.prompts.add(prompt);
      if (sync) await db.syncOutbox.put(buildOutboxUpsertEntry("prompts", prompt));
    });
    if (sync) schedulePush();
    return hydratePrompt(prompt);
  }

  async update(id: string, input: Partial<Prompt>): Promise<PromptWithRelations> {
    const db = getDb();
    const existing = await db.prompts.get(id);
    if (!existing) {
      throw new Error("Prompt not found");
    }

    const updated: Prompt = {
      ...existing,
      ...input,
      id,
      updatedAt: nowIso(),
    };

    const sync = isCloudSyncEnabled();
    await db.transaction("rw", [db.prompts, db.syncOutbox], async () => {
      await db.prompts.put(updated);
      if (sync) await db.syncOutbox.put(buildOutboxUpsertEntry("prompts", updated));
    });
    if (sync) schedulePush();
    return hydratePrompt(updated);
  }

  async delete(id: string): Promise<void> {
    const db = getDb();
    const sync = isCloudSyncEnabled();
    await db.transaction(
      "rw",
      [db.prompts, db.promptTags, db.versions, db.results, db.syncOutbox],
      async () => {
        const [links, versions, results] = await Promise.all([
          db.promptTags.where("promptId").equals(id).primaryKeys(),
          db.versions.where("promptId").equals(id).primaryKeys(),
          db.results.where("promptId").equals(id).primaryKeys(),
        ]);

        await db.promptTags.bulkDelete(links);
        await db.versions.bulkDelete(versions);
        await db.results.bulkDelete(results);
        await db.prompts.delete(id);

        if (sync) {
          const now = Date.now();
          const outboxEntries = [
            ...links.map((linkId, idx) =>
              buildOutboxDeleteEntry("promptTags", linkId, now + idx * 0.001),
            ),
            ...versions.map((verId, idx) =>
              buildOutboxDeleteEntry("versions", verId, now + (links.length + idx) * 0.001),
            ),
            ...results.map((resId, idx) =>
              buildOutboxDeleteEntry(
                "results",
                resId,
                now + (links.length + versions.length + idx) * 0.001,
              ),
            ),
            buildOutboxDeleteEntry("prompts", id, now + 1),
          ];
          await db.syncOutbox.bulkPut(outboxEntries);
        }
      },
    );
    if (sync) schedulePush();
  }

  async duplicate(id: string): Promise<PromptWithRelations> {
    const source = await this.getById(id, true);
    if (!source) throw new Error("Prompt not found");

    let schemaId = source.schemaId;
    if (source.schema) {
      const cloned = await schemaRepository.clone(source.schema.id, `${source.schema.name} (副本)`);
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
    const db = getDb();
    const sync = isCloudSyncEnabled();
    await db.transaction("rw", [db.promptTags, db.syncOutbox], async () => {
      const oldLinks = await db.promptTags.where("promptId").equals(promptId).toArray();
      const oldIds = oldLinks.map((link) => link.id);
      const uniqueTagIds = Array.from(new Set(tagIds));
      const newLinks: PromptTag[] = uniqueTagIds.map((tagId) => ({
        id: generateId(),
        promptId,
        tagId,
      }));

      if (oldIds.length > 0) await db.promptTags.bulkDelete(oldIds);
      if (newLinks.length > 0) await db.promptTags.bulkAdd(newLinks);

      if (sync) {
        const now = Date.now();
        const outboxEntries = [
          ...oldIds.map((id, idx) => buildOutboxDeleteEntry("promptTags", id, now + idx * 0.001)),
          ...newLinks.map((link, idx) =>
            buildOutboxUpsertEntry("promptTags", link, now + (oldIds.length + idx) * 0.001),
          ),
        ];
        if (outboxEntries.length > 0) {
          await db.syncOutbox.bulkPut(outboxEntries);
        }
      }
    });
    if (sync) schedulePush();
  }
}

export class DexieCategoryRepository implements CategoryRepository {
  async getAll(): Promise<Category[]> {
    return getDb().categories.orderBy("name").toArray();
  }

  async create(name: string): Promise<Category> {
    const category = buildCategory(name);
    await getDb().categories.add(category);
    await recordOutboxUpsert("categories", category);
    return category;
  }

  async update(id: string, name: string): Promise<Category> {
    const db = getDb();
    const existing = await db.categories.get(id);
    if (!existing) throw new Error("Category not found");
    const updated = { ...existing, name };
    await db.categories.put(updated);
    await recordOutboxUpsert("categories", updated);
    return updated;
  }

  async delete(id: string): Promise<void> {
    const db = getDb();
    const sync = isCloudSyncEnabled();
    await db.transaction("rw", [db.categories, db.prompts, db.syncOutbox], async () => {
      const prompts = await db.prompts.where("categoryId").equals(id).toArray();
      const updatedPrompts = prompts.map((prompt) => ({ ...prompt, categoryId: null }));
      if (updatedPrompts.length > 0) {
        await db.prompts.bulkPut(updatedPrompts);
      }
      await db.categories.delete(id);

      if (sync) {
        const now = Date.now();
        await db.syncOutbox.bulkPut([
          ...updatedPrompts.map((prompt, idx) =>
            buildOutboxUpsertEntry("prompts", prompt, now + idx * 0.001),
          ),
          buildOutboxDeleteEntry("categories", id, now + 1),
        ]);
      }
    });
    if (sync) schedulePush();
  }

  async findOrCreate(name: string): Promise<Category> {
    const trimmed = requireCategoryName(name);
    const found = findCategoryByName(await getDb().categories.toArray(), trimmed);
    if (found) return found;
    return this.create(trimmed);
  }
}

export class DexieTagRepository implements TagRepository {
  async getAll(): Promise<Tag[]> {
    return getDb().tags.orderBy("name").toArray();
  }

  async getById(id: string): Promise<Tag | null> {
    const tag = await getDb().tags.get(id);
    return tag ?? null;
  }

  async create(name: string): Promise<Tag> {
    const tag = buildTag(name);
    await getDb().tags.add(tag);
    await recordOutboxUpsert("tags", tag);
    return tag;
  }

  async update(id: string, input: Partial<Pick<Tag, "name" | "style">>): Promise<Tag> {
    const db = getDb();
    const existing = await db.tags.get(id);
    if (!existing) {
      throw new Error("Tag not found");
    }

    const next = prepareTagUpdate(existing, input, await db.tags.toArray());
    await db.tags.put(next);
    await recordOutboxUpsert("tags", next);
    return next;
  }

  async delete(id: string): Promise<void> {
    const db = getDb();
    const sync = isCloudSyncEnabled();
    await db.transaction("rw", [db.tags, db.promptTags, db.syncOutbox], async () => {
      const linkIds = await db.promptTags.where("tagId").equals(id).primaryKeys();
      if (linkIds.length > 0) await db.promptTags.bulkDelete(linkIds);
      await db.tags.delete(id);

      if (sync) {
        const now = Date.now();
        await db.syncOutbox.bulkPut([
          ...linkIds.map((linkId, idx) =>
            buildOutboxDeleteEntry("promptTags", linkId, now + idx * 0.001),
          ),
          buildOutboxDeleteEntry("tags", id, now + 1),
        ]);
      }
    });
    if (sync) schedulePush();
  }

  async findOrCreate(names: string[]): Promise<Tag[]> {
    const db = getDb();
    const existing = await db.tags.toArray();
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

export class DexieVersionRepository implements VersionRepository {
  async getByPromptId(promptId: string): Promise<PromptVersion[]> {
    return getDb().versions.where("promptId").equals(promptId).reverse().sortBy("createdAt");
  }

  async create(input: Omit<PromptVersion, "id" | "createdAt">): Promise<PromptVersion> {
    const version = buildVersion(input);
    await getDb().versions.add(version);
    await recordOutboxUpsert("versions", version);
    return version;
  }

  async getById(id: string): Promise<PromptVersion | null> {
    return (await getDb().versions.get(id)) ?? null;
  }

  async delete(id: string): Promise<void> {
    const db = getDb();
    const version = await db.versions.get(id);
    if (!version) return;

    const sync = isCloudSyncEnabled();
    await db.transaction("rw", [db.prompts, db.versions, db.syncOutbox], async () => {
      const prompt = await db.prompts.get(version.promptId);
      let updatedPrompt: Prompt | null = null;
      if (prompt?.currentVersionId === id) {
        updatedPrompt = { ...prompt, currentVersionId: null };
        await db.prompts.put(updatedPrompt);
      }
      await db.versions.delete(id);

      if (sync) {
        const now = Date.now();
        const entries = [buildOutboxDeleteEntry("versions", id, now + 1)];
        if (updatedPrompt) {
          entries.unshift(buildOutboxUpsertEntry("prompts", updatedPrompt, now));
        }
        await db.syncOutbox.bulkPut(entries);
      }
    });
    if (sync) schedulePush();
  }
}

export class DexieResultRepository implements ResultRepository {
  async getByPromptId(promptId: string): Promise<PromptResult[]> {
    return getDb().results.where("promptId").equals(promptId).reverse().sortBy("createdAt");
  }

  async create(input: Omit<PromptResult, "id" | "createdAt">): Promise<PromptResult> {
    const result = buildResult(input);
    await getDb().results.add(result);
    await recordOutboxUpsert("results", result);
    return result;
  }

  async delete(id: string): Promise<void> {
    await getDb().results.delete(id);
    await recordOutboxDelete("results", id);
  }

  async getCoverImageUrls(promptIds: string[]): Promise<Record<string, string[]>> {
    if (promptIds.length === 0) return {};

    const rows = await getDb().results.where("promptId").anyOf(promptIds).toArray();
    rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return coversFromResults(rows);
  }
}

export class DexieSchemaRepository implements SchemaRepository {
  async getById(id: string): Promise<VariableSchema | null> {
    return (await getDb().variableSchemas.get(id)) ?? null;
  }

  async getAll(): Promise<VariableSchema[]> {
    return getDb().variableSchemas.orderBy("updatedAt").reverse().toArray();
  }

  async getTemplates(): Promise<VariableSchema[]> {
    const all = await this.getAll();
    return all.filter((schema) => schema.isTemplate);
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
    await getDb().variableSchemas.add(schema);
    await recordOutboxUpsert("variableSchemas", schema);
    return schema;
  }

  async update(
    id: string,
    input: Partial<Pick<VariableSchema, "name" | "fields" | "isTemplate">>,
  ): Promise<VariableSchema> {
    const db = getDb();
    const existing = await db.variableSchemas.get(id);
    if (!existing) throw new Error("Schema not found");
    const updated = { ...existing, ...input, updatedAt: nowIso() };
    await db.variableSchemas.put(updated);
    await recordOutboxUpsert("variableSchemas", updated);
    return updated;
  }

  async delete(id: string): Promise<void> {
    await getDb().variableSchemas.delete(id);
    await recordOutboxDelete("variableSchemas", id);
  }

  async clone(id: string, name?: string): Promise<VariableSchema> {
    const existing = await getDb().variableSchemas.get(id);
    if (!existing) throw new Error("Schema not found");
    return this.create({
      name: name ?? `${existing.name} (副本)`,
      fields: structuredClone(existing.fields),
      isTemplate: existing.isTemplate,
    });
  }
}

export class DexieImportExportRepository implements ImportExportRepository {
  async exportAll(includePrivate: boolean): Promise<ExportBundle> {
    const db = getDb();
    const prompts = includePrivate
      ? await db.prompts.toArray()
      : (await db.prompts.toArray()).filter((prompt) => !prompt.isPrivate);

    return this.exportPrompts(
      prompts.map((prompt) => prompt.id),
      includePrivate,
    );
  }

  async exportPrompts(promptIds: string[], includePrivate: boolean): Promise<ExportBundle> {
    const db = getDb();
    const allPrompts = await db.prompts.bulkGet(promptIds);
    const prompts = allPrompts.filter(Boolean).filter((prompt) => includePrivate || !prompt!.isPrivate) as Prompt[];

    const promptIdSet = new Set(prompts.map((prompt) => prompt.id));
    const [categories, tags, promptTags, variableSchemas, versions, results] = await Promise.all([
      db.categories.toArray(),
      db.tags.toArray(),
      db.promptTags.toArray(),
      db.variableSchemas.toArray(),
      db.versions.toArray(),
      db.results.toArray(),
    ]);

    return {
      version: 2,
      exportedAt: nowIso(),
      prompts,
      categories,
      tags,
      promptTags: promptTags.filter((item) => promptIdSet.has(item.promptId)),
      variableSchemas,
      versions: versions.filter((item) => promptIdSet.has(item.promptId)),
      results: results.filter((item) => promptIdSet.has(item.promptId)),
    };
  }

  async importBundle(
    bundle: ExportBundle,
    strategy: ImportConflictStrategy,
    options?: { skipOutbox?: boolean },
  ): Promise<{ imported: number; skipped: number }> {
    const db = getDb();
    const sync = !options?.skipOutbox && isCloudSyncEnabled();
    let imported = 0;
    let skipped = 0;

    await db.transaction(
      "rw",
      [
        db.prompts,
        db.categories,
        db.tags,
        db.promptTags,
        db.variableSchemas,
        db.versions,
        db.results,
        db.syncOutbox,
      ],
      async () => {
        const outboxEntries: SyncOutboxEntry[] = [];
        const now = Date.now();
        let seq = 0;

        const upsert = async <T extends { id: string }>(
          table: Table<T, string>,
          collection: SyncCollection,
          item: T,
        ) => {
          const existing = await table.get(item.id);
          if (existing && strategy === "skip") {
            skipped += 1;
            return;
          }

          if (existing && strategy === "rename") {
            const renamed = { ...item, id: generateId() };
            await table.add(renamed);
            if (sync) {
              outboxEntries.push(buildOutboxUpsertEntry(collection, renamed, now + seq * 0.001));
              seq += 1;
            }
            imported += 1;
            return;
          }

          await table.put(item);
          if (sync) {
            outboxEntries.push(buildOutboxUpsertEntry(collection, item, now + seq * 0.001));
            seq += 1;
          }
          imported += 1;
        };

        for (const category of bundle.categories) {
          await upsert(db.categories, "categories", sanitizeLocalItem("categories", category));
        }
        for (const tag of bundle.tags) {
          await upsert(
            db.tags,
            "tags",
            sanitizeLocalItem("tags", { ...tag, name: flattenTagName(tag.name) }),
          );
        }
        for (const schema of bundle.variableSchemas) {
          await upsert(
            db.variableSchemas,
            "variableSchemas",
            sanitizeLocalItem("variableSchemas", schema),
          );
        }
        for (const prompt of bundle.prompts) {
          await upsert(db.prompts, "prompts", sanitizeLocalItem("prompts", prompt));
        }
        for (const promptTag of bundle.promptTags) {
          await upsert(db.promptTags, "promptTags", sanitizeLocalItem("promptTags", promptTag));
        }
        for (const version of bundle.versions) {
          await upsert(db.versions, "versions", sanitizeLocalItem("versions", version));
        }
        for (const result of bundle.results) {
          await upsert(db.results, "results", sanitizeLocalItem("results", result));
        }

        if (sync && outboxEntries.length > 0) {
          await db.syncOutbox.bulkPut(outboxEntries);
        }
      },
    );

    if (sync && imported > 0) {
      schedulePush();
    }

    return { imported, skipped };
  }
}

export const promptRepository = new DexiePromptRepository();
export const categoryRepository = new DexieCategoryRepository();
export const tagRepository = new DexieTagRepository();
export const versionRepository = new DexieVersionRepository();
export const resultRepository = new DexieResultRepository();
export const schemaRepository = new DexieSchemaRepository();
export const importExportRepository = new DexieImportExportRepository();
