"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmPopover } from "@/components/ui/confirm-popover";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { CategoryListSkeleton } from "@/components/loading/skeletons";
import { useCloudDataRefresh } from "@/hooks/use-cloud-data-refresh";
import { categoryRepository } from "@/lib/repositories";
import type { Category } from "@/types";

export default function CategoriesPage() {
  const [categories, setCategories] = useState<Category[]>([]);
  const [name, setName] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const hasLoadedRef = useRef(false);

  const refresh = useCallback(async () => {
    const isInitialLoad = !hasLoadedRef.current;
    if (isInitialLoad) setLoading(true);
    try {
      setCategories(await categoryRepository.getAll());
      hasLoadedRef.current = true;
    } finally {
      if (isInitialLoad) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useCloudDataRefresh(() => {
    void refresh();
  });

  const handleCreate = async () => {
    if (!name.trim() || creating) return;
    setCreating(true);
    try {
      await categoryRepository.create(name.trim());
      setName("");
      await refresh();
    } finally {
      setCreating(false);
    }
  };

  const handleUpdate = async (id: string) => {
    if (!editingName.trim() || savingId) return;
    setSavingId(id);
    try {
      await categoryRepository.update(id, editingName.trim());
      setEditingId(null);
      setEditingName("");
      await refresh();
    } finally {
      setSavingId(null);
    }
  };

  const handleDelete = async (id: string) => {
    await categoryRepository.delete(id);
    await refresh();
  };

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 p-6">
      <div>
        <h1 className="text-2xl font-semibold">Categories</h1>
        <p className="text-sm text-muted-foreground">管理 Prompt 的一级分类</p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">新建分类</CardTitle>
        </CardHeader>
        <CardContent className="flex gap-2">
          <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="分类名称" />
          <Button onClick={() => void handleCreate()} disabled={creating || !name.trim()}>
            {creating ? <Spinner /> : <Plus className="h-4 w-4" />}
            {creating ? "添加中…" : "添加"}
          </Button>
        </CardContent>
      </Card>

      {loading ? (
        <CategoryListSkeleton />
      ) : (
        <div className="space-y-3">
          {categories.map((category) => (
            <Card key={category.id}>
              <CardContent className="flex items-center justify-between gap-3 p-4">
                {editingId === category.id ? (
                  <Input value={editingName} onChange={(event) => setEditingName(event.target.value)} />
                ) : (
                  <span className="font-medium">{category.name}</span>
                )}
                <div className="flex gap-2">
                  {editingId === category.id ? (
                    <Button size="sm" onClick={() => void handleUpdate(category.id)} disabled={savingId === category.id}>
                      {savingId === category.id ? <Spinner /> : null}
                      {savingId === category.id ? "保存中…" : "保存"}
                    </Button>
                  ) : (
                    <Button
                      size="icon"
                      variant="ghost"
                      onClick={() => {
                        setEditingId(category.id);
                        setEditingName(category.name);
                      }}
                    >
                      <Pencil className="h-4 w-4" />
                    </Button>
                  )}
                  <ConfirmPopover
                    message="删除分类后，相关 Prompt 将变为未分类。继续吗？"
                    confirmLabel="继续"
                    onConfirm={() => void handleDelete(category.id)}
                  >
                    <Button size="icon" variant="ghost" aria-label="删除">
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </ConfirmPopover>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
