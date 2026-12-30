import { NextResponse } from "next/server";
import { applyTranscriptHeuristics } from "@/lib/edl";
import { TranscriptSchema } from "@/lib/schemas/transcript";
import { readProject, readTranscript, saveTranscript } from "@/lib/server/project-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    if (!readProject(id)) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }
    return NextResponse.json({ transcript: readTranscript(id) });
  } catch {
    return NextResponse.json({ error: "Invalid project ID" }, { status: 400 });
  }
}

export async function PUT(req: Request, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    if (!readProject(id)) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }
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
