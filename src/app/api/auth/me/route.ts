import { NextResponse } from "next/server";
import {
  getOrCreateOneTimeSetupCode,
  getUserFromRequest,
  getUserQuotaUsage,
  hasAnyUsers,
} from "@/lib/server/auth";
import { isDirectLoopbackRequest } from "@/lib/server/csrf";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = getUserFromRequest(req);
  const setupRequired = !hasAnyUsers();
  const envTokenSet = Boolean(process.env.FIRSTTAKE_ADMIN_SETUP_TOKEN?.trim());
  const localLoopback = isDirectLoopbackRequest(req);
  if (setupRequired && !localLoopback && !envTokenSet) {
    // Ensure a one-time code is printed to the local server terminal without ever exposing it to HTTP.
    getOrCreateOneTimeSetupCode();
  }
  return NextResponse.json({
    user,
    setupRequired,
    setupTokenRequired: setupRequired && (envTokenSet || !localLoopback),
    usage: user ? getUserQuotaUsage(user) : null,
  });
}
