"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  categoryRepository,
  promptRepository,
  tagRepository,
  versionRepository,
} from "@/lib/repositories";
import { usePromptEditorStore } from "@/lib/stores/prompt-editor-store";
import { useUIStore } from "@/lib/stores";
import { toast } from "sonner";
import { copyToClipboard, deepEqual } from "@/lib/utils";
import {
  fillTemplate,
  parseVariables,
  pickVariableValues,
  buildVariablePlaceholder,
} from "@/lib/variables/parser";
import {
  persistLocalFieldsForPrompt,
  resolveFieldsForKeys,
} from "@/lib/variables/global-field-registry";
import type { Category, Tag, VariableFieldDefinition } from "@/types";
import { usePrompt } from "./use-prompts";
import { useUnsavedChanges } from "./use-unsaved-changes";

function relevantVariableValues(
  keys: string[],
  values: Record<string, unknown>,
  fields: Record<string, VariableFieldDefinition>,
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const key of keys) {
    result[key] = key in values ? values[key] : (fields[key]?.default ?? "");
  }
  return result;
}

function fieldsForKeys(
  keys: string[],
  schemaFields: Record<string, VariableFieldDefinition> | null | undefined,
  resolved: Record<string, VariableFieldDefinition>,
): Record<string, VariableFieldDefinition> {
  const fields: Record<string, VariableFieldDefinition> = {};
  for (const key of keys) {
    fields[key] = schemaFields?.[key] ?? resolved[key];
  }
  return fields;
}

function initialVariableValues(
  content: string,
  saved: Record<string, unknown> | undefined,
  schemaFields: Record<string, VariableFieldDefinition> | null | undefined,
): Record<string, unknown> {
  const values = pickVariableValues(content, saved);
  for (const key of parseVariables(content)) {
    if (key in values) continue;
    const fallback = schemaFields?.[key]?.default;
    if (fallback !== undefined) values[key] = fallback;
  }
  return values;
}

