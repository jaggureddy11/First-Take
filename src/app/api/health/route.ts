import { NextResponse } from "next/server";
import { getDb } from "@/lib/server/db";
import { listQueueCounts } from "@/lib/server/jobs";
import { purgeExpiredMedia } from "@/lib/server/retention";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    getDb().prepare("SELECT 1").get();
    purgeExpiredMedia();
    const queue = listQueueCounts();
    return NextResponse.json({
      ok: true,
      status: "healthy",
      queue,
    });
  } catch {
    return NextResponse.json({ ok: false, status: "unhealthy" }, { status: 503 });
  }
}
