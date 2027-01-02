import { NextResponse } from "next/server";
import { listTrashProjects } from "@/lib/server/project-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({ items: listTrashProjects() });
}
