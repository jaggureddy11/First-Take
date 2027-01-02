import { NextResponse } from "next/server";
import { applyTranscriptHeuristics } from "@/lib/edl";
import { TranscriptSchema } from "@/lib/schemas/transcript";
import { requireProjectAccess } from "@/lib/server/auth";
import { readTranscript, saveTranscript } from "@/lib/server/project-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const access = requireProjectAccess(req, id);
  if ("response" in access) return access.response;
  return NextResponse.json({ transcript: readTranscript(id) });
}

export async function PUT(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const access = requireProjectAccess(req, id);
  if ("response" in access) return access.response;
  try {
    const body = await req.json();
    const parsed = TranscriptSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid transcript", details: parsed.error.flatten() },
        { status: 400 },
      );
    }
    const saved = saveTranscript(id, applyTranscriptHeuristics(parsed.data));
    return NextResponse.json({ transcript: saved });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not save transcript" },
      { status: 400 },
    );
  }
}
