import { NextResponse } from "next/server";
import { UpdateProjectInputSchema } from "@/lib/schemas/project";
import {
  moveProjectToTrash,
  readEdl,
  readProject,
  readTranscript,
  saveGlobalBrand,
  saveProject,
} from "@/lib/server/project-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const project = readProject(id);
    if (!project) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }
    return NextResponse.json({
      project,
      transcript: readTranscript(id),
      edl: readEdl(id),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Invalid project ID" },
      { status: 400 },
    );
  }
}

export async function PATCH(req: Request, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const existing = readProject(id);
    if (!existing) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }
    const body = await req.json();
    const parsed = UpdateProjectInputSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid update", details: parsed.error.flatten() },
        { status: 400 },
      );
    }
    const patch = parsed.data;
    const nextPlan = patch.plan ?? existing.plan;
    const nextSource =
      existing.sourceMedia && patch.markers
        ? { ...existing.sourceMedia, markers: patch.markers }
        : existing.sourceMedia;

    if (patch.brand) {
      saveGlobalBrand(patch.brand);
    }

    const updated = saveProject({
      ...existing,
      ...(patch.title ? { title: patch.title } : {}),
      ...(patch.format ? { format: patch.format } : {}),
      ...(patch.status ? { status: patch.status } : {}),
      ...(patch.framing ? { framing: patch.framing } : {}),
      plan: nextPlan,
      sourceMedia: nextSource,
      brand: patch.brand ?? existing.brand,
    });
    return NextResponse.json({ project: updated });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not update project" },
      { status: 400 },
    );
  }
}

export async function DELETE(_req: Request, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const meta = moveProjectToTrash(id);
    if (!meta) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }
    return NextResponse.json({ ok: true, trashed: true, expiresAtIso: meta.expiresAtIso });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not move project to trash" },
      { status: 400 },
    );
  }
}
