import { NextResponse } from "next/server";
import { hasAnyUsers } from "@/lib/server/auth";
import { listQueueCounts } from "@/lib/server/jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({
    ok: true,
    status: "healthy",
    setupComplete: hasAnyUsers(),
    queue: listQueueCounts(),
  });
}
