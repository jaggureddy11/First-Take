import { NextResponse } from "next/server";
import {
  buildClearSessionCookieHeader,
  extractSessionToken,
  revokeSessionToken,
} from "@/lib/server/auth";
import { assertSameOrigin } from "@/lib/server/csrf";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const csrfFail = assertSameOrigin(req);
  if (csrfFail) return csrfFail;
  revokeSessionToken(extractSessionToken(req));
  const res = NextResponse.json({ ok: true });
  res.headers.set("Set-Cookie", buildClearSessionCookieHeader(req));
  return res;
}
