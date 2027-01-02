import { NextResponse } from "next/server";
import { z } from "zod";
import {
  buildSessionCookieHeader,
  checkLoginRateLimit,
  createSession,
  getClientIp,
  getUserQuotaUsage,
  recordFailedLogin,
  registerPublicUser,
} from "@/lib/server/auth";
import { assertSameOrigin } from "@/lib/server/csrf";
import { verifyTurnstile } from "@/lib/server/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const RegisterSchema = z.object({
  inviteCode: z.string().max(80).optional(),
  name: z.string().min(1).max(80),
  email: z.string().email().max(160),
  password: z.string().min(8).max(200),
  turnstileToken: z.string().max(4096).optional(),
});

export async function POST(req: Request) {
  const csrfFail = assertSameOrigin(req);
  if (csrfFail) return csrfFail;

  const ip = getClientIp(req);
  const rateKey = `reg:${ip}`;
  const gate = checkLoginRateLimit(rateKey, 10);
  if (!gate.allowed) {
    return NextResponse.json(
      { error: `Too many sign-up attempts. Wait ${gate.retryAfterSec}s and try again.` },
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
      { error: "Enter your name, a valid email, and a strong password (at least 10 characters)." },
      { status: 400 },
    );
  }

  const turnstileOk = await verifyTurnstile(parsed.data.turnstileToken, ip);
  if (!turnstileOk) {
    recordFailedLogin(rateKey);
    return NextResponse.json(
      { error: "Bot check failed. Please complete the verification and try again." },
      { status: 400 },
    );
  }

  try {
    const { user, pending } = registerPublicUser({
      name: parsed.data.name,
      email: parsed.data.email,
      password: parsed.data.password,
      inviteCode: parsed.data.inviteCode,
    });
    if (pending) {
      return NextResponse.json(
        {
          pending: true,
          message: "Request received. The studio owner will approve your account before you can sign in.",
        },
        { status: 202 },
      );
    }
    const session = createSession(user.id);
    const res = NextResponse.json(
      { user, pending: false, usage: getUserQuotaUsage(user) },
      { status: 201 },
    );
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
