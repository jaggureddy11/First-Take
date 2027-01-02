import { getUserQuotaUsage, requireUser } from "@/lib/server/auth";
import { cleanStaleTempFiles, getDiskHealth } from "@/lib/server/disk-health";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const auth = requireUser(req);
  if ("response" in auth) return auth.response;
  let disk: ReturnType<typeof getDiskHealth> | null = null;
  try {
    disk = getDiskHealth();
  } catch {
    disk = null;
  }
  return NextResponse.json({ usage: getUserQuotaUsage(auth.user), disk });
}

export async function POST(req: Request) {
  const auth = requireUser(req);
  if ("response" in auth) return auth.response;
  const cleaned = cleanStaleTempFiles(60 * 60 * 1000); // Clean stale temp files older than 1 hour.
  let disk: ReturnType<typeof getDiskHealth> | null = null;
  try {
    disk = getDiskHealth();
  } catch {
    disk = null;
  }
  return NextResponse.json({ ok: true, cleaned, disk });
}
