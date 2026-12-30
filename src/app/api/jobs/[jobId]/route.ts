import { NextResponse } from "next/server";
import { cancelJob, getJob } from "@/lib/server/jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ jobId: string }> };

export async function GET(_req: Request, ctx: Ctx) {
  const { jobId } = await ctx.params;
  const job = getJob(jobId);
  if (!job) {
    return NextResponse.json({ error: "Job not found" }, { status: 404 });
  }
  return NextResponse.json({ job });
}

export async function DELETE(_req: Request, ctx: Ctx) {
  const { jobId } = await ctx.params;
  const cancelled = cancelJob(jobId);
  if (!cancelled) {
    return NextResponse.json({ error: "Job not running or not found" }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
