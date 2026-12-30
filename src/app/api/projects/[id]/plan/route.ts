import { NextResponse } from "next/server";
import { z } from "zod";
import { SarvamPlanner } from "@/lib/server/sarvam-planner";
import { readProject, saveProject } from "@/lib/server/project-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PlanBodySchema = z.object({
  topic: z.string().min(3).max(2000),
  existingScript: z.string().max(50000).optional(),
});

type Ctx = { params: Promise<{ id: string }> };

export async function POST(req: Request, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const project = readProject(id);
    if (!project) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }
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
      modelId: out.modelId,
      elapsedMs: out.elapsedMs,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not generate outline" },
      { status: 503 },
    );
  }
}
