import { schemaRepository } from "@/lib/repositories";
import { createDefaultField } from "@/lib/variables/parser";
import type { VariableFieldDefinition, VariableSchema } from "@/types";

export const DEFAULT_GLOBAL_TEMPLATE_NAME = "用户变量";

/** Sentinel for prompt-local fields not yet assigned to a global schema group. */
export const LOCAL_FIELD_SCHEMA_ID = "__local__";

export interface GlobalFieldLocation {
  schema: VariableSchema;
  definition: VariableFieldDefinition;
}

function findGlobalFieldInTemplates(
  key: string,
  templates: VariableSchema[],
): GlobalFieldLocation | null {
  for (const schema of templates) {
    if (key in schema.fields) {
      return {
        schema,
        definition: schema.fields[key],
      };
    }
  }
  return null;
}

export async function findGlobalField(key: string): Promise<GlobalFieldLocation | null> {
  const templates = await schemaRepository.getTemplates();
  return findGlobalFieldInTemplates(key, templates);
}

export async function resolveFieldDefinition(key: string): Promise<VariableFieldDefinition> {
  const global = await findGlobalField(key);
  if (global) return structuredClone(global.definition);
  return createDefaultField(key);
}

export async function resolveFieldsForKeys(keys: string[]): Promise<Record<string, VariableFieldDefinition>> {
  const fields: Record<string, VariableFieldDefinition> = {};
  if (keys.length === 0) return fields;

  const templates = await schemaRepository.getTemplates();
  for (const key of keys) {
    const global = findGlobalFieldInTemplates(key, templates);
    fields[key] = global ? structuredClone(global.definition) : createDefaultField(key);
  }
  return fields;
}

export async function getOrCreateDefaultTemplate(): Promise<VariableSchema> {
  const templates = await schemaRepository.getTemplates();
  const existing = templates.find((schema) => schema.name === DEFAULT_GLOBAL_TEMPLATE_NAME);
  if (existing) return existing;

  return schemaRepository.create({
    name: DEFAULT_GLOBAL_TEMPLATE_NAME,
    fields: {},
    isTemplate: true,
  });
}

export async function saveGlobalFieldDefinition(
  key: string,
  definition: VariableFieldDefinition,
  options?: { targetSchemaId?: string },
): Promise<VariableSchema> {
  const existing = await findGlobalField(key);

  let target: VariableSchema;
  if (options?.targetSchemaId) {
    const schema = await schemaRepository.getById(options.targetSchemaId);
    if (!schema) throw new Error("Schema not found");
    target = schema;
  } else if (existing) {
    target = existing.schema;
  } else {
    target = await getOrCreateDefaultTemplate();
  }

  if (existing && existing.schema.id !== target.id) {
    const oldFields = { ...existing.schema.fields };
    delete oldFields[key];
    await schemaRepository.update(existing.schema.id, { fields: oldFields, isTemplate: true });
  }

  return schemaRepository.update(target.id, {
    fields: { ...target.fields, [key]: definition },
    isTemplate: true,
  });
}

export async function moveGlobalFieldToSchema(
  key: string,
  targetSchemaId: string,
): Promise<VariableSchema> {
  const existing = await findGlobalField(key);
  if (!existing) throw new Error(`Field "${key}" not found`);
  if (existing.schema.id === targetSchemaId) return existing.schema;

  return saveGlobalFieldDefinition(key, existing.definition, { targetSchemaId });
}

export async function findCrossTemplateKeyConflicts(
  fields: Record<string, VariableFieldDefinition>,
  excludeSchemaId?: string,
): Promise<Array<{ key: string; schemaName: string }>> {
  const templates = await schemaRepository.getTemplates();
  const conflicts: Array<{ key: string; schemaName: string }> = [];

  for (const key of Object.keys(fields)) {
    for (const schema of templates) {
      if (schema.id === excludeSchemaId) continue;
      if (key in schema.fields) {
        conflicts.push({ key, schemaName: schema.name });
        break;
      }
    }
  }

  return conflicts;
}

/** Persist non-global field defs onto the prompt's own schema (not a shared template). */
export async function persistLocalFieldsForPrompt(options: {
  promptTitle: string;
  schemaId: string | null;
  existingSchema: VariableSchema | null | undefined;
  variableKeys: string[];
  draftFields: Record<string, VariableFieldDefinition>;
}): Promise<string | null> {
  const {
    promptTitle,
    schemaId,
    existingSchema,
    variableKeys,
    draftFields,
  } = options;

  const templates = await schemaRepository.getTemplates();
  const globalKeys = new Set<string>();
  for (const template of templates) {
    for (const key of Object.keys(template.fields)) {
      globalKeys.add(key);
    }
  }

  const localFields: Record<string, VariableFieldDefinition> = {};
  for (const key of variableKeys) {
    if (globalKeys.has(key)) continue;
    const definition = draftFields[key];
    if (definition) localFields[key] = definition;
  }

  const ownsLocalSchema = Boolean(existingSchema && !existingSchema.isTemplate);
  if (!ownsLocalSchema && Object.keys(localFields).length === 0) {
    return schemaId;
  }

  if (ownsLocalSchema && existingSchema) {
    await schemaRepository.update(existingSchema.id, { fields: localFields });
    return existingSchema.id;
  }

  const schema = await schemaRepository.create({
    name: `${promptTitle || "Prompt"} Schema`,
    fields: localFields,
  });
  return schema.id;
}
