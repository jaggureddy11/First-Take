import { NextResponse } from "next/server";
import { z } from "zod";
import {
  buildSessionCookieHeader,
  createOwnerUser,
  createSession,
  getUserQuotaUsage,
  hasAnyUsers,
  verifyAdminSetupToken,
} from "@/lib/server/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SetupSchema = z.object({
  name: z.string().min(1).max(80),
  email: z.string().email().max(160),
  password: z.string().min(8).max(200),
  setupToken: z.string().max(200).optional(),
});

export async function POST(req: Request) {
  if (hasAnyUsers()) {
    return NextResponse.json(
      { error: "Owner account is already set up. Use an invite code to join." },
      { status: 403 },
    );
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = SetupSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Enter a name, valid email, and password (at least 8 characters)." },
      { status: 400 },
    );
  }
  if (!verifyAdminSetupToken(parsed.data.setupToken || "")) {
    return NextResponse.json({ error: "Invalid setup token." }, { status: 403 });
  }

  try {
    const user = createOwnerUser({
      name: parsed.data.name,
      email: parsed.data.email,
      password: parsed.data.password,
    });
    const session = createSession(user.id);
    const res = NextResponse.json({ user, usage: getUserQuotaUsage(user) }, { status: 201 });
    res.headers.set("Set-Cookie", buildSessionCookieHeader(req, session.rawToken));
    return res;
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not create owner account." },
      { status: 400 },
    );
  }
}
