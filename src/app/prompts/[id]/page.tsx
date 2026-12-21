"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { useParams } from "next/navigation";
import { Copy, CopyPlus, Eye, History, Lock, Save, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PanelResizer } from "@/components/ui/panel-resizer";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Spinner } from "@/components/ui/spinner";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { usePromptEditor } from "@/hooks/use-prompt-editor";
import { useResizableSidebar } from "@/hooks/use-resizable-sidebar";
import { usePrivacyStore, useUIStore } from "@/lib/stores";
import { cn } from "@/lib/utils";
import { VariableFormPanel } from "@/components/prompt/variable-form-panel";
import { SchemaEditorPanel } from "@/components/prompt/schema-editor-panel";
import { VersionPanel } from "@/components/prompt/version-panel";
import { ResultPanel } from "@/components/prompt/result-panel";
import { TranslationPanel } from "@/components/prompt/translation-panel";
import { ReviewPanel } from "@/components/prompt/review-panel";
import { TagMultiSelect } from "@/components/prompt/tag-multi-select";
import { CategorySelect } from "@/components/prompt/category-select";
import { EditorInsertToolbar } from "@/components/prompt/editor-insert-toolbar";
import { InsertVariablePicker } from "@/components/prompt/insert-variable-picker";
import { InsertPromptDialog } from "@/components/prompt/insert-prompt-dialog";
import { AiQuickLaunchFab } from "@/components/prompt/ai-quick-launch-fab";
import { PromptDetailSkeleton } from "@/components/loading/skeletons";
import type { PromptEditorHandle } from "@/components/prompt/prompt-editor";

const PromptEditor = dynamic(() => import("@/components/prompt/prompt-editor"), { ssr: false });

