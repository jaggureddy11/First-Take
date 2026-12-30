import { NextResponse } from "next/server";
import { EdlSchema } from "@/lib/schemas/edl";
import { readEdl, readProject, saveEdl } from "@/lib/server/project-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function GET(_req: Request, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    if (!readProject(id)) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }
    return NextResponse.json({ edl: readEdl(id) });
  } catch {
    return NextResponse.json({ error: "Invalid project ID" }, { status: 400 });
  }
}

export async function PUT(req: Request, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    if (!readProject(id)) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }
    const body = await req.json();
    const parsed = EdlSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid EDL", details: parsed.error.flatten() },
        { status: 400 },
      );
    }
    const saved = saveEdl(id, parsed.data);
    return NextResponse.json({ edl: saved });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not save EDL" },
      { status: 400 },
    );
  }
}
