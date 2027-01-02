import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { NextResponse } from "next/server";
import { requireProjectAccess } from "@/lib/server/auth";
import { resolveSafeExportPath } from "@/lib/server/project-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string; filename: string }> };

const MIME_BY_EXT: Record<string, string> = {
  ".mp4": "video/mp4",
  ".srt": "application/x-subrip; charset=utf-8",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
};

export async function GET(req: Request, ctx: Ctx) {
  const { id, filename } = await ctx.params;
  const access = requireProjectAccess(req, id);
  if ("response" in access) return access.response;
  try {
    const filePath = resolveSafeExportPath(id, filename);
    if (!fs.existsSync(filePath)) {
      return NextResponse.json({ error: "Export not found" }, { status: 404 });
    }
    const ext = path.extname(filePath).toLowerCase();
    const mime = MIME_BY_EXT[ext] || "application/octet-stream";
    const stat = fs.statSync(filePath);
    const total = stat.size;
    const range = req.headers.get("range");
    const url = new URL(req.url);
    const download = url.searchParams.get("download") === "1";

    const baseHeaders = {
      "Content-Type": mime,
      "Accept-Ranges": "bytes",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Cache-Control": "private, no-store",
    };

    if (range && ext === ".mp4") {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
      if (m) {
        const start = m[1] ? Number(m[1]) : 0;
        const end = m[2] ? Math.min(total - 1, Number(m[2])) : total - 1;
        if (start >= 0 && start <= end && start < total) {
          const stream = Readable.toWeb(
            fs.createReadStream(filePath, { start, end }),
          ) as ReadableStream<Uint8Array>;
          return new Response(stream, {
            status: 206,
            headers: {
              ...baseHeaders,
              "Content-Length": String(end - start + 1),
              "Content-Range": `bytes ${start}-${end}/${total}`,
            },
          });
        }
      }
    }

    const stream = Readable.toWeb(
      fs.createReadStream(filePath),
    ) as ReadableStream<Uint8Array>;
    return new Response(stream, {
      status: 200,
      headers: {
        ...baseHeaders,
        "Content-Length": String(total),
        ...(download ? { "Content-Disposition": `attachment; filename="${path.basename(filePath)}"` } : {}),
      },
    });
  } catch {
    return NextResponse.json({ error: "Invalid export path" }, { status: 400 });
  }
}
