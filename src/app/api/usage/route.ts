import { NextResponse } from "next/server";
import { getUserQuotaUsage, requireUser } from "@/lib/server/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const auth = requireUser(req);
  if ("response" in auth) return auth.response;
  return NextResponse.json({ user: auth.user, usage: getUserQuotaUsage(auth.user) });
}
