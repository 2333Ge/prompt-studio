import { NextResponse } from "next/server";
import { isR2Configured } from "@/lib/storage/r2-server";

export const runtime = "nodejs";

export function GET() {
  return NextResponse.json({ configured: isR2Configured() });
}
