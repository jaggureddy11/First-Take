import { NextResponse } from "next/server";
import { z } from "zod";
import { createDefaultEdl } from "@/lib/edl";
import { EdlIntensitySchema } from "@/lib/schemas/edl";
import { OllamaPlanner } from "@/lib/server/ollama-planner";
import {
  readEdl,
  readProject,
  readTranscript,
  saveEdl,
} from "@/lib/server/project-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DirectorBodySchema = z.object({
  intensity: EdlIntensitySchema.default("clean"),
  command: z.string().max(400).optional(),
});

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const project = readProject(id);
    if (!project) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }
    const transcript = readTranscript(id);
    if (!transcript || transcript.words.length === 0) {
      return NextResponse.json(
        { error: "Generate captions first so AI suggestions can anchor to real words." },
        { status: 400 },
      );
    }

    const body = await req.json().catch(() => ({}));
    const parsed = DirectorBodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid edit director options" }, { status: 400 });
    }

    const currentEdl =
      readEdl(id) ??
      createDefaultEdl(
        project.framing.aspectRatio,
        Math.max(0.5, (project.sourceMedia?.durationMs ?? 1000) / 1000),
      );

    const planner = new OllamaPlanner();
    const out = await planner.proposeEditPlan({
      transcript,
      currentEdl,
      format: project.format,
      intensity: parsed.data.intensity,
      command: parsed.data.command,
    });

    const nextChat = [
      ...out.edl.chatHistory,
      ...(parsed.data.command
        ? [
            {
              id: `msg-u-${Date.now()}`,
              role: "user" as const,
              text: parsed.data.command,
              createdAtIso: new Date().toISOString(),
            },
          ]
        : []),
      {
        id: `msg-a-${Date.now() + 1}`,
        role: "assistant" as const,
        text: `${out.summary}${out.rejectedCount > 0 ? ` (${out.rejectedCount} ungrounded suggestion${out.rejectedCount > 1 ? "s" : ""} rejected safely.)` : ""}`,
        createdAtIso: new Date().toISOString(),
      },
    ];

    const saved = saveEdl(id, { ...out.edl, chatHistory: nextChat });
    return NextResponse.json({
      edl: saved,
      summary: out.summary,
      rejectedCount: out.rejectedCount,
      rejectedReasons: out.rejectedReasons,
      modelId: out.modelId,
      elapsedMs: out.elapsedMs,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Edit director unavailable" },
      { status: 503 },
    );
  }
}
