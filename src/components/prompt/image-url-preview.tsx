"use client";

import { useEffect, useState } from "react";
import { ImageIcon, Link2Off } from "lucide-react";
import { cn } from "@/lib/utils";

const PREVIEW_DEBOUNCE_MS = 400;

interface ImageUrlPreviewProps {
  url: string;
  className?: string;
  frameClassName?: string;
}

export function ImageUrlPreview({
  url,
  className,
  frameClassName = "h-36",
}: ImageUrlPreviewProps) {
  const trimmed = url.trim();
  const [previewUrl, setPreviewUrl] = useState("");
  const [status, setStatus] = useState<"idle" | "loading" | "ok" | "error">("idle");

  useEffect(() => {
    if (!trimmed) {
      setPreviewUrl("");
      setStatus("idle");
      return;
    }

    setPreviewUrl("");
    setStatus("loading");
    const timer = window.setTimeout(() => {
      setPreviewUrl(trimmed);
    }, PREVIEW_DEBOUNCE_MS);

    return () => window.clearTimeout(timer);
  }, [trimmed]);

  const syncImgStatus = (img: HTMLImageElement | null) => {
    if (!img) return;
    if (!img.complete) return;
    setStatus(img.naturalWidth > 0 ? "ok" : "error");
  };

  return (
    <div
      className={cn(
        "relative flex items-center justify-center overflow-hidden rounded-lg border border-dashed bg-muted/30",
        frameClassName,
        status === "ok" && "border-solid bg-background",
        className,
      )}
    >
      {status === "idle" && (
        <div className="flex flex-col items-center gap-1.5 px-3 text-muted-foreground">
          <ImageIcon className="h-5 w-5 opacity-50" />
          <p className="text-xs">输入图片地址后预览</p>
        </div>
      )}

      {status === "error" && (
        <div className="flex flex-col items-center gap-1.5 px-3 text-center text-muted-foreground">
          <Link2Off className="h-5 w-5 opacity-50" />
          <p className="text-xs">无法加载图片，请检查地址</p>
        </div>
      )}

      {previewUrl && status !== "error" && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={previewUrl}
          ref={syncImgStatus}
          src={previewUrl}
          alt=""
          className={cn(
            "max-h-full max-w-full object-contain transition-opacity duration-150",
            status === "ok" ? "opacity-100" : "opacity-0",
          )}
          onLoad={() => setStatus("ok")}
          onError={() => setStatus("error")}
        />
      )}

      {status === "loading" && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="h-1.5 w-16 overflow-hidden rounded-full bg-muted">
            <div className="h-full w-1/2 animate-pulse rounded-full bg-muted-foreground/30" />
          </div>
        </div>
      )}
    </div>
  );
}
