import { NextResponse } from "next/server";
import { z } from "zod";
import { createDefaultEdl } from "@/lib/edl";
import { AspectRatioSchema } from "@/lib/framing";
import { FfmpegRenderer } from "@/lib/server/ffmpeg-renderer";
import { createJob } from "@/lib/server/jobs";
import {
  appendExportRecord,
  getProjectExportsDir,
  getProjectSourcePath,
  readEdl,
  readProject,
  readTranscript,
  resolveSafeAssetPath,
} from "@/lib/server/project-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ExportBodySchema = z.object({
  ratios: z.array(AspectRatioSchema).min(1).max(4),
  burnCaptions: z.boolean().default(true),
  normalizeLoudness: z.boolean().default(true),
  thumbnailTimeSec: z.number().min(0).nullable().default(0.5),
  thumbnailTitle: z.string().max(120).nullable().default(null),
  cropOffsetX: z.number().min(0).max(1).optional(),
  cropOffsetY: z.number().min(0).max(1).optional(),
});

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const project = readProject(id);
    if (!project) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }
    if (!project.sourceMedia) {
      return NextResponse.json({ error: "No recording attached to export." }, { status: 400 });
    }
    const body = await req.json();
    const parsed = ExportBodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid export options" }, { status: 400 });
    }

    const sourcePath = getProjectSourcePath(id, project.sourceMedia.filename);
    const outputDir = getProjectExportsDir(id);
    const transcript = readTranscript(id);
    const edl =
      readEdl(id) ??
      createDefaultEdl(
        project.framing.aspectRatio,
        Math.max(0.5, project.sourceMedia.durationMs / 1000),
      );
    const musicPath = project.brand.musicTrack
      ? resolveSafeAssetPath(id, project.brand.musicTrack.filename)
      : null;

    const job = createJob(id, "export", "Preparing export…");
    const renderer = new FfmpegRenderer();

    void (async () => {
      const exportsDone = [];
      const ratios = parsed.data.ratios;
      for (let i = 0; i < ratios.length; i++) {
        const ratio = ratios[i]!;
        const rec = await renderer.render({
          projectId: id,
          sourcePath,
          outputDir,
          ratio,
          cropOffsetX: parsed.data.cropOffsetX ?? project.framing.cropOffsetX,
          cropOffsetY: parsed.data.cropOffsetY ?? project.framing.cropOffsetY,
          sourceRotationDeg: project.framing.rotationDeg,
          edl: { ...edl, ratio },
          transcript,
          brand: project.brand,
          burnCaptions: parsed.data.burnCaptions,
          normalizeLoudness: parsed.data.normalizeLoudness,
          thumbnailTimeSec: parsed.data.thumbnailTimeSec,
          thumbnailTitle: parsed.data.thumbnailTitle,
          musicPath,
          signal: job.signal,
          onProgress: (pct, stage) => {
            const overall = Math.round(((i + pct / 100) / ratios.length) * 100);
            job.update(overall, `[${ratio}] ${stage}`);
          },
        });
        appendExportRecord(id, rec);
        exportsDone.push(rec);
      }
      job.complete({ exports: exportsDone });
    })().catch((err) => job.fail(err));

    return NextResponse.json({ jobId: job.id }, { status: 202 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not start export" },
      { status: 500 },
    );
  }
}
