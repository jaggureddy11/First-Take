import { NextResponse } from "next/server";
import { z } from "zod";
import { CaptionLanguageSchema } from "@/lib/schemas/transcript";
import { createJob } from "@/lib/server/jobs";
import {
  getProjectSourcePath,
  readProject,
  saveTranscript,
} from "@/lib/server/project-store";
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
  try {
    const { id } = await ctx.params;
    const project = readProject(id);
    if (!project) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }
    if (!project.sourceMedia) {
      return NextResponse.json({ error: "Record a video first before captioning." }, { status: 400 });
    }
    const body = await req.json().catch(() => ({}));
    const parsed = TranscribeBodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid transcription settings" }, { status: 400 });
    }

    const sourcePath = getProjectSourcePath(id, project.sourceMedia.filename);
    const useSarvam = Boolean(process.env.SARVAM_API_KEY?.trim());
    const job = createJob(id, "transcribe", "Preparing audio…");
    const transcriber = useSarvam ? new SarvamTranscriber() : new WhisperCppTranscriber();

    void transcriber
      .transcribe({
        audioPath: sourcePath,
        language: parsed.data.language,
        tier: parsed.data.tier,
        customWords: parsed.data.customWords,
        applyDictionary: parsed.data.applyDictionary,
        signal: job.signal,
        onProgress: (pct, msg) => job.update(pct, msg),
      })
      .then((transcript) => {
        saveTranscript(id, transcript);
        job.complete({ transcript });
      })
      .catch((err) => {
        job.fail(err);
      });

    return NextResponse.json({ jobId: job.id }, { status: 202 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to start transcription" },
      { status: 500 },
    );
  }
}
