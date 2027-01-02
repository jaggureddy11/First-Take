import { NextResponse } from "next/server";
import { z } from "zod";
import { CaptionLanguageSchema } from "@/lib/schemas/transcript";
import {
  checkGlobalCaptionCap,
  formatFriendlyServiceError,
  getUserQuotaUsage,
  requireProjectAccess,
  reserveCaptionSeconds,
} from "@/lib/server/auth";
import { buildTranscribeRunner, type TranscribeRetrySpec } from "@/lib/server/job-runners";
import { countUserActiveJobs, enqueueJob, MAX_ACTIVE_JOBS_PER_USER } from "@/lib/server/jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TranscribeBodySchema = z.object({
  language: CaptionLanguageSchema.default("en"),
  tier: z.enum(["draft", "accurate"]).default("draft"),
  customWords: z.array(z.string().max(60)).max(50).default([]),
  applyDictionary: z.boolean().default(false),
});

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const access = requireProjectAccess(req, id);
  if ("response" in access) return access.response;
  const { user, project } = access;

  try {
    if (!project.sourceMedia) {
      return NextResponse.json({ error: "Record or import a video first before captioning." }, { status: 400 });
    }
    if (project.mediaPurgedAtIso) {
      return NextResponse.json(
        { error: "This video's media expired after the retention window. Record or import a new clip." },
        { status: 410 },
      );
    }
    const body = await req.json().catch(() => ({}));
    const parsed = TranscribeBodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid transcription settings" }, { status: 400 });
    }

    const estSec = Math.max(1, project.sourceMedia.durationMs / 1000);
    const maxSec = user.maxVideoSeconds ?? (user.role === "owner" ? 600 : 180);
    if (user.role !== "owner" && estSec > maxSec + 1) {
      return NextResponse.json(
        {
          error: `Videos are limited to ${Math.round(maxSec / 60)} minutes on this free studio. Trim your clip and try again.`,
        },
        { status: 400 },
      );
    }

    if (
      user.role !== "owner" &&
      countUserActiveJobs(user.id, "transcribe") >= MAX_ACTIVE_JOBS_PER_USER.transcribe
    ) {
      return NextResponse.json(
        { error: "You already have captions running. Wait for them to finish before starting another." },
        { status: 429 },
      );
    }

    const useSarvam = Boolean(process.env.SARVAM_API_KEY?.trim());
    let reservationId: string | null = null;
    if (useSarvam) {
      const globalCap = checkGlobalCaptionCap(estSec);
      if (!globalCap.ok) {
        return NextResponse.json({ error: globalCap.error }, { status: 429 });
      }
      const resv = reserveCaptionSeconds(user, estSec);
      if (!resv) {
        const usage = getUserQuotaUsage(user);
        return NextResponse.json(
          {
            error: `Monthly caption limit reached (${usage.captionMinutesUsed} / ${usage.monthlyCaptionMinutesLimit} min used). You can still type or edit captions manually and export.`,
          },
          { status: 429 },
        );
      }
      reservationId = resv.reservationId;
    }

    const spec: TranscribeRetrySpec = {
      language: parsed.data.language,
      tier: parsed.data.tier,
      customWords: parsed.data.customWords,
      applyDictionary: parsed.data.applyDictionary,
    };

    const job = enqueueJob(
      id,
      "transcribe",
      "Queued for captions…",
      buildTranscribeRunner(id, user.id, spec, reservationId),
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
