import { NextResponse } from "next/server";
import { EdlSchema } from "@/lib/schemas/edl";
import { requireProjectAccess } from "@/lib/server/auth";
import { readEdl, saveEdl } from "@/lib/server/project-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const access = requireProjectAccess(req, id);
  if ("response" in access) return access.response;
  return NextResponse.json({ edl: readEdl(id) });
}

export async function PUT(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const access = requireProjectAccess(req, id);
  if ("response" in access) return access.response;
  try {
    const body = await req.json();
    const parsed = EdlSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid EDL", details: parsed.error.flatten() },
        { status: 400 },
      );
    }
    const saved = saveEdl(id, parsed.data);
    return NextResponse.json({ edl: saved });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not save EDL" },
      { status: 400 },
    );
  }
}
