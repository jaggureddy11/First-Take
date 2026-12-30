import { NextResponse } from "next/server";
import { getLocalToolsStatus } from "@/lib/server/tools";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const status = await getLocalToolsStatus();
  return NextResponse.json(status);
}
