import { NextResponse } from "next/server";
import { z } from "zod";
import { CaptionLanguageSchema } from "@/lib/schemas/transcript";
import {
  formatFriendlyServiceError,
  getUserQuotaUsage,
  readUserDictionary,
  recordCaptionUsage,
  releaseCaptionReservation,
  requireProjectAccess,
  reserveCaptionSeconds,
} from "@/lib/server/auth";
import { enqueueJob } from "@/lib/server/jobs";
import { getProjectSourcePath, saveTranscript } from "@/lib/server/project-store";
import { SarvamTranscriber } from "@/lib/server/sarvam-transcriber";
import { WhisperCppTranscriber } from "@/lib/server/whisper-transcriber";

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

    const sourcePath = getProjectSourcePath(id, project.sourceMedia.filename);
    const userDict = parsed.data.applyDictionary ? readUserDictionary(user) : {};

    const job = enqueueJob(
      id,
      "transcribe",
      "Queued for captions…",
      async (handle) => {
        let billedSec = 0;
        try {
          const transcriber = useSarvam ? new SarvamTranscriber() : new WhisperCppTranscriber();
          const transcript = await transcriber.transcribe({
            audioPath: sourcePath,
            language: parsed.data.language,
            tier: parsed.data.tier,
            customWords: parsed.data.customWords,
            applyDictionary: parsed.data.applyDictionary,
            dictionary: userDict,
            signal: handle.signal,
            onProgress: (pct, msg) => handle.update(pct, msg),
            onChunkBilled: useSarvam
              ? (sec) => {
                  billedSec += sec;
                  recordCaptionUsage(user.id, sec);
                }
              : undefined,
          });
          saveTranscript(id, transcript);
          if (useSarvam && billedSec === 0 && transcript.audioDurationSec > 0 && !transcript.notice?.includes("No speech")) {
            recordCaptionUsage(user.id, transcript.audioDurationSec);
          }
          handle.complete({ transcript });
        } catch (err) {
          const friendly = formatFriendlyServiceError(err);
          handle.fail(new Error(friendly.message));
        } finally {
          if (reservationId) releaseCaptionReservation(reservationId);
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
