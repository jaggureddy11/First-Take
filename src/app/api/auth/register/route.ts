import { NextResponse } from "next/server";
import { z } from "zod";
import {
  buildSessionCookieHeader,
  checkLoginRateLimit,
  createSession,
  getClientIp,
  getUserQuotaUsage,
  recordFailedLogin,
  registerWithInvite,
} from "@/lib/server/auth";
import { assertSameOrigin } from "@/lib/server/csrf";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const RegisterSchema = z.object({
  inviteCode: z.string().min(8).max(80),
  name: z.string().min(1).max(80),
  email: z.string().email().max(160),
  password: z.string().min(8).max(200),
});

export async function POST(req: Request) {
  const csrfFail = assertSameOrigin(req);
  if (csrfFail) return csrfFail;

  const rateKey = `reg:${getClientIp(req)}`;
  const gate = checkLoginRateLimit(rateKey, 10);
  if (!gate.allowed) {
    return NextResponse.json(
      { error: `Too many attempts. Wait ${gate.retryAfterSec}s and try again.` },
      { status: 429, headers: { "Retry-After": String(gate.retryAfterSec) } },
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = RegisterSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Enter a valid invite code, name, email, and password (at least 8 characters)." },
      { status: 400 },
    );
  }

  try {
    const user = registerWithInvite(parsed.data);
    const session = createSession(user.id);
    const res = NextResponse.json({ user, usage: getUserQuotaUsage(user) }, { status: 201 });
    res.headers.set("Set-Cookie", buildSessionCookieHeader(req, session.rawToken));
    return res;
  } catch (err) {
    recordFailedLogin(rateKey);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not create account." },
      { status: 400 },
    );
  }
}
