import { NextResponse } from "next/server";
import { z } from "zod";
import {
  authenticateUserAsync,
  buildSessionCookieHeader,
  checkMultiLoginRateLimit,
  clearMultiFailedLogins,
  createSession,
  getClientIp,
  getUserQuotaUsage,
  recordMultiFailedLogin,
} from "@/lib/server/auth";
import { assertSameOrigin } from "@/lib/server/csrf";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LoginSchema = z.object({
  email: z.string().email().max(160),
  password: z.string().min(1).max(200),
});

export async function POST(req: Request) {
  const csrfFail = assertSameOrigin(req);
  if (csrfFail) return csrfFail;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = LoginSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Enter your email and password." }, { status: 400 });
  }

  const email = parsed.data.email.trim().toLowerCase();
  const ip = getClientIp(req);
  const gate = checkMultiLoginRateLimit(ip, email);
  if (!gate.allowed) {
    return NextResponse.json(
      { error: `Too many failed sign-in attempts. Try again in ${gate.retryAfterSec}s.` },
      { status: 429, headers: { "Retry-After": String(gate.retryAfterSec) } },
    );
  }

  const result = await authenticateUserAsync(email, parsed.data.password);
  if (!result.user) {
    recordMultiFailedLogin(ip, email);
    if (result.statusReason === "pending") {
      return NextResponse.json(
        { error: "Your account is waiting for owner approval." },
        { status: 403 },
      );
    }
    if (result.statusReason === "disabled") {
      return NextResponse.json(
        { error: "This account has been disabled. Contact the studio owner." },
        { status: 403 },
      );
    }
    return NextResponse.json({ error: "Incorrect email or password." }, { status: 401 });
  }

  clearMultiFailedLogins(ip, email);
  const session = createSession(result.user.id);
  const res = NextResponse.json({ user: result.user, usage: getUserQuotaUsage(result.user) });
  res.headers.set("Set-Cookie", buildSessionCookieHeader(req, session.rawToken));
  return res;
}
