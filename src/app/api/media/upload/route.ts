import { NextResponse } from "next/server";
import { withSiteAccess } from "@/lib/auth/server";
import { jsonError, jsonServerError } from "@/lib/api/http";
import { isR2Configured, uploadFileToR2 } from "@/lib/storage/r2-server";

export const runtime = "nodejs";

const MAX_BYTES = 10 * 1024 * 1024;
const ALLOWED_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "image/avif",
]);

export const POST = withSiteAccess(async (request: Request) => {
  if (!isR2Configured()) {
    return jsonError("Cloudflare R2 is not configured", 503);
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return jsonError("Invalid multipart body", 400);
  }

  const file = formData.get("file");
  if (!(file instanceof File)) {
    return jsonError("Missing file field", 400);
  }

  if (file.size <= 0 || file.size > MAX_BYTES) {
    return jsonError("File must be between 1 byte and 10MB", 400);
  }

  if (file.type && !ALLOWED_TYPES.has(file.type)) {
    return jsonError("Only image uploads are allowed", 400);
  }

  try {
    const url = await uploadFileToR2(file);
    return NextResponse.json({ url });
  } catch (error) {
    return jsonServerError(error, "Upload failed");
  }
});
