import { NextResponse } from "next/server";
import { z } from "zod";
import {
  adminResetUserPassword,
  adminUpdateUser,
  deleteUserAndAllData,
  requireOwner,
  UserStatusSchema,
} from "@/lib/server/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const PatchUserSchema = z.object({
  action: z.enum(["update", "reset_password"]).default("update"),
  status: UserStatusSchema.optional(),
  monthlyCaptionMinutesLimit: z.number().int().min(1).max(10000).optional(),
  monthlyAiRequestsLimit: z.number().int().min(1).max(10000).optional(),
  storageLimitGb: z.number().min(0.1).max(100).optional(),
  maxVideoSeconds: z.number().int().min(30).max(3600).optional(),
});

export async function PATCH(req: Request, ctx: Ctx) {
  const auth = requireOwner(req);
  if ("response" in auth) return auth.response;
  const { id } = await ctx.params;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const parsed = PatchUserSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid user update payload." }, { status: 400 });
  }

  try {
    if (parsed.data.action === "reset_password") {
      const reset = adminResetUserPassword(id);
      return NextResponse.json({ ok: true, tempPassword: reset.tempPassword });
    }
    const updated = adminUpdateUser(id, {
      status: parsed.data.status,
      monthlyCaptionMinutesLimit: parsed.data.monthlyCaptionMinutesLimit,
      monthlyAiRequestsLimit: parsed.data.monthlyAiRequestsLimit,
      storageLimitBytes: parsed.data.storageLimitGb
        ? Math.round(parsed.data.storageLimitGb * 1024 * 1024 * 1024)
        : undefined,
      maxVideoSeconds: parsed.data.maxVideoSeconds,
    });
    if (!updated) {
      return NextResponse.json({ error: "User not found." }, { status: 404 });
    }
    return NextResponse.json({ user: updated });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not update user." },
      { status: 400 },
    );
  }
}

export async function DELETE(req: Request, ctx: Ctx) {
  const auth = requireOwner(req);
  if ("response" in auth) return auth.response;
  const { id } = await ctx.params;
  try {
    const result = deleteUserAndAllData(id);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not delete user." },
      { status: 400 },
    );
  }
}
