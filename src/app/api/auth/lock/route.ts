import { NextResponse } from "next/server";
import { SITE_ACCESS_COOKIE } from "@/lib/auth/site-access";

export const runtime = "nodejs";

export async function POST() {
  const response = NextResponse.json({ ok: true, unlocked: false });
  response.cookies.set({
    name: SITE_ACCESS_COOKIE,
    value: "",
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
  return response;
}
