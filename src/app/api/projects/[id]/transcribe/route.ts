import { NextResponse } from "next/server";
import { z } from "zod";
import { CaptionLanguageSchema } from "@/lib/schemas/transcript";
import {
  formatFriendlyServiceError,
  getUserQuotaUsage,
  requireProjectAccess,
  reserveCaptionSeconds,
} from "@/lib/server/auth";
import { buildTranscribeRunner, type TranscribeRetrySpec } from "@/lib/server/job-runners";
import { enqueueJob } from "@/lib/server/jobs";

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
      return NextResponse.json({ error: "Record a video first before captioning." }, { status: 400 });
    }
    const body = await req.json().catch(() => ({}));
    const parsed = TranscribeBodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid transcription settings" }, { status: 400 });
    }

    const useSarvam = Boolean(process.env.SARVAM_API_KEY?.trim());
    const estSec = Math.max(1, project.sourceMedia.durationMs / 1000);
    let reservationId: string | null = null;
    if (useSarvam) {
      const resv = reserveCaptionSeconds(user, estSec);
      if (!resv) {
        const usage = getUserQuotaUsage(user);
        return NextResponse.json(
          {
            error: `Monthly caption limit reached (${usage.captionMinutesUsed} / ${usage.monthlyCaptionMinutesLimit} min used).`,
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

    return NextResponse.json({ jobId: job.id, status: job.status }, { status: 202 });
  } catch (err) {
    const friendly = formatFriendlyServiceError(err);
    return NextResponse.json({ error: friendly.message }, { status: friendly.status });
  }
}
