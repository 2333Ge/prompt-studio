import {
  categoryRepository as dexieCategoryRepository,
  importExportRepository as dexieImportExportRepository,
  promptRepository as dexiePromptRepository,
  resultRepository as dexieResultRepository,
  schemaRepository as dexieSchemaRepository,
  tagRepository as dexieTagRepository,
  versionRepository as dexieVersionRepository,
} from "./dexie-repositories";
import {
  memoryCategoryRepository,
  memoryImportExportRepository,
  memoryPromptRepository,
  memoryResultRepository,
  memorySchemaRepository,
  memoryTagRepository,
  memoryVersionRepository,
} from "./memory-repositories";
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

const dexie = {
  prompt: dexiePromptRepository,
  category: dexieCategoryRepository,
  tag: dexieTagRepository,
  version: dexieVersionRepository,
  result: dexieResultRepository,
  schema: dexieSchemaRepository,
  importExport: dexieImportExportRepository,
};

const memory = {
  prompt: memoryPromptRepository,
  category: memoryCategoryRepository,
  tag: memoryTagRepository,
  version: memoryVersionRepository,
  result: memoryResultRepository,
  schema: memorySchemaRepository,
  importExport: memoryImportExportRepository,
};

function active() {
  return mode === "cloud" ? memory : dexie;
}

export function getDataSourceMode(): DataSourceMode {
  return mode;
}

export function setDataSourceMode(next: DataSourceMode) {
  mode = next;
}

function createProxy<T extends object>(pick: (repos: typeof dexie) => T): T {
  return new Proxy({} as T, {
    get(_target, prop, receiver) {
      const repo = pick(active());
      const value = Reflect.get(repo, prop, receiver);
      return typeof value === "function" ? value.bind(repo) : value;
    },
  });
}

export const promptRepository = createProxy((repos) => repos.prompt as PromptRepository);
export const categoryRepository = createProxy((repos) => repos.category as CategoryRepository);
export const tagRepository = createProxy((repos) => repos.tag as TagRepository);
export const versionRepository = createProxy((repos) => repos.version as VersionRepository);
export const resultRepository = createProxy((repos) => repos.result as ResultRepository);
export const schemaRepository = createProxy((repos) => repos.schema as SchemaRepository);
export const importExportRepository = createProxy(
  (repos) => repos.importExport as ImportExportRepository,
);
