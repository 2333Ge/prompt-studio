import { isSiteAccessRequiredResponse } from "@/lib/auth/client";

export interface MediaItem {
  id: string;
  url: string;
  name: string;
  createdAt: string;
}

export interface MediaStorageAdapter {
  upload(file: File): Promise<string>;
  list(prefix?: string): Promise<MediaItem[]>;
  delete?(id: string): Promise<void>;
}

export class LocalMediaStorageAdapter implements MediaStorageAdapter {
  async upload(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
  }

  async list(): Promise<MediaItem[]> {
    return [];
  }
}

/** Uploads via Next.js API → Cloudflare R2; returns public URL. */
export class CloudflareR2StorageAdapter implements MediaStorageAdapter {
  async upload(file: File): Promise<string> {
    const formData = new FormData();
    formData.append("file", file);

    const response = await fetch("/api/media/upload", {
      method: "POST",
      credentials: "same-origin",
      body: formData,
    });

    const payload = (await response.json().catch(() => null)) as {
      url?: string;
      error?: string;
      code?: string;
    } | null;
    if (isSiteAccessRequiredResponse(response, payload)) {
      throw new Error("需要先在设置页解锁站点接口访问");
    }
    if (!response.ok || !payload?.url) {
      throw new Error(payload?.error || `Upload failed (${response.status})`);
    }
    return payload.url;
  }

  async list(): Promise<MediaItem[]> {
    return [];
  }
}


export const mediaStorageAdapter: MediaStorageAdapter = new CloudflareR2StorageAdapter();

export async function fetchMediaUploadConfigured(): Promise<boolean> {
  try {
    const response = await fetch("/api/media/status", { credentials: "same-origin" });
    if (!response.ok) return false;
    const payload = (await response.json()) as { configured?: boolean };
    return Boolean(payload.configured);
  } catch {
    return false;
  }
}

export const IMAGE_URL_PATTERN = /https?:\/\/[^\s"'<>]+\.(?:png|jpe?g|gif|webp|avif)(?:\?[^\s"'<>]*)?/gi;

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
