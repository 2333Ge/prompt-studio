import type {
  Category,
  ExportBundle,
  Prompt,
  PromptResult,
  PromptTag,
  PromptVersion,
  Tag,
  VariableSchema,
} from "@/types";

export type MemoryTables = {
  prompts: Map<string, Prompt>;
  categories: Map<string, Category>;
  tags: Map<string, Tag>;
  promptTags: Map<string, PromptTag>;
  variableSchemas: Map<string, VariableSchema>;
  versions: Map<string, PromptVersion>;
  results: Map<string, PromptResult>;
};

function emptyTables(): MemoryTables {
  return {
    prompts: new Map(),
    categories: new Map(),
    tags: new Map(),
    promptTags: new Map(),
    variableSchemas: new Map(),
    versions: new Map(),
    results: new Map(),
  };
}

let tables = emptyTables();
let persistHandler: (() => void) | null = null;
let persistTimer: ReturnType<typeof setTimeout> | null = null;

export function setMemoryPersistHandler(handler: (() => void) | null) {
  persistHandler = handler;
}

export function resetMemoryTables(bundle?: ExportBundle) {
  tables = emptyTables();
  if (bundle) loadMemoryFromBundle(bundle);
}

export function loadMemoryFromBundle(bundle: ExportBundle) {
  tables = emptyTables();
  for (const item of bundle.prompts) tables.prompts.set(item.id, item);
  for (const item of bundle.categories) tables.categories.set(item.id, item);
  for (const item of bundle.tags) tables.tags.set(item.id, item);
  for (const item of bundle.promptTags) tables.promptTags.set(item.id, item);
  for (const item of bundle.variableSchemas) tables.variableSchemas.set(item.id, item);
  for (const item of bundle.versions) tables.versions.set(item.id, item);
  for (const item of bundle.results) tables.results.set(item.id, item);
}

export function memoryToBundle(): ExportBundle {
  return {
    version: 2,
    exportedAt: new Date().toISOString(),
    prompts: [...tables.prompts.values()],
    categories: [...tables.categories.values()],
    tags: [...tables.tags.values()],
    promptTags: [...tables.promptTags.values()],
    variableSchemas: [...tables.variableSchemas.values()],
    versions: [...tables.versions.values()],
    results: [...tables.results.values()],
  };
}

export function getMemoryTables(): MemoryTables {
  return tables;
}

export function scheduleMemoryPersist() {
  if (!persistHandler) return;
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    persistHandler?.();
  }, 400);
}

export async function flushMemoryPersist() {
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  if (persistHandler) {
    await Promise.resolve(persistHandler());
  }
}
