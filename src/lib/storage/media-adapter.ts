import { isSiteAccessRequiredResponse } from "@/lib/auth/client";
import { requestSameOrigin } from "@/lib/http/client";

export interface MediaStorageAdapter {
  upload(file: File): Promise<string>;
}

/** Uploads via Next.js API → Cloudflare R2; returns public URL. */
export class CloudflareR2StorageAdapter implements MediaStorageAdapter {
  async upload(file: File): Promise<string> {
    const formData = new FormData();
    formData.append("file", file);

    const { response, payload } = await requestSameOrigin("/api/media/upload", {
      method: "POST",
      body: formData,
    });

    if (isSiteAccessRequiredResponse(response, payload as { code?: string } | null)) {
      throw new Error("需要先在设置页解锁站点接口访问");
    }
    if (!response.ok || !payload?.url) {
      throw new Error((payload?.error as string) || `Upload failed (${response.status})`);
    }
    return payload.url as string;
  }
}

export const mediaStorageAdapter: MediaStorageAdapter = new CloudflareR2StorageAdapter();

let mediaUploadConfiguredPromise: Promise<boolean> | null = null;

export async function fetchMediaUploadConfigured(): Promise<boolean> {
  if (!mediaUploadConfiguredPromise) {
    mediaUploadConfiguredPromise = (async () => {
      try {
        const { response, payload } = await requestSameOrigin("/api/media/status");
        if (!response.ok) return false;
        return Boolean(payload?.configured);
      } catch {
        return false;
      }
    })();
  }
  return mediaUploadConfiguredPromise;
}

const IMAGE_URL_PATTERN = /https?:\/\/[^\s"'<>]+\.(?:png|jpe?g|gif|webp|avif)(?:\?[^\s"'<>]*)?/gi;

export function extractImageUrls(text: string): string[] {
  return Array.from(new Set(text.match(IMAGE_URL_PATTERN) ?? []));
}

export function mergeImageUrls(...lists: Array<string[] | undefined>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const list of lists) {
    for (const raw of list ?? []) {
      const url = raw.trim();
      if (!url || seen.has(url)) continue;
      seen.add(url);
      out.push(url);
    }
  }
  return out;
}

export function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value.trim());
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}
