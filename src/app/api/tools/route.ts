import { NextResponse } from "next/server";
import { requireUser } from "@/lib/server/auth";
import { getLocalToolsStatus } from "@/lib/server/tools";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const auth = requireUser(req);
  if ("response" in auth) return auth.response;
  if (auth.user.role !== "owner") {
    return NextResponse.json({ error: "Only the workspace owner can view diagnostics." }, { status: 403 });
  }
  const status = await getLocalToolsStatus();
  return NextResponse.json(status);
}
