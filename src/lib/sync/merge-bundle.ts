import type { ExportBundle } from "@/types";

function entityTime(item: { updatedAt?: string; createdAt?: string }): string {
  return item.updatedAt ?? item.createdAt ?? "";
}

function mergeById<T extends { id: string; updatedAt?: string; createdAt?: string }>(
  local: T[],
  remote: T[],
): T[] {
  const map = new Map<string, T>();
  for (const item of remote) map.set(item.id, item);
  for (const item of local) {
    const existing = map.get(item.id);
    if (!existing || entityTime(item) >= entityTime(existing)) {
      map.set(item.id, item);
    }
  }
  return [...map.values()];
}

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

/** Cloud as base; local wins on same id when newer or equal. */
export function mergeExportBundles(local: ExportBundle, remote: ExportBundle): ExportBundle {
  return {
    version: 2,
    exportedAt: new Date().toISOString(),
    prompts: mergeById(local.prompts, remote.prompts),
    categories: mergeById(local.categories, remote.categories),
    tags: mergeById(local.tags, remote.tags),
    promptTags: mergeById(local.promptTags, remote.promptTags),
    variableSchemas: mergeById(local.variableSchemas, remote.variableSchemas),
    versions: mergeById(local.versions, remote.versions),
    results: mergeById(local.results, remote.results),
  };
}

/** ignore_local = use cloud only; sync_local = push/merge local onto cloud. */
export type CloudBootstrapChoice = "ignore_local" | "sync_local";

export function resolveBootstrapBundle(
  local: ExportBundle,
  remote: ExportBundle | null,
  choice: CloudBootstrapChoice,
): ExportBundle {
  if (!remote || !bundleHasData(remote)) return local;
  if (!bundleHasData(local)) return remote;
  if (choice === "ignore_local") return remote;
  return mergeExportBundles(local, remote);
}
