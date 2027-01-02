import { NextResponse } from "next/server";
import { requireOwner } from "@/lib/server/auth";
import { cancelJob } from "@/lib/server/jobs";
import { moveProjectToTrash, readProject } from "@/lib/server/project-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function DELETE(req: Request, ctx: Ctx) {
  const auth = requireOwner(req);
  if ("response" in auth) return auth.response;
  const { id } = await ctx.params;
  const proj = readProject(id);
  if (!proj) {
    return NextResponse.json({ error: "Project not found." }, { status: 404 });
  }
  moveProjectToTrash(id, proj.ownerId);
  return NextResponse.json({ ok: true });
}

export async function POST(req: Request, ctx: Ctx) {
  const auth = requireOwner(req);
  if ("response" in auth) return auth.response;
  const { id } = await ctx.params;
  const ok = cancelJob(id);
  if (!ok) {
    return NextResponse.json({ error: "Job is not running or queued." }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
