import { NextResponse } from "next/server";
import { z } from "zod";
import { AspectRatioSchema } from "@/lib/framing";
import {
  formatFriendlyServiceError,
  getUserQuotaUsage,
  requireProjectAccess,
} from "@/lib/server/auth";
import { buildExportRunner, type ExportRetrySpec } from "@/lib/server/job-runners";
import { countUserActiveJobs, enqueueJob, MAX_ACTIVE_JOBS_PER_USER } from "@/lib/server/jobs";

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
    if (project.mediaPurgedAtIso) {
      return NextResponse.json(
        { error: "This video's media expired after the retention window. Record or import a new clip to export." },
        { status: 410 },
      );
    }
    if (
      user.role !== "owner" &&
      countUserActiveJobs(user.id, "export") >= MAX_ACTIVE_JOBS_PER_USER.export
    ) {
      return NextResponse.json(
        { error: "You already have exports queued. Wait for one to finish before adding another." },
        { status: 429 },
      );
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

    const spec: ExportRetrySpec = {
      ratios: parsed.data.ratios,
      burnCaptions: parsed.data.burnCaptions,
      normalizeLoudness: parsed.data.normalizeLoudness,
      thumbnailTimeSec: parsed.data.thumbnailTimeSec,
      thumbnailTitle: parsed.data.thumbnailTitle,
      cropOffsetX: parsed.data.cropOffsetX,
      cropOffsetY: parsed.data.cropOffsetY,
    };

    const job = enqueueJob(
      id,
      "export",
      "Queued for export…",
      buildExportRunner(id, user.id, spec),
      user.id,
      spec,
    );

    return NextResponse.json(
      { jobId: job.id, status: job.status, queuePosition: job.queuePosition ?? 0 },
      { status: 202 },
    );
  } catch (err) {
    const friendly = formatFriendlyServiceError(err);
    return NextResponse.json({ error: friendly.message }, { status: friendly.status });
  }
}