export default function PromptEditorPage() {
  const params = useParams<{ id: string }>();
  const privacyModeEnabled = usePrivacyStore((state) => state.privacyModeEnabled);
  const editorPanelTab = useUIStore((state) => state.editorPanelTab);
  const setEditorPanelTab = useUIStore((state) => state.setEditorPanelTab);

  const editor = usePromptEditor(params.id);
  const { sidebarWidth, isResizing, containerRef, onResizeStart } = useResizableSidebar();
  const editorHandleRef = useRef<PromptEditorHandle | null>(null);
  const [visitedTabs, setVisitedTabs] = useState<Set<string>>(() => new Set([editorPanelTab]));

  useEffect(() => {
    setVisitedTabs((current) => {
      if (current.has(editorPanelTab)) return current;
      const next = new Set(current);
      next.add(editorPanelTab);
      return next;
    });
  }, [editorPanelTab]);

  const handleTabChange = (value: string) => {
    const tab = value as typeof editorPanelTab;
    setVisitedTabs((current) => {
      if (current.has(tab)) return current;
      const next = new Set(current);
      next.add(tab);
      return next;
    });
    setEditorPanelTab(tab);
  };

  const getLatestContent = () => {
    editorHandleRef.current?.flush();
    return editorHandleRef.current?.getValue();
  };

  if (editor.loading) {
    return <PromptDetailSkeleton />;
  }

  if (!editor.prompt) {
    return (
      <div className="p-6">
        <p className="text-sm text-muted-foreground">Prompt 不存在，或当前模式下不可见。</p>
        <Button className="mt-4" variant="outline" onClick={() => editor.router.push("/prompts")}>
          返回列表
        </Button>
      </div>
    );
  }

  const { prompt } = editor;

  const handleInsertText = (text: string) => {
    editorHandleRef.current?.insertText(text);
  };

  return (
    <div className="flex flex-col lg:h-[calc(100dvh-3.5rem)]">
      <div className="flex shrink-0 flex-wrap items-center gap-3 border-b px-4 py-2">
        <div className="flex items-center gap-1">
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="shrink-0"
            title={editor.isFavorite ? "取消收藏" : "收藏"}
            onClick={editor.toggleFavorite}
          >
            <Star
              className={cn("h-4 w-4", editor.isFavorite && "fill-amber-400 text-amber-400")}
            />
          </Button>
          <Input
            value={editor.title}
            onChange={(event) => editor.setTitle(event.target.value)}
            className="h-8 max-w-sm border-0 bg-transparent px-1 font-medium shadow-none focus-visible:ring-0"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            onClick={() => void editor.handleSavePrompt(getLatestContent())}
            disabled={editor.saving}
          >
            {editor.saving ? <Spinner /> : <Save className="h-4 w-4" />}
            {editor.saving ? "保存中…" : "保存"}
          </Button>
          <Button variant="secondary" onClick={() => editor.setVersionDialogOpen(true)} disabled={editor.savingVersion}>
            <History className="h-4 w-4" />
            保存版本
          </Button>
          <Button variant="outline" onClick={() => void editor.handleCopy(editor.content)}>
            <Copy className="h-4 w-4" />
            复制正文
          </Button>
          <Button variant="outline" onClick={() => void editor.handleCopy(editor.filledContent)}>
            <Copy className="h-4 w-4" />
            复制填充结果
          </Button>
          <Button variant="outline" onClick={editor.handleDuplicateWithGuard} disabled={editor.duplicating}>
            {editor.duplicating ? <Spinner /> : <CopyPlus className="h-4 w-4" />}
            {editor.duplicating ? "创建中…" : "创建副本"}
          </Button>
          <Button variant="outline" onClick={() => editor.setPreviewOpen(true)}>
            <Eye className="h-4 w-4" />
            预览
          </Button>
        </div>
      </div>

      <div
        ref={containerRef}
        className={cn(
          "flex flex-col lg:min-h-0 lg:flex-1 lg:flex-row lg:overflow-hidden",
          isResizing && "select-none",
        )}
      >
        <div className="flex min-h-[45dvh] flex-col lg:min-h-0 lg:min-w-0 lg:flex-1 lg:overflow-hidden">
          <div className="flex shrink-0 flex-wrap items-center gap-2 border-b px-4 py-2">
            <CategorySelect
              categories={editor.categories}
              categoryId={editor.categoryId}
              onCategoryIdChange={editor.setCategoryId}
              newCategoryName={editor.newCategoryName}
              onNewCategoryNameChange={editor.setNewCategoryName}
            />

            <TagMultiSelect
              tags={editor.tags}
              selectedTagIds={editor.selectedTagIds}
              onSelectedTagIdsChange={editor.setSelectedTagIds}
              newTagNames={editor.newTagNames}
              onNewTagNamesChange={editor.setNewTagNames}
            />

            {privacyModeEnabled && (
              <Button
                type="button"
                size="icon"
                variant={editor.isPrivate ? "secondary" : "ghost"}
                className="h-8 w-8 shrink-0"
                title={editor.isPrivate ? "已设为隐私" : "设为隐私"}
                onClick={editor.togglePrivate}
              >
                <Lock className={cn("h-4 w-4", editor.isPrivate && "text-primary")} />
              </Button>
            )}

            <Textarea
              id="notes"
              value={editor.notes}
              onChange={(event) => editor.setNotes(event.target.value)}
              placeholder="备注..."
              rows={1}
              className="min-h-8 min-w-[160px] flex-1 resize-none py-1.5"
            />
          </div>

          <div className="relative min-h-[40dvh] flex-1 overflow-hidden lg:min-h-0">
            <div className="absolute inset-0">
              <PromptEditor
                key={`${prompt.id}-${editor.editorKey}`}
                defaultValue={editor.content}
                onChange={editor.setContent}
                onSave={() => void editor.handleSavePrompt(editorHandleRef.current?.getValue())}
                onReady={(handle) => {
                  editorHandleRef.current = handle;
                }}
              />
            </div>
            <EditorInsertToolbar
              onInsertVariable={() => editor.setInsertVariableOpen(true)}
              onInsertPrompt={() => editor.setInsertPromptOpen(true)}
            />
          </div>
        </div>

        <PanelResizer onMouseDown={onResizeStart} isResizing={isResizing} />

        <aside
          className="flex w-full flex-col border-t p-4 lg:min-h-0 lg:w-[var(--sidebar-width)] lg:shrink-0 lg:flex-none lg:overflow-hidden lg:border-t-0"
          style={{ "--sidebar-width": `${sidebarWidth}px` } as CSSProperties}
        >
          <Tabs
            value={editorPanelTab}
            onValueChange={handleTabChange}
            className="flex flex-col lg:min-h-0 lg:flex-1"
          >
            <TabsList className="grid w-full shrink-0 grid-cols-6">
              <TabsTrigger value="variables">变量</TabsTrigger>
              <TabsTrigger value="schema">Schema</TabsTrigger>
              <TabsTrigger value="versions">版本</TabsTrigger>
              <TabsTrigger value="results">结果</TabsTrigger>
              <TabsTrigger value="translation">翻译</TabsTrigger>
              <TabsTrigger value="review">审查</TabsTrigger>
            </TabsList>
            <TabsContent
              value="variables"
              className="mt-4 data-[state=inactive]:hidden lg:min-h-0 lg:flex-1 lg:overflow-auto"
              forceMount={visitedTabs.has("variables") || undefined}
            >
              {visitedTabs.has("variables") ? (
                <VariableFormPanel
                  prompt={prompt}
                  variableKey={editor.variableKey}
                  fields={editor.draftFields}
                />
              ) : null}
            </TabsContent>
            <TabsContent
              value="schema"
              className="mt-4 data-[state=inactive]:hidden lg:min-h-0 lg:flex-1 lg:overflow-auto"
              forceMount={visitedTabs.has("schema") || undefined}
            >
              {visitedTabs.has("schema") ? (
                <SchemaEditorPanel
                  variableKey={editor.variableKey}
                  fields={editor.draftFields}
                  onFieldsChange={editor.setDraftFields}
                  onFieldSaved={editor.handleGlobalFieldSaved}
                />
              ) : null}
            </TabsContent>
            <TabsContent
              value="versions"
              className="mt-4 data-[state=inactive]:hidden lg:min-h-0 lg:flex-1 lg:overflow-auto"
              forceMount={visitedTabs.has("versions") || undefined}
            >
              {visitedTabs.has("versions") ? (
                <VersionPanel
                  promptId={prompt.id}
                  currentContent={editor.content}
                  onRollback={editor.handleRollback}
                />
              ) : null}
            </TabsContent>
            <TabsContent
              value="results"
              className="mt-4 data-[state=inactive]:hidden lg:min-h-0 lg:flex-1 lg:overflow-auto"
              forceMount={visitedTabs.has("results") || undefined}
            >
              {visitedTabs.has("results") ? <ResultPanel promptId={prompt.id} /> : null}
            </TabsContent>
            <TabsContent
              value="translation"
              className="mt-4 data-[state=inactive]:hidden lg:min-h-0 lg:flex-1 lg:overflow-auto"
              forceMount={visitedTabs.has("translation") || undefined}
            >
              {visitedTabs.has("translation") ? (
                <TranslationPanel content={editor.filledContent || editor.content} />
              ) : null}
            </TabsContent>
            <TabsContent
              value="review"
              className="mt-4 data-[state=inactive]:hidden lg:min-h-0 lg:flex-1 lg:overflow-auto"
              forceMount={visitedTabs.has("review") || undefined}
            >
              {visitedTabs.has("review") ? (
                <ReviewPanel content={editor.filledContent || editor.content} />
              ) : null}
            </TabsContent>
          </Tabs>
        </aside>
      </div>

      <Dialog open={editor.versionDialogOpen} onOpenChange={editor.setVersionDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>保存版本</DialogTitle>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="version-note">版本备注</Label>
            <Textarea
              id="version-note"
              value={editor.versionNote}
              onChange={(event) => editor.setVersionNote(event.target.value)}
              placeholder="描述本次变更..."
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => editor.setVersionDialogOpen(false)}>
              取消
            </Button>
            <Button
              onClick={() => void editor.handleSaveVersion(getLatestContent())}
              disabled={editor.savingVersion}
            >
              {editor.savingVersion ? <Spinner /> : null}
              {editor.savingVersion ? "保存中…" : "保存版本"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <InsertVariablePicker
        open={editor.insertVariableOpen}
        onOpenChange={editor.setInsertVariableOpen}
        onInsert={(key, definition) => editor.handleInsertVariable(key, definition, handleInsertText)}
      />

      <InsertPromptDialog
        open={editor.insertPromptOpen}
        onOpenChange={editor.setInsertPromptOpen}
        currentPromptId={prompt.id}
        onInsert={handleInsertText}
      />

      <Dialog
        open={editor.unsavedChanges.leaveDialogOpen}
        onOpenChange={(open) => !open && editor.unsavedChanges.cancelLeave()}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>有未保存的更改</DialogTitle>
            <DialogDescription>离开此页面将丢失未保存的内容，确定要离开吗？</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={editor.unsavedChanges.cancelLeave}>
              继续编辑
            </Button>
            <Button variant="destructive" onClick={editor.unsavedChanges.confirmLeave}>
              离开不保存
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={editor.previewOpen} onOpenChange={editor.setPreviewOpen}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>填充预览</DialogTitle>
          </DialogHeader>
          <pre className="max-h-[60vh] overflow-auto rounded-lg border bg-muted/40 p-4 text-sm whitespace-pre-wrap">
            {editor.filledContent}
          </pre>
          <DialogFooter>
            <Button onClick={() => void editor.handleCopy(editor.filledContent)}>复制</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AiQuickLaunchFab />
    </div>
  );
}
