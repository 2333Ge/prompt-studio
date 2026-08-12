import type { ExportBundle } from "@/types";

export function emptyExportBundle(): ExportBundle {
  return {
    version: 2,
    exportedAt: new Date().toISOString(),
    prompts: [],
    categories: [],
    tags: [],
    promptTags: [],
    variableSchemas: [],
    versions: [],
    results: [],
  };
}

export function bundleHasData(bundle: ExportBundle): boolean {
  return (
    bundle.prompts.length > 0 ||
    bundle.categories.length > 0 ||
    bundle.tags.length > 0 ||
    bundle.variableSchemas.length > 0 ||
    bundle.versions.length > 0 ||
    bundle.results.length > 0
  );
}

export function isExportBundle(value: unknown): value is ExportBundle {
  if (!value || typeof value !== "object") return false;
  const bundle = value as Record<string, unknown>;
  return (
    typeof bundle.version === "number" &&
    typeof bundle.exportedAt === "string" &&
    Array.isArray(bundle.prompts) &&
    Array.isArray(bundle.categories) &&
    Array.isArray(bundle.tags) &&
    Array.isArray(bundle.promptTags) &&
    Array.isArray(bundle.variableSchemas) &&
    Array.isArray(bundle.versions) &&
    Array.isArray(bundle.results)
  );
}
