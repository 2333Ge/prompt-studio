import { AwsClient } from "aws4fetch";

export interface R2Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  publicBaseUrl: string;
}

export function getR2Config(): R2Config | null {
  const accountId = process.env.R2_ACCOUNT_ID?.trim();
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim();
  const bucket = process.env.R2_BUCKET?.trim();
  const publicBaseUrl = process.env.R2_PUBLIC_BASE_URL?.trim().replace(/\/$/, "");

  if (!accountId || !accessKeyId || !secretAccessKey || !bucket || !publicBaseUrl) {
    return null;
  }

  return { accountId, accessKeyId, secretAccessKey, bucket, publicBaseUrl };
}

export function isR2Configured(): boolean {
  return getR2Config() !== null;
}

export const R2_OBJECT_PREFIX = "prompt-studio/";

function createR2Client(config: R2Config): AwsClient {
  return new AwsClient({
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    service: "s3",
    region: "auto",
  });
}

function extensionFor(file: File): string {
  const fromName = file.name.split(".").pop()?.toLowerCase();
  if (fromName && /^[a-z0-9]{2,5}$/.test(fromName)) return fromName;
  const mime = file.type.toLowerCase();
  if (mime === "image/jpeg") return "jpg";
  if (mime === "image/png") return "png";
  if (mime === "image/gif") return "gif";
  if (mime === "image/webp") return "webp";
  if (mime === "image/avif") return "avif";
  return "bin";
}

export async function uploadFileToR2(file: File): Promise<string> {
  const config = getR2Config();
  if (!config) {
    throw new Error("Cloudflare R2 is not configured");
  }

  const key = `${R2_OBJECT_PREFIX}${new Date().toISOString().slice(0, 10)}/${crypto.randomUUID()}.${extensionFor(file)}`;
  const endpoint = `https://${config.accountId}.r2.cloudflarestorage.com/${config.bucket}/${key}`;
  const client = createR2Client(config);

  const body = Buffer.from(await file.arrayBuffer());
  const signed = await client.sign(endpoint, {
    method: "PUT",
    headers: {
      "Content-Type": file.type || "application/octet-stream",
    },
  });

  // Pass (url, init) with a Buffer body instead of client.fetch(Request):
  // Next.js's patched fetch re-wraps Request inputs with `body: req.body` (a ReadableStream),
  // which causes undici to drop Content-Length and send chunked encoding (rejected by R2 with 411).
  const response = await fetch(endpoint, {
    method: "PUT",
    headers: signed.headers,
    body,
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => "");
    throw new Error(`R2 upload failed (${response.status})${detail ? `: ${detail}` : ""}`);
  }

  return `${config.publicBaseUrl}/${key}`;
}

export interface R2PrefixUsage {
  objectCount: number;
  totalBytes: number;
  last7Days: { objectCount: number; bytes: number };
}

const LIST_PAGE_SIZE = 1000;
const LIST_PAGE_CAP = 50;

export async function listR2PrefixUsage(prefix = R2_OBJECT_PREFIX): Promise<R2PrefixUsage> {
  const config = getR2Config();
  if (!config) {
    throw new Error("Cloudflare R2 is not configured");
  }

  const client = createR2Client(config);
  const since = Date.now() - 7 * 24 * 60 * 60 * 1000;
  let objectCount = 0;
  let totalBytes = 0;
  let recentCount = 0;
  let recentBytes = 0;
  let continuationToken: string | undefined;

  for (let page = 0; page < LIST_PAGE_CAP; page += 1) {
    const url = new URL(
      `https://${config.accountId}.r2.cloudflarestorage.com/${config.bucket}`,
    );
    url.searchParams.set("list-type", "2");
    url.searchParams.set("prefix", prefix);
    url.searchParams.set("max-keys", String(LIST_PAGE_SIZE));
    if (continuationToken) {
      url.searchParams.set("continuation-token", continuationToken);
    }

    const response = await client.fetch(url.toString(), { method: "GET" });
    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      throw new Error(`R2 list failed (${response.status})${detail ? `: ${detail}` : ""}`);
    }

    const xml = await response.text();
    const parsed = parseListObjectsV2(xml);
    for (const object of parsed.objects) {
      objectCount += 1;
      totalBytes += object.size;
      if (object.lastModifiedMs !== null && object.lastModifiedMs >= since) {
        recentCount += 1;
        recentBytes += object.size;
      }
    }

    if (!parsed.truncated || !parsed.nextToken) break;
    continuationToken = parsed.nextToken;
  }

  return {
    objectCount,
    totalBytes,
    last7Days: { objectCount: recentCount, bytes: recentBytes },
  };
}

function parseListObjectsV2(xml: string): {
  objects: Array<{ size: number; lastModifiedMs: number | null }>;
  truncated: boolean;
  nextToken: string | undefined;
} {
  const objects: Array<{ size: number; lastModifiedMs: number | null }> = [];
  for (const match of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
    const block = match[1];
    const size = Number(block.match(/<Size>(\d+)<\/Size>/)?.[1] ?? 0);
    const lastModified = block.match(/<LastModified>([^<]+)<\/LastModified>/)?.[1];
    const lastModifiedMs = lastModified ? Date.parse(lastModified) : NaN;
    objects.push({
      size: Number.isFinite(size) ? size : 0,
      lastModifiedMs: Number.isFinite(lastModifiedMs) ? lastModifiedMs : null,
    });
  }

  return {
    objects,
    truncated: /<IsTruncated>\s*true\s*<\/IsTruncated>/i.test(xml),
    nextToken: decodeXmlText(
      xml.match(/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/)?.[1],
    ),
  };
}

function decodeXmlText(value: string | undefined): string | undefined {
  if (!value) return undefined;
  return value
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}
