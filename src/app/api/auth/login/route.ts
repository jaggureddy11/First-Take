import { NextResponse } from "next/server";
import { z } from "zod";
import {
  authenticateUser,
  buildSessionCookieHeader,
  checkLoginRateLimit,
  clearFailedLogins,
  createSession,
  getClientIp,
  getUserQuotaUsage,
  recordFailedLogin,
} from "@/lib/server/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const LoginSchema = z.object({
  email: z.string().email().max(160),
  password: z.string().min(1).max(200),
});

export async function POST(req: Request) {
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
  const rateKey = `${getClientIp(req)}:${email}`;
  const gate = checkLoginRateLimit(rateKey);
  if (!gate.allowed) {
    return NextResponse.json(
      { error: `Too many failed sign-in attempts. Try again in ${gate.retryAfterSec}s.` },
      { status: 429, headers: { "Retry-After": String(gate.retryAfterSec) } },
    );
  }

  const user = authenticateUser(email, parsed.data.password);
  if (!user) {
    recordFailedLogin(rateKey);
    return NextResponse.json({ error: "Incorrect email or password." }, { status: 401 });
  }

  clearFailedLogins(rateKey);
  const session = createSession(user.id);
  const res = NextResponse.json({ user, usage: getUserQuotaUsage(user) });
  res.headers.set("Set-Cookie", buildSessionCookieHeader(req, session.rawToken));
  return res;
}
