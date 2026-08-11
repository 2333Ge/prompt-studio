import { NextResponse, type NextRequest } from "next/server";
import { guardApiRequest } from "@/lib/auth/guard";

export async function middleware(request: NextRequest) {
  return (await guardApiRequest(request)) ?? NextResponse.next();
}

export const config = {
  matcher: ["/api/:path*"],
};
