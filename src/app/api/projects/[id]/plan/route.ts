import { NextResponse } from "next/server";
import { z } from "zod";
import { formatFriendlyServiceError, requireProjectAccess, tryConsumeAiRequestQuota } from "@/lib/server/auth";
import { SarvamPlanner } from "@/lib/server/sarvam-planner";
import { saveProject } from "@/lib/server/project-store";
import { getAppSettings } from "@/lib/server/settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PlanBodySchema = z.object({
  topic: z.string().min(3).max(2000),
  existingScript: z.string().max(50000).optional(),
});

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const access = requireProjectAccess(req, id);
  if ("response" in access) return access.response;
  const project = access.project;
  try {
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    const parsed = PlanBodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Enter a short topic (at least 3 characters)." }, { status: 400 });
    }

    if (getAppSettings().sarvamPaused) {
      return NextResponse.json(
        { error: "Cloud script suggestions are temporarily paused by the studio owner. You can type your script directly." },
        { status: 503 },
      );
    }
    if (!tryConsumeAiRequestQuota(access.user)) {
      return NextResponse.json(
        { error: "Monthly AI suggestion limit reached. Ask the owner to raise your limit." },
        { status: 429 },
      );
    }

    const planner = new SarvamPlanner();
    const out = await planner.generateOutline({
      topic: parsed.data.topic,
      format: project.format,
      existingScript: parsed.data.existingScript,
    });

    const nextProject = saveProject({
      ...project,
      status: project.status === "draft" ? "planned" : project.status,
      plan: {
        ...project.plan,
        topic: parsed.data.topic,
        outline: out.outline,
        hooks: out.hooks,
        ctaSuggestion: out.ctaSuggestion,
      },
    });

    return NextResponse.json({
      project: nextProject,
      elapsedMs: out.elapsedMs,
    });
  } catch (err) {
    const friendly = formatFriendlyServiceError(err);
    return NextResponse.json({ error: friendly.message }, { status: friendly.status === 500 ? 503 : friendly.status });
  }
}
