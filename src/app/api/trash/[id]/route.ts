import { NextResponse } from "next/server";
import { requireUser } from "@/lib/server/auth";
import {
  permanentlyDeleteFromTrash,
  readTrashMeta,
  restoreProjectFromTrash,
} from "@/lib/server/project-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

function canAccessTrash(user: { id: string; role: string }, meta: { ownerId?: string } | null): boolean {
  if (!meta) return false;
  return meta.ownerId ? meta.ownerId === user.id : user.role === "owner";
}

export async function POST(req: Request, ctx: Ctx) {
  const auth = requireUser(req);
  if ("response" in auth) return auth.response;
  try {
    const { id } = await ctx.params;
    const meta = readTrashMeta(id);
    if (!canAccessTrash(auth.user, meta)) {
      return NextResponse.json({ error: "Trashed project not found" }, { status: 404 });
    }
    const project = restoreProjectFromTrash(id);
    if (!project) {
      return NextResponse.json({ error: "Trashed project not found" }, { status: 404 });
    }
    return NextResponse.json({ project });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not restore project" },
      { status: 400 },
    );
  }
}

export async function DELETE(req: Request, ctx: Ctx) {
  const auth = requireUser(req);
  if ("response" in auth) return auth.response;
  try {
    const { id } = await ctx.params;
    const meta = readTrashMeta(id);
    if (!canAccessTrash(auth.user, meta)) {
      return NextResponse.json({ error: "Trashed project not found" }, { status: 404 });
    }
    const deleted = permanentlyDeleteFromTrash(id);
    if (!deleted) {
      return NextResponse.json({ error: "Trashed project not found" }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not delete trashed project" },
      { status: 400 },
    );
  }
}
