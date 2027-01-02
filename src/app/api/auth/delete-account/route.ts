import { NextResponse } from "next/server";
import { z } from "zod";
import {
  buildClearSessionCookieHeader,
  deleteUserAndAllData,
  readUsers,
  requireUser,
  verifyPasswordAsync,
} from "@/lib/server/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DeleteAccountSchema = z.object({
  password: z.string().min(1).max(200),
  confirmText: z.literal("DELETE"),
});

export async function POST(req: Request) {
  const auth = requireUser(req);
  if ("response" in auth) return auth.response;

  if (auth.user.role === "owner") {
    return NextResponse.json(
      { error: "Owner account cannot be deleted from inside the app. Remove server data directly if needed." },
      { status: 400 },
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const parsed = DeleteAccountSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Enter your password and type DELETE to confirm permanent removal." },
      { status: 400 },
    );
  }

  const stored = readUsers().find((u) => u.id === auth.user.id);
  if (!stored) {
    return NextResponse.json({ error: "Account not found." }, { status: 404 });
  }
  const ok = await verifyPasswordAsync(parsed.data.password, stored.passwordHash);
  if (!ok) {
    return NextResponse.json({ error: "Incorrect password." }, { status: 401 });
  }

  const result = deleteUserAndAllData(auth.user.id);
  const res = NextResponse.json({ ok: true, deletedProjects: result.deletedProjects });
  res.headers.set("Set-Cookie", buildClearSessionCookieHeader(req));
  return res;
}
