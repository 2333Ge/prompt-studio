import {
  categoryRepository as dexieCategoryRepository,
  importExportRepository as dexieImportExportRepository,
  promptRepository as dexiePromptRepository,
  resultRepository as dexieResultRepository,
  schemaRepository as dexieSchemaRepository,
  tagRepository as dexieTagRepository,
  versionRepository as dexieVersionRepository,
} from "./dexie-repositories";
import type {
  CategoryRepository,
  ImportExportRepository,
  PromptRepository,
  ResultRepository,
  SchemaRepository,
  TagRepository,
  VersionRepository,
} from "./interfaces";

export type DataSourceMode = "local" | "cloud";

let mode: DataSourceMode = "local";

export function getDataSourceMode(): DataSourceMode {
  return mode;
}

export function setDataSourceMode(next: DataSourceMode) {
  mode = next;
}

// Local-first: all UI reads and writes always go straight to IndexedDB (Dexie).
// Cloud mode runs incremental background sync via src/lib/sync/engine.ts.
export const promptRepository: PromptRepository = dexiePromptRepository;
export const categoryRepository: CategoryRepository = dexieCategoryRepository;
export const tagRepository: TagRepository = dexieTagRepository;
export const versionRepository: VersionRepository = dexieVersionRepository;
export const resultRepository: ResultRepository = dexieResultRepository;
export const schemaRepository: SchemaRepository = dexieSchemaRepository;
export const importExportRepository: ImportExportRepository = dexieImportExportRepository;
