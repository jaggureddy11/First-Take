import { NextResponse } from "next/server";
import { UpdateProjectInputSchema } from "@/lib/schemas/project";
import { requireProjectAccess } from "@/lib/server/auth";
import {
  moveProjectToTrash,
  readEdl,
  readTranscript,
  saveGlobalBrand,
  saveProject,
} from "@/lib/server/project-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const access = requireProjectAccess(req, id);
  if ("response" in access) return access.response;
  return NextResponse.json({
    project: access.project,
    transcript: readTranscript(id),
    edl: readEdl(id),
  });
}

export async function PATCH(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const access = requireProjectAccess(req, id);
  if ("response" in access) return access.response;
  const existing = access.project;
  try {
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

    if (patch.brand && access.user.role === "owner") {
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

export async function DELETE(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const access = requireProjectAccess(req, id);
  if ("response" in access) return access.response;
  try {
    const meta = moveProjectToTrash(id, access.user.id);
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
