import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { NextResponse } from "next/server";
import { requireProjectAccess } from "@/lib/server/auth";
import { resolveSafeAssetPath } from "@/lib/server/project-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string; filename: string }> };

const MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".ogg": "audio/ogg",
};

export async function GET(req: Request, ctx: Ctx) {
  const { id, filename } = await ctx.params;
  const access = requireProjectAccess(req, id);
  if ("response" in access) return access.response;
  try {
    const filePath = resolveSafeAssetPath(id, filename);
    if (!fs.existsSync(filePath)) {
      return NextResponse.json({ error: "Asset not found" }, { status: 404 });
    }
    const ext = path.extname(filePath).toLowerCase();
    const mime = MIME_BY_EXT[ext] || "application/octet-stream";
    const stat = fs.statSync(filePath);
    const stream = Readable.toWeb(fs.createReadStream(filePath)) as ReadableStream<Uint8Array>;
    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": mime,
        "Content-Length": String(stat.size),
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'; sandbox",
        ...(mime === "application/octet-stream" ? { "Content-Disposition": "attachment" } : {}),
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch {
    return NextResponse.json({ error: "Invalid asset path" }, { status: 400 });
  }
}
