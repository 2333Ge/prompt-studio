"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { EyeOff, ExternalLink, Plus, Sparkles, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAiFabStore, type AiQuickSite } from "@/lib/stores";
import { cn } from "@/lib/utils";

const FAB_SIZE = 36;
const DRAG_THRESHOLD = 6;
const DEFAULT_OFFSET = { right: 80, bottom: 20 };

const PRESET_SITES: AiQuickSite[] = [
  { id: "deepseek", name: "DeepSeek", url: "https://chat.deepseek.com" },
  { id: "doubao", name: "豆包", url: "https://www.doubao.com/chat/" },
  { id: "chatgpt", name: "ChatGPT", url: "https://chatgpt.com" },
  { id: "claude", name: "Claude", url: "https://claude.ai" },
  { id: "gemini", name: "Gemini", url: "https://gemini.google.com" },
];

function normalizeUrl(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withProtocol);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed.href;
  } catch {
    return null;
  }
}

function defaultNameFromUrl(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

function clampPosition(left: number, top: number) {
  const maxLeft = Math.max(8, window.innerWidth - FAB_SIZE - 8);
  const maxTop = Math.max(8, window.innerHeight - FAB_SIZE - 8);
  return {
    left: Math.min(Math.max(8, left), maxLeft),
    top: Math.min(Math.max(8, top), maxTop),
  };
}

function getDefaultPosition() {
  return clampPosition(
    window.innerWidth - FAB_SIZE - DEFAULT_OFFSET.right,
    window.innerHeight - FAB_SIZE - DEFAULT_OFFSET.bottom,
  );
}

function openInPopup(site: AiQuickSite): boolean {
  const width = 1100;
  const height = 800;
  const left = Math.max(40, Math.round((window.screen.width - width) / 2));
  const top = Math.max(40, Math.round((window.screen.height - height) / 2));
  // 不把 noopener 写进 features：现代浏览器会因此让 window.open 恒返回 null，无法判断是否被拦截
  const popup = window.open(
    site.url,
    `ai-launch-${site.id}`,
    `width=${width},height=${height},left=${left},top=${top}`,
  );
  if (!popup) return false;
  try {
    popup.opener = null;
  } catch {
    // ignore
  }
  return true;
}

export function AiQuickLaunchFab() {
  const storedPosition = useAiFabStore((state) => state.position);
  const customSites = useAiFabStore((state) => state.customSites);
  const setPosition = useAiFabStore((state) => state.setPosition);
  const addCustomSite = useAiFabStore((state) => state.addCustomSite);
  const removeCustomSite = useAiFabStore((state) => state.removeCustomSite);

  const [position, setLocalPosition] = useState<{ left: number; top: number } | null>(null);
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [hiddenForVisit, setHiddenForVisit] = useState(false);
  const [nameInput, setNameInput] = useState("");
  const [urlInput, setUrlInput] = useState("");
  const [feedback, setFeedback] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const draggingRef = useRef(false);
  const didDragRef = useRef(false);
  const pointerIdRef = useRef<number | null>(null);
  const startPointerRef = useRef({ x: 0, y: 0 });
  const startPositionRef = useRef({ left: 0, top: 0 });
  const rootRef = useRef<HTMLDivElement | null>(null);
  const fabButtonRef = useRef<HTMLButtonElement | null>(null);
  const positionRef = useRef(position);
  const dragListenersRef = useRef<{
    move: (event: PointerEvent) => void;
    up: (event: PointerEvent) => void;
    cancel: (event: PointerEvent) => void;
  } | null>(null);
  positionRef.current = position;

  useEffect(() => {
    const next = storedPosition
      ? clampPosition(storedPosition.left, storedPosition.top)
      : getDefaultPosition();
    setLocalPosition(next);
  }, [storedPosition]);

  useEffect(() => {
    const onResize = () => {
      const current = positionRef.current;
      const next = current
        ? clampPosition(current.left, current.top)
        : getDefaultPosition();
      setLocalPosition(next);
      setPosition(next);
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [setPosition]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
        setAdding(false);
        setFormError(null);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [open]);

  const showFeedback = useCallback((message: string) => {
    setFeedback(message);
    window.setTimeout(() => setFeedback(null), 2500);
  }, []);

  const handleOpenSite = (site: AiQuickSite) => {
    if (!openInPopup(site)) {
      showFeedback("弹窗被拦截，请允许本站弹出窗口");
      return;
    }
    setOpen(false);
    setAdding(false);
  };

  const handleAddSite = () => {
    const url = normalizeUrl(urlInput);
    if (!url) {
      setFormError("请输入有效的网址");
      return;
    }
    const name = nameInput.trim() || defaultNameFromUrl(url);
    addCustomSite({ name, url });
    setNameInput("");
    setUrlInput("");
    setFormError(null);
    setAdding(false);
    showFeedback("已添加网址");
  };

  const handleHideForVisit = () => {
    setOpen(false);
    setAdding(false);
    setHiddenForVisit(true);
  };

  const detachDragListeners = useCallback(() => {
    const listeners = dragListenersRef.current;
    if (!listeners) return;
    document.removeEventListener("pointermove", listeners.move);
    document.removeEventListener("pointerup", listeners.up);
    document.removeEventListener("pointercancel", listeners.cancel);
    dragListenersRef.current = null;
  }, []);

  const endDrag = useCallback(
    (event: PointerEvent) => {
      if (pointerIdRef.current !== event.pointerId) return;
      draggingRef.current = false;
      pointerIdRef.current = null;
      detachDragListeners();

      const button = fabButtonRef.current;
      if (button) {
        try {
          button.releasePointerCapture(event.pointerId);
        } catch {
          // ignore
        }
      }

      if (didDragRef.current) {
        const current = positionRef.current;
        if (!current) return;
        const next = clampPosition(current.left, current.top);
        setLocalPosition(next);
        setPosition(next);
        return;
      }
      setOpen((value) => !value);
    },
    [detachDragListeners, setPosition],
  );

  useEffect(() => () => detachDragListeners(), [detachDragListeners]);

  const onPointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    if (!position) return;
    event.preventDefault();
    event.stopPropagation();
    draggingRef.current = true;
    didDragRef.current = false;
    pointerIdRef.current = event.pointerId;
    startPointerRef.current = { x: event.clientX, y: event.clientY };
    startPositionRef.current = position;
    event.currentTarget.setPointerCapture(event.pointerId);

    detachDragListeners();
    const onPointerMove = (moveEvent: PointerEvent) => {
      if (!draggingRef.current || pointerIdRef.current !== moveEvent.pointerId) return;
      moveEvent.preventDefault();
      const dx = moveEvent.clientX - startPointerRef.current.x;
      const dy = moveEvent.clientY - startPointerRef.current.y;
      if (!didDragRef.current && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
      didDragRef.current = true;
      setOpen(false);
      setLocalPosition(
        clampPosition(startPositionRef.current.left + dx, startPositionRef.current.top + dy),
      );
    };
    const onPointerUp = (upEvent: PointerEvent) => endDrag(upEvent);
    const onPointerCancel = (cancelEvent: PointerEvent) => endDrag(cancelEvent);
    dragListenersRef.current = { move: onPointerMove, up: onPointerUp, cancel: onPointerCancel };
    document.addEventListener("pointermove", onPointerMove, { passive: false });
    document.addEventListener("pointerup", onPointerUp);
    document.addEventListener("pointercancel", onPointerCancel);
  };

  if (hiddenForVisit || !position) return null;

  const menuAbove = position.top > window.innerHeight / 2;

  return (
    <div
      ref={rootRef}
      className="fixed z-[9998]"
      style={{ left: position.left, top: position.top, width: FAB_SIZE, height: FAB_SIZE }}
    >
      {feedback && (
        <div
          className={cn(
            "pointer-events-none absolute left-1/2 z-10 w-max max-w-[220px] -translate-x-1/2 rounded-md border bg-popover px-3 py-1.5 text-xs text-popover-foreground shadow-md",
            menuAbove ? "bottom-full mb-2" : "top-full mt-2",
          )}
        >
          {feedback}
        </div>
      )}

      {open && (
        <div
          className={cn(
            "absolute right-0 w-64 overflow-hidden rounded-lg border border-sky-500/40 bg-popover shadow-lg",
            menuAbove ? "bottom-full mb-2" : "top-full mt-2",
          )}
        >
          <div className="flex items-center justify-between border-b border-sky-500/20 bg-sky-500/10 px-3 py-2">
            <div>
              <p className="text-xs font-medium text-sky-800 dark:text-sky-300">AI 快捷入口</p>
              <p className="text-[10px] text-muted-foreground">点击以小窗打开 · 可拖动调整位置</p>
            </div>
            <button
              type="button"
              aria-label="关闭"
              className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
              onClick={() => {
                setOpen(false);
                setAdding(false);
              }}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <ul className="max-h-64 overflow-auto p-1">
            {PRESET_SITES.map((site) => (
              <li key={site.id}>
                <button
                  type="button"
                  className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-xs transition-colors hover:bg-accent"
                  onClick={() => handleOpenSite(site)}
                >
                  <ExternalLink className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate font-medium">{site.name}</span>
                </button>
              </li>
            ))}

            {customSites.length > 0 && (
              <li className="my-1 border-t border-border/60 pt-1">
                <p className="px-2.5 py-1 text-[10px] text-muted-foreground">自定义</p>
              </li>
            )}

            {customSites.map((site) => (
              <li key={site.id} className="flex items-center gap-1">
                <button
                  type="button"
                  className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2.5 py-2 text-left text-xs transition-colors hover:bg-accent"
                  onClick={() => handleOpenSite(site)}
                >
                  <ExternalLink className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate font-medium">{site.name}</span>
                </button>
                <button
                  type="button"
                  aria-label={`删除 ${site.name}`}
                  className="mr-1 rounded p-1.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                  onClick={() => removeCustomSite(site.id)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>

          <div className="border-t p-2">
            {adding ? (
              <div className="space-y-2">
                <Input
                  value={nameInput}
                  onChange={(event) => setNameInput(event.target.value)}
                  placeholder="名称（可选）"
                  className="h-8 text-xs"
                />
                <Input
                  value={urlInput}
                  onChange={(event) => {
                    setUrlInput(event.target.value);
                    setFormError(null);
                  }}
                  placeholder="https://..."
                  className="h-8 text-xs"
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      handleAddSite();
                    }
                  }}
                />
                {formError && <p className="text-[10px] text-destructive">{formError}</p>}
                <div className="flex gap-2">
                  <Button type="button" size="sm" className="h-7 flex-1 text-xs" onClick={handleAddSite}>
                    添加
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs"
                    onClick={() => {
                      setAdding(false);
                      setFormError(null);
                    }}
                  >
                    取消
                  </Button>
                </div>
              </div>
            ) : (
              <div className="space-y-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-8 w-full justify-start gap-2 text-xs"
                  onClick={() => setAdding(true)}
                >
                  <Plus className="h-3.5 w-3.5" />
                  添加网址
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-8 w-full justify-start gap-2 text-xs text-muted-foreground"
                  onClick={handleHideForVisit}
                >
                  <EyeOff className="h-3.5 w-3.5" />
                  本次访问隐藏
                </Button>
              </div>
            )}
          </div>
        </div>
      )}

      <button
        ref={fabButtonRef}
        type="button"
        aria-label="AI 快捷入口"
        className="flex h-9 w-9 touch-none cursor-grab items-center justify-center rounded-full border border-sky-500/50 bg-sky-500/15 text-sky-700 shadow-md backdrop-blur-sm transition-transform hover:scale-105 active:cursor-grabbing dark:text-sky-300"
        style={{ touchAction: "none", WebkitUserSelect: "none", userSelect: "none" }}
        onPointerDown={onPointerDown}
        onContextMenu={(event) => event.preventDefault()}
      >
        <Sparkles className="h-4 w-4 pointer-events-none" />
      </button>
    </div>
  );
}
