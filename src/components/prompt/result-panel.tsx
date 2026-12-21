"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ImagePlus, Plus, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmPopover } from "@/components/ui/confirm-popover";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent } from "@/components/ui/card";
import { ZoomableImageGallery } from "@/components/ui/zoomable-image";
import { Spinner } from "@/components/ui/spinner";
import { PanelListSkeleton } from "@/components/loading/skeletons";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { resultRepository } from "@/lib/repositories";
import {
  extractImageUrls,
  fetchMediaUploadConfigured,
  isHttpUrl,
  mediaStorageAdapter,
  mergeImageUrls,
} from "@/lib/storage/media-adapter";
import { formatDate } from "@/lib/utils";
import type { PromptResult } from "@/types";

interface ResultPanelProps {
  promptId: string;
}

export function ResultPanel({ promptId }: ResultPanelProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [results, setResults] = useState<PromptResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [modelName, setModelName] = useState("");
  const [content, setContent] = useState("");
  const [note, setNote] = useState("");
  const [imageUrls, setImageUrls] = useState<string[]>([]);
  const [urlDraft, setUrlDraft] = useState("");
  const [filterModel, setFilterModel] = useState("all");
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const hasLoadedRef = useRef(false);

  const refresh = async () => {
    const isInitialLoad = !hasLoadedRef.current;
    if (isInitialLoad) setLoading(true);
    try {
      setResults(await resultRepository.getByPromptId(promptId));
      hasLoadedRef.current = true;
    } finally {
      if (isInitialLoad) setLoading(false);
    }
  };

  useEffect(() => {
    hasLoadedRef.current = false;
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [promptId]);

  const modelOptions = useMemo(
    () => Array.from(new Set(results.map((item) => item.modelName).filter(Boolean))),
    [results],
  );

  const filtered = filterModel === "all" ? results : results.filter((item) => item.modelName === filterModel);

  const addImageUrl = () => {
    const trimmed = urlDraft.trim();
    if (!trimmed) return;
    if (!isHttpUrl(trimmed)) {
      toast.error("请输入有效的 http(s) 图片链接");
      return;
    }
    setImageUrls((current) => mergeImageUrls(current, [trimmed]));
    setUrlDraft("");
  };

  const removeImageUrl = (url: string) => {
    setImageUrls((current) => current.filter((item) => item !== url));
  };

  const handleUpload = async (file: File) => {
    setUploading(true);
    try {
      const configured = await fetchMediaUploadConfigured();
      if (!configured) {
        toast.error("图床未配置，请在环境变量中设置 R2_*");
        return;
      }
      const url = await mediaStorageAdapter.upload(file);
      setImageUrls((current) => mergeImageUrls(current, [url]));
      toast.success("已上传并添加图片链接");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "上传失败");
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleCreate = async () => {
    const mergedUrls = mergeImageUrls(imageUrls, extractImageUrls(content));
    if (!content.trim() && mergedUrls.length === 0) {
      toast.error("文字结果与图片至少填写一项");
      return;
    }
    if (saving) return;
    setSaving(true);
    try {
      await resultRepository.create({
        promptId,
        modelName: modelName.trim(),
        content,
        note,
        imageUrls: mergedUrls.length > 0 ? mergedUrls : undefined,
      });
      setModelName("");
      setContent("");
      setNote("");
      setImageUrls([]);
      setUrlDraft("");
      await refresh();
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    await resultRepository.delete(id);
    await refresh();
  };

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="space-y-3 p-4">
          <div className="space-y-2">
            <Label>模型名称</Label>
            <Input value={modelName} onChange={(event) => setModelName(event.target.value)} placeholder="如 GPT-4o, Claude 3.5" />
          </div>
          <div className="space-y-2">
            <Label>结果内容</Label>
            <Textarea value={content} onChange={(event) => setContent(event.target.value)} rows={5} />
          </div>
          <div className="space-y-2">
            <Label>图片链接</Label>
            <div className="flex flex-wrap gap-2">
              <Input
                className="min-w-48 flex-1"
                value={urlDraft}
                onChange={(event) => setUrlDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    addImageUrl();
                  }
                }}
                placeholder="https://… 图片地址"
              />
              <Button type="button" variant="outline" onClick={addImageUrl}>
                <ImagePlus className="h-4 w-4" />
                添加链接
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={uploading}
                title="上传到 Cloudflare R2"
                onClick={() => fileInputRef.current?.click()}
              >
                {uploading ? <Spinner /> : <Upload className="h-4 w-4" />}
                {uploading ? "上传中…" : "上传图片"}
              </Button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/gif,image/webp,image/avif"
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void handleUpload(file);
                }}
              />
            </div>
            <p className="text-xs text-muted-foreground">上传需配置服务端 R2 环境变量；仍可粘贴已有图片链接。</p>
            {imageUrls.length > 0 && (
              <div className="flex flex-wrap gap-2 pt-1">
                {imageUrls.map((url) => (
                  <div key={url} className="group relative overflow-hidden rounded-lg border">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={url} alt="" loading="lazy" decoding="async" className="h-20 w-20 object-cover" />
                    <button
                      type="button"
                      className="absolute right-1 top-1 rounded bg-background/90 p-1 text-muted-foreground opacity-0 transition group-hover:opacity-100"
                      aria-label="移除图片"
                      onClick={() => removeImageUrl(url)}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div className="space-y-2">
            <Label>备注</Label>
            <Input value={note} onChange={(event) => setNote(event.target.value)} />
          </div>
          <Button onClick={() => void handleCreate()} disabled={saving}>
            {saving ? <Spinner /> : <Plus className="h-4 w-4" />}
            {saving ? "保存中…" : "保存结果"}
          </Button>
        </CardContent>
      </Card>

      <div className="space-y-2">
        <Label>按模型筛选</Label>
        <Select value={filterModel} onValueChange={setFilterModel}>
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">全部模型</SelectItem>
            {modelOptions.map((model) => (
              <SelectItem key={model} value={model}>
                {model}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {loading ? (
        <PanelListSkeleton />
      ) : filtered.length === 0 ? (
        <p className="text-sm text-muted-foreground">暂无保存的结果。</p>
      ) : (
        filtered.map((result) => (
          <ResultCard key={result.id} result={result} onDelete={() => void handleDelete(result.id)} />
        ))
      )}
    </div>
  );
}

function ResultCard({ result, onDelete }: { result: PromptResult; onDelete: () => void }) {
  const imageUrls = useMemo(
    () => mergeImageUrls(result.imageUrls, extractImageUrls(result.content)),
    [result.content, result.imageUrls],
  );

  return (
    <Card>
      <CardContent className="space-y-2 p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="font-medium">{result.modelName || "未命名模型"}</p>
            <p className="text-xs text-muted-foreground">{formatDate(result.createdAt)}</p>
          </div>
          <ConfirmPopover message="确定删除该结果记录吗？" onConfirm={onDelete}>
            <Button size="icon" variant="ghost" aria-label="删除">
              <Trash2 className="h-4 w-4" />
            </Button>
          </ConfirmPopover>
        </div>
        {result.note && <p className="text-sm text-muted-foreground">{result.note}</p>}
        {imageUrls.length > 0 && (
          <ZoomableImageGallery
            images={imageUrls}
            itemClassName="rounded-lg border"
            imgClassName="h-24 w-24 object-cover"
          />
        )}
        {result.content.trim() && (
          <pre className="whitespace-pre-wrap rounded-lg border bg-muted/30 p-3 text-sm">{result.content}</pre>
        )}
      </CardContent>
    </Card>
  );
}
