import { NextResponse } from "next/server";
import { CreateProjectInputSchema } from "@/lib/schemas/project";
import { getUserBrand, isOwnerOfProject, requireUser } from "@/lib/server/auth";
import { createProject, listProjects } from "@/lib/server/project-store";
import { getMediaRetentionInfo, purgeExpiredMedia } from "@/lib/server/retention";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const auth = requireUser(req);
  if ("response" in auth) return auth.response;
  purgeExpiredMedia();
  const mine = listProjects()
    .filter((p) => isOwnerOfProject(auth.user, p))
    .map((p) => ({
      ...p,
      retention: getMediaRetentionInfo(p, auth.user.role),
    }));
  return NextResponse.json({ projects: mine });
}

export async function POST(req: Request) {
  const auth = requireUser(req);
  if ("response" in auth) return auth.response;
  try {
    const rawBody = await req.text();
    let body: unknown;
    try {
      body = JSON.parse(rawBody);
    } catch {
      return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    }
    const parsed = CreateProjectInputSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid project request", details: parsed.error.flatten() },
        { status: 400 },
      );
    }
    const project = createProject({
      ...parsed.data,
      ownerId: auth.user.id,
      brand: getUserBrand(auth.user),
      allowGlobalAssets: auth.user.role === "owner",
    });
    return NextResponse.json({ project }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not create project" },
      { status: 500 },
    );
  }
}
