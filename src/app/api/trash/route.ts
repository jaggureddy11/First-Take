import { NextResponse } from "next/server";
import { requireUser } from "@/lib/server/auth";
import { listTrashProjects } from "@/lib/server/project-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const auth = requireUser(req);
  if ("response" in auth) return auth.response;
  const mine = listTrashProjects().filter((item) =>
    item.ownerId ? item.ownerId === auth.user.id : auth.user.role === "owner",
  );
  return NextResponse.json({ items: mine });
}
