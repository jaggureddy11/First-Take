import { NextResponse } from "next/server";
import { getUserFromRequest, getUserQuotaUsage, hasAnyUsers } from "@/lib/server/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = getUserFromRequest(req);
  const setupRequired = !hasAnyUsers();
  return NextResponse.json({
    user,
    setupRequired,
    setupTokenRequired: Boolean(process.env.FIRSTTAKE_ADMIN_SETUP_TOKEN?.trim()),
    usage: user ? getUserQuotaUsage(user) : null,
  });
}
