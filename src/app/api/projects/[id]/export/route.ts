import { NextResponse } from "next/server";
import { z } from "zod";
import { createDefaultEdl } from "@/lib/edl";
import { AspectRatioSchema } from "@/lib/framing";
import {
  formatFriendlyServiceError,
  getUserQuotaUsage,
  recordExportUsage,
  requireProjectAccess,
} from "@/lib/server/auth";
import { FfmpegRenderer } from "@/lib/server/ffmpeg-renderer";
import { enqueueJob } from "@/lib/server/jobs";
import {
  appendExportRecord,
  getProjectExportsDir,
  getProjectSourcePath,
  readEdl,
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
  const { id } = await ctx.params;
  const access = requireProjectAccess(req, id);
  if ("response" in access) return access.response;
  const { user, project } = access;

  try {
    if (!project.sourceMedia) {
      return NextResponse.json({ error: "No recording attached to export." }, { status: 400 });
    }
    const usage = getUserQuotaUsage(user);
    if (usage.storageBytesUsed >= usage.storageLimitBytes) {
      return NextResponse.json(
        { error: "Storage limit reached. Delete old exports or projects before exporting." },
        { status: 507 },
      );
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

    const job = enqueueJob(
      id,
      "export",
      "Queued for export…",
      async (handle) => {
        try {
          const renderer = new FfmpegRenderer();
          const exportsDone = [];
          const ratios = parsed.data.ratios;
          for (let i = 0; i < ratios.length; i++) {
            const curUsage = getUserQuotaUsage(user);
            if (curUsage.storageBytesUsed >= curUsage.storageLimitBytes) {
              throw new Error("Storage limit reached. Delete old exports or projects before exporting.");
            }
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
              signal: handle.signal,
              onProgress: (pct, stage) => {
                const overall = Math.round(((i + pct / 100) / ratios.length) * 100);
                handle.update(overall, `[${ratio}] ${stage}`);
              },
            });
            appendExportRecord(id, rec);
            exportsDone.push(rec);
          }
          recordExportUsage(user.id);
          handle.complete({ exports: exportsDone });
        } catch (err) {
          const friendly = formatFriendlyServiceError(err);
          handle.fail(new Error(friendly.message));
        }
      },
      user.id,
    );

    return NextResponse.json({ jobId: job.id, status: job.status }, { status: 202 });
  } catch (err) {
    const friendly = formatFriendlyServiceError(err);
    return NextResponse.json({ error: friendly.message }, { status: friendly.status });
  }
}
