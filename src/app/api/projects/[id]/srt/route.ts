import { NextResponse } from "next/server";
import { buildCaptionCues, createDefaultEdl, formatSrt, resolveEdlEvents } from "@/lib/edl";
import { requireProjectAccess } from "@/lib/server/auth";
import { readEdl, readTranscript } from "@/lib/server/project-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const access = requireProjectAccess(req, id);
  if ("response" in access) return access.response;
  const project = access.project;
  const transcript = readTranscript(id);
  if (!transcript) return NextResponse.json({ error: "No captions yet" }, { status: 404 });
  const edl =
    readEdl(id) ??
    createDefaultEdl(
      project.framing.aspectRatio,
      Math.max(0.5, transcript.audioDurationSec),
    );
  const resolved = resolveEdlEvents(edl, transcript.words);
  const cues = buildCaptionCues(resolved.mappedWords, edl.ratio, project.brand.captionWordsPerLine);
  return new Response(formatSrt(cues), {
    status: 200,
    headers: {
      "Content-Type": "application/x-subrip; charset=utf-8",
      "Content-Disposition": `attachment; filename="${project.id}.srt"`,
    },
  });
}