export function usePromptEditor(promptId: string) {
  const router = useRouter();
  const { prompt, loading, refresh } = usePrompt(promptId);

  const variableValues = useUIStore((state) => state.variableValues);
  const setVariableValues = useUIStore((state) => state.setVariableValues);
  const mergeVariableValues = useUIStore((state) => state.mergeVariableValues);

  const editor = usePromptEditorStore();
  const {
    title,
    content,
    notes,
    categoryId,
    newCategoryName,
    selectedTagIds,
    newTagNames,
    isFavorite,
    isPrivate,
    draftFields,
    baselineFields,
    editorKey,
    versionDialogOpen,
    versionNote,
    previewOpen,
    insertVariableOpen,
    insertPromptOpen,
    initializeFromPrompt,
    setTitle,
    setContent,
    setNotes,
    setCategoryId,
    setNewCategoryName,
    setSelectedTagIds,
    setNewTagNames,
    toggleFavorite,
    togglePrivate,
    setDraftFields,
    setBaselineFields,
    bumpEditorKey,
    setVersionDialogOpen,
    setVersionNote,
    setPreviewOpen,
    setInsertVariableOpen,
    setInsertPromptOpen,
    reset,
  } = editor;

  const [categories, setCategories] = useState<Category[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [baselineVariableValues, setBaselineVariableValues] = useState<Record<string, unknown>>({});

  const loadedFieldsKey = useRef<string | null>(null);
  const prevParsedVariablesRef = useRef<string[]>([]);
  const initializedPromptId = useRef<string | null>(null);

  useEffect(() => {
    void Promise.all([categoryRepository.getAll(), tagRepository.getAll()]).then(([cats, tagList]) => {
      setCategories(cats);
      setTags(tagList);
    });
  }, []);

  useEffect(() => {
    if (!prompt) return;

    if (initializedPromptId.current !== prompt.id) {
      const values = initialVariableValues(
        prompt.content,
        prompt.variableValues,
        prompt.schema?.fields,
      );
      initializeFromPrompt(prompt);
      setVariableValues(values);
      setBaselineVariableValues(values);
      prevParsedVariablesRef.current = [];
      loadedFieldsKey.current = null;
      initializedPromptId.current = prompt.id;
    }
  }, [prompt, initializeFromPrompt, setVariableValues]);

  useEffect(() => {
    return () => reset();
  }, [reset]);

  const parsedVariables = useMemo(() => parseVariables(content), [content]);
  const variableKey = useMemo(() => parsedVariables.join("\0"), [parsedVariables]);

  useEffect(() => {
    if (!prompt) return;

    const isInitialLoad = loadedFieldsKey.current !== prompt.id;
    const prevSet = new Set(prevParsedVariablesRef.current);
    const newlyAdded = parsedVariables.filter((name) => !prevSet.has(name));
    const isInitialHydration = prevParsedVariablesRef.current.length === 0;
    prevParsedVariablesRef.current = parsedVariables;

    if (!isInitialLoad && newlyAdded.length === 0) return;

    let cancelled = false;
    void (async () => {
      const keysToResolve = isInitialLoad
        ? Array.from(new Set([...parseVariables(prompt.content), ...parsedVariables]))
        : newlyAdded;
      const resolved =
        keysToResolve.length > 0 ? await resolveFieldsForKeys(keysToResolve) : {};
      if (cancelled) return;

      const schemaFields = prompt.schema?.fields;
      if (isInitialLoad) {
        const promptKeys = parseVariables(prompt.content);
        const initialFields = fieldsForKeys(promptKeys, schemaFields, resolved);
        setBaselineFields(initialFields);
        setDraftFields((current) => {
          const next = { ...initialFields, ...current };
          for (const name of parsedVariables) {
            if (!(name in next)) {
              next[name] = schemaFields?.[name] ?? resolved[name];
            }
          }
          return next;
        });
        loadedFieldsKey.current = prompt.id;
      } else if (newlyAdded.length > 0) {
        setDraftFields((current) => {
          const next = { ...current };
          let changed = false;
          for (const name of newlyAdded) {
            if (!(name in next)) {
              next[name] = schemaFields?.[name] ?? resolved[name];
              changed = true;
            }
          }
          return changed ? next : current;
        });
      }

      if (newlyAdded.length > 0) {
        const currentValues = useUIStore.getState().variableValues;
        const defaults: Record<string, unknown> = {};
        for (const name of newlyAdded) {
          // 只补缺失键，绝不覆盖已有/已保存的值
          if (name in currentValues) continue;
          defaults[name] =
            schemaFields?.[name]?.default ??
            resolved[name]?.default ??
            "";
        }
        if (Object.keys(defaults).length > 0) {
          if (isInitialHydration) {
            setBaselineVariableValues((prev) => ({ ...prev, ...defaults }));
          }
          mergeVariableValues(defaults);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    prompt,
    parsedVariables,
    variableKey,
    mergeVariableValues,
    setBaselineFields,
    setDraftFields,
  ]);

  useEffect(() => {
    setVariableValues((current) => {
      const next = pickVariableValues(content, current);
      if (
        Object.keys(next).length === Object.keys(current).length &&
        Object.keys(next).every((key) => Object.is(next[key], current[key]))
      ) {
        return current;
      }
      return next;
    });
  }, [content, setVariableValues]);

  const filledContent = useMemo(
    () => fillTemplate(content, variableValues, draftFields),
    [content, variableValues, draftFields],
  );

  const fieldsReady = useMemo(() => {
    if (!prompt) return false;
    return parseVariables(content).every((key) => key in baselineFields);
  }, [prompt, content, baselineFields]);

  const isDirty = useMemo(() => {
    if (!prompt) return false;

    const savedTagIds = prompt.tags
      .map((tag) => tag.id)
      .sort()
      .join(",");
    const currentTagIds = [...selectedTagIds].sort().join(",");

    if (title !== prompt.title) return true;
    if (content !== prompt.content) return true;
    if (notes !== prompt.notes) return true;
    if (categoryId !== prompt.categoryId) return true;
    if (newCategoryName) return true;
    if (isFavorite !== prompt.isFavorite) return true;
    if (isPrivate !== prompt.isPrivate) return true;
    if (currentTagIds !== savedTagIds) return true;
    if (newTagNames.length > 0) return true;
    if (fieldsReady && !deepEqual(draftFields, baselineFields)) return true;

    const keys = parseVariables(content);
    if (
      !deepEqual(
        relevantVariableValues(keys, variableValues, draftFields),
        relevantVariableValues(keys, baselineVariableValues, baselineFields),
      )
    ) {
      return true;
    }

    return false;
  }, [
    prompt,
    title,
    content,
    notes,
    categoryId,
    newCategoryName,
    isFavorite,
    isPrivate,
    selectedTagIds,
    newTagNames,
    draftFields,
    baselineFields,
    fieldsReady,
    variableValues,
    baselineVariableValues,
  ]);

  const unsavedChanges = useUnsavedChanges(isDirty);
  const [saving, setSaving] = useState(false);
  const [savingVersion, setSavingVersion] = useState(false);
  const [duplicating, setDuplicating] = useState(false);

  const handleSavePrompt = useCallback(async (overrideContent?: string) => {
    if (!prompt || saving) return;
    const finalContent = overrideContent ?? content;
    if (overrideContent !== undefined && overrideContent !== content) {
      setContent(overrideContent);
    }
    setSaving(true);
    try {
      let finalCategoryId = categoryId;
      if (newCategoryName) {
        const category = await categoryRepository.findOrCreate(newCategoryName);
        finalCategoryId = category.id;
        setCategories(await categoryRepository.getAll());
        setNewCategoryName(null);
        setCategoryId(category.id);
      }

      const savedVariableValues = pickVariableValues(finalContent, variableValues);
      const schemaId = await persistLocalFieldsForPrompt({
        promptTitle: title,
        schemaId: prompt.schemaId,
        existingSchema: prompt.schema,
        variableKeys: parseVariables(finalContent),
        draftFields,
      });

      await promptRepository.update(prompt.id, {
        title,
        content: finalContent,
        notes,
        categoryId: finalCategoryId,
        isFavorite,
        isPrivate,
        schemaId,
        variableValues: savedVariableValues,
      });

      const existingTags = tags.filter((tag) => selectedTagIds.includes(tag.id));
      const allTags = await tagRepository.findOrCreate([
        ...existingTags.map((tag) => tag.name),
        ...newTagNames,
      ]);
      await promptRepository.setTags(
        prompt.id,
        allTags.map((tag) => tag.id),
      );
      setTags(await tagRepository.getAll());
      setSelectedTagIds(allTags.map((tag) => tag.id));
      setNewTagNames([]);
      setVariableValues(savedVariableValues);
      setBaselineVariableValues(savedVariableValues);
      setBaselineFields(draftFields);
      toast.success("已保存");
      await refresh();
    } finally {
      setSaving(false);
    }
  }, [
    prompt,
    saving,
    categoryId,
    newCategoryName,
    title,
    content,
    notes,
    isFavorite,
    isPrivate,
    variableValues,
    draftFields,
    tags,
    selectedTagIds,
    newTagNames,
    setContent,
    setNewCategoryName,
    setCategoryId,
    setSelectedTagIds,
    setNewTagNames,
    setVariableValues,
    setBaselineFields,
    refresh,
  ]);

  const handleSaveVersion = useCallback(async (overrideContent?: string) => {
    if (!prompt || savingVersion) return;
    const finalContent = overrideContent ?? content;
    if (overrideContent !== undefined && overrideContent !== content) {
      setContent(overrideContent);
    }
    setSavingVersion(true);
    try {
      const version = await versionRepository.create({
        promptId: prompt.id,
        content: finalContent,
        note: versionNote,
      });
      await promptRepository.update(prompt.id, {
        content: finalContent,
        currentVersionId: version.id,
      });
      setVersionDialogOpen(false);
      setVersionNote("");
      await refresh();
    } finally {
      setSavingVersion(false);
    }
  }, [
    prompt,
    savingVersion,
    content,
    versionNote,
    setContent,
    setVersionDialogOpen,
    setVersionNote,
    refresh,
  ]);

  const handleCopy = useCallback(
    async (text: string) => {
      if (!prompt) return;
      await copyToClipboard(text);
      toast.success("已复制");
    },
    [prompt],
  );

  const handleDuplicate = useCallback(async () => {
    if (!prompt || duplicating) return;
    setDuplicating(true);
    try {
      const duplicate = await promptRepository.duplicate(prompt.id);
      router.push(`/prompts/${duplicate.id}`);
    } finally {
      setDuplicating(false);
    }
  }, [prompt, duplicating, router]);

  const handleDuplicateWithGuard = useCallback(() => {
    unsavedChanges.guardAction(() => void handleDuplicate());
  }, [unsavedChanges, handleDuplicate]);

  const handleInsertVariable = useCallback(
    (key: string, definition: VariableFieldDefinition, insertText: (text: string) => void) => {
      insertText(buildVariablePlaceholder(key));
      setDraftFields((current) => ({
        ...current,
        [key]: definition,
      }));
      mergeVariableValues({ [key]: definition.default ?? "" });
    },
    [setDraftFields, mergeVariableValues],
  );

  const handleGlobalFieldSaved = useCallback(
    (fieldName: string, definition: VariableFieldDefinition) => {
      setBaselineFields((current) => ({ ...current, [fieldName]: definition }));
      toast.success("全局变量已保存");
    },
    [setBaselineFields],
  );

  const handleRollback = useCallback(
    (rolledBackContent: string) => {
      setContent(rolledBackContent);
      bumpEditorKey();
      void refresh();
    },
    [setContent, bumpEditorKey, refresh],
  );

  return {
    prompt,
    loading,
    categories,
    tags,
    filledContent,
    variableKey,
    unsavedChanges,
    title,
    content,
    notes,
    categoryId,
    newCategoryName,
    selectedTagIds,
    newTagNames,
    isFavorite,
    isPrivate,
    draftFields,
    editorKey,
    versionDialogOpen,
    versionNote,
    previewOpen,
    insertVariableOpen,
    insertPromptOpen,
    setTitle,
    setContent,
    setNotes,
    setCategoryId,
    setNewCategoryName,
    setSelectedTagIds,
    setNewTagNames,
    toggleFavorite,
    togglePrivate,
    setDraftFields,
    setVersionDialogOpen,
    setVersionNote,
    setPreviewOpen,
    setInsertVariableOpen,
    setInsertPromptOpen,
    handleSavePrompt,
    handleSaveVersion,
    handleCopy,
    handleDuplicateWithGuard,
    handleInsertVariable,
    handleGlobalFieldSaved,
    handleRollback,
    saving,
    savingVersion,
    duplicating,
    router,
  };
}
