"use client";

import { useState } from "react";
import { ChevronDown, ClipboardCopy, ScanSearch } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { getEnvApiKey, resolveTextModel } from "@/lib/siliconflow/models";
import { reviewPrompt } from "@/lib/review";
import { useSettingsStore } from "@/lib/stores";
import { cn, copyToClipboard } from "@/lib/utils";

interface ReviewPanelProps {
  content: string;
}

export function ReviewPanel({ content }: ReviewPanelProps) {
  const storedApiKey = useSettingsStore((state) => state.siliconflowApiKey);
  const textModel = useSettingsStore((state) => state.siliconflowTextModel);
  const apiKey = storedApiKey || getEnvApiKey();
  const [notes, setNotes] = useState("");
  const [reasoning, setReasoning] = useState("");
  const [report, setReport] = useState("");
  const [optimized, setOptimized] = useState("");
  const [raw, setRaw] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [reasoningOpen, setReasoningOpen] = useState(true);

  const handleReview = async () => {
    setLoading(true);
    setError("");
    setReasoning("");
    setReport("");
    setOptimized("");
    setRaw("");
    setReasoningOpen(true);
    let autoCollapsed = false;
    try {
      const result = await reviewPrompt(content, {
        apiKey,
        model: resolveTextModel(textModel),
        notes,
        onDelta: (update) => {
          setReasoning(update.reasoning);
          setReport(update.report);
          setOptimized(update.optimized);
          setRaw(update.raw);
          if (!autoCollapsed && (update.report.trim() || update.optimized.trim())) {
            autoCollapsed = true;
            setReasoningOpen(false);
          }
        },
      });
      setReasoning(result.reasoning);
      setReport(result.report);
      setOptimized(result.optimized);
      setRaw(result.raw);
      if (!autoCollapsed && result.reasoning) {
        setReasoningOpen(false);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "审查失败");
    } finally {
      setLoading(false);
    }
  };

  const handleCopyOptimized = async () => {
    if (!optimized) return;
    try {
      await copyToClipboard(optimized);
      toast.success("已复制");
    } catch {
      toast.error("复制失败，请手动选择文本复制");
    }
  };

  const displayReport = report || (!optimized && raw ? raw : "");
  const hasOutput = Boolean(reasoning || displayReport || optimized);
  const showReasoning = Boolean(reasoning || (loading && !displayReport && !optimized));

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">AI 审查（硅基流动）</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-muted-foreground">
            评估当前 Prompt 的质量与可优化点，并生成改写稿。结果仅用于阅读辅助，不会写入编辑器、数据库或版本历史。
          </p>

          <div className="space-y-2">
            <Label htmlFor="review-notes">审查备注</Label>
            <Textarea
              id="review-notes"
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              disabled={loading}
              rows={3}
              placeholder="例如：目标受众、使用场景、已知问题、希望重点检查的方面…"
            />
          </div>

          <Button disabled={loading || !content} onClick={() => void handleReview()}>
            {loading ? <Spinner /> : <ScanSearch className="h-4 w-4" />}
            {loading ? "审查中..." : "审查当前内容"}
          </Button>

          {error && <p className="text-sm text-destructive">{error}</p>}

          {(hasOutput || loading) && (
            <div className="space-y-3">
              {showReasoning && (
                <div className="space-y-1.5">
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 text-left"
                    onClick={() => setReasoningOpen((open) => !open)}
                  >
                    <p className="text-xs font-medium text-muted-foreground">思考过程</p>
                    <ChevronDown
                      className={cn(
                        "h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform",
                        reasoningOpen && "rotate-180",
                      )}
                    />
                  </button>
                  {reasoningOpen && (
                    <pre className="max-h-[4.5rem] overflow-y-auto whitespace-pre-wrap rounded-lg border bg-muted/20 px-3 py-1.5 text-xs leading-5 text-muted-foreground">
                      {reasoning || "…"}
                    </pre>
                  )}
                </div>
              )}

              {(displayReport || (loading && reasoning)) && (
                <div className="space-y-1.5">
                  <p className="text-xs font-medium text-muted-foreground">审查报告</p>
                  <pre className="max-h-80 overflow-auto whitespace-pre-wrap rounded-lg border bg-muted/30 p-3 text-sm">
                    {displayReport || (loading ? "…" : "")}
                  </pre>
                </div>
              )}

              {(optimized || (loading && displayReport)) && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-medium text-muted-foreground">优化后的 Prompt</p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!optimized}
                      onClick={() => void handleCopyOptimized()}
                    >
                      <ClipboardCopy className="h-3.5 w-3.5" />
                      复制改后 Prompt
                    </Button>
                  </div>
                  <pre className="max-h-80 overflow-auto whitespace-pre-wrap rounded-lg border bg-muted/20 p-3 text-sm">
                    {optimized || (loading ? "…" : "")}
                  </pre>
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
