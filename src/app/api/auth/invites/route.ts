import { NextResponse } from "next/server";
import { z } from "zod";
import { createInvite, readInvites, requireUser, revokeInvite } from "@/lib/server/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CreateInviteSchema = z.object({
  emailHint: z.string().email().max(160).optional(),
  monthlyCaptionMinutesLimit: z.number().int().min(5).max(2000).optional(),
  storageLimitGb: z.number().min(0.5).max(50).optional(),
});

export async function GET(req: Request) {
  const auth = requireUser(req);
  if ("response" in auth) return auth.response;
  if (auth.user.role !== "owner") {
    return NextResponse.json({ error: "Only the workspace owner can manage invites." }, { status: 403 });
  }
  return NextResponse.json({ invites: readInvites() });
}

export async function POST(req: Request) {
  const auth = requireUser(req);
  if ("response" in auth) return auth.response;
  if (auth.user.role !== "owner") {
    return NextResponse.json({ error: "Only the workspace owner can create invites." }, { status: 403 });
  }
  const body = await req.json().catch(() => ({}));
  const parsed = CreateInviteSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid invite options" }, { status: 400 });
  }
  const invite = createInvite({
    createdBy: auth.user.id,
    emailHint: parsed.data.emailHint,
    monthlyCaptionMinutesLimit: parsed.data.monthlyCaptionMinutesLimit,
    storageLimitBytes: parsed.data.storageLimitGb
      ? Math.round(parsed.data.storageLimitGb * 1024 * 1024 * 1024)
      : undefined,
  });
  return NextResponse.json({ invite }, { status: 201 });
}

export async function DELETE(req: Request) {
  const auth = requireUser(req);
  if ("response" in auth) return auth.response;
  if (auth.user.role !== "owner") {
    return NextResponse.json({ error: "Only the workspace owner can revoke invites." }, { status: 403 });
  }
  const url = new URL(req.url);
  const code = url.searchParams.get("code") || "";
  if (!code || !revokeInvite(code)) {
    return NextResponse.json({ error: "Invite not found or already used." }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
