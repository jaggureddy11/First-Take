import { NextResponse } from "next/server";
import { permanentlyDeleteFromTrash, restoreProjectFromTrash } from "@/lib/server/project-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function POST(_req: Request, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const project = restoreProjectFromTrash(id);
    if (!project) {
      return NextResponse.json({ error: "Trashed project not found" }, { status: 404 });
    }
    return NextResponse.json({ project });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not restore project" },
      { status: 400 },
    );
  }
}

export async function DELETE(_req: Request, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const deleted = permanentlyDeleteFromTrash(id);
    if (!deleted) {
      return NextResponse.json({ error: "Trashed project not found" }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not delete trashed project" },
      { status: 400 },
    );
  }
}
