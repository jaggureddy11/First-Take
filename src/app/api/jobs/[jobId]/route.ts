import { NextResponse } from "next/server";
import { requireUser } from "@/lib/server/auth";
import { cancelJob, getJob } from "@/lib/server/jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ jobId: string }> };

export async function GET(req: Request, ctx: Ctx) {
  const auth = requireUser(req);
  if ("response" in auth) return auth.response;
  const { jobId } = await ctx.params;
  const job = getJob(jobId);
  if (!job || (job.ownerId ? job.ownerId !== auth.user.id && auth.user.role !== "owner" : auth.user.role !== "owner")) {
    return NextResponse.json({ error: "Job not found" }, { status: 404 });
  }
  return NextResponse.json({ job });
}

export async function DELETE(req: Request, ctx: Ctx) {
  const auth = requireUser(req);
  if ("response" in auth) return auth.response;
  const { jobId } = await ctx.params;
  const job = getJob(jobId);
  if (!job || (job.ownerId ? job.ownerId !== auth.user.id && auth.user.role !== "owner" : auth.user.role !== "owner")) {
    return NextResponse.json({ error: "Job not found" }, { status: 404 });
  }
  const cancelled = cancelJob(jobId);
  if (!cancelled) {
    return NextResponse.json({ error: "Job not running or not found" }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
