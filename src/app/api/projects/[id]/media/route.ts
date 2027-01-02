import fs from "node:fs";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { NextResponse } from "next/server";
import { createDefaultEdl } from "@/lib/edl";
import { FramingSchema } from "@/lib/framing";
import {
  formatFriendlyServiceError,
  getUserQuotaUsage,
  requireProjectAccess,
} from "@/lib/server/auth";
import {
  getProjectSourcePath,
  probeMediaFile,
  readProject,
  saveEdl,
  saveProject,
} from "@/lib/server/project-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_UPLOAD_BYTES = 1024 * 1024 * 1024; // 1 GB

type Ctx = { params: Promise<{ id: string }> };

function serveFileWithRange(req: Request, filePath: string, mimeType: string): Response {
  const safeMime = mimeType === "video/webm" ? "video/webm" : "video/mp4";
  const stat = fs.statSync(filePath);
  const total = stat.size;
  const rangeHeader = req.headers.get("range");
  const baseHeaders = {
    "Content-Type": safeMime,
    "Accept-Ranges": "bytes",
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; sandbox",
  };

  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    if (!match) {
      return new Response("Range not satisfiable", {
        status: 416,
        headers: { "Content-Range": `bytes */${total}` },
      });
    }
    const start = match[1] ? Number(match[1]) : 0;
    const end = match[2] ? Math.min(total - 1, Number(match[2])) : total - 1;
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= total) {
      return new Response("Range not satisfiable", {
        status: 416,
        headers: { "Content-Range": `bytes */${total}` },
      });
    }
    const nodeStream = fs.createReadStream(filePath, { start, end });
    const webStream = Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>;
    return new Response(webStream, {
      status: 206,
      headers: {
        ...baseHeaders,
        "Content-Length": String(end - start + 1),
        "Content-Range": `bytes ${start}-${end}/${total}`,
      },
    });
  }

  const nodeStream = fs.createReadStream(filePath);
  const webStream = Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>;
  return new Response(webStream, {
    status: 200,
    headers: {
      ...baseHeaders,
      "Content-Length": String(total),
    },
  });
}

export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const access = requireProjectAccess(req, id);
  if ("response" in access) return access.response;
  const project = access.project;
  try {
    if (!project.sourceMedia) {
      return NextResponse.json({ error: "No recording attached yet" }, { status: 404 });
    }
    const filePath = getProjectSourcePath(id, project.sourceMedia.filename);
    if (!fs.existsSync(filePath)) {
      return NextResponse.json({ error: "Source file missing on disk" }, { status: 404 });
    }
    return serveFileWithRange(req, filePath, project.sourceMedia.mimeType);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to stream media" },
      { status: 400 },
    );
  }
}

export async function POST(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const access = requireProjectAccess(req, id);
  if ("response" in access) return access.response;
  const project = access.project;
  const contentLen = Number(req.headers.get("content-length") || 0);
  if (contentLen > MAX_UPLOAD_BYTES) {
    return NextResponse.json({ error: "Recording exceeds the 1 GB upload limit." }, { status: 413 });
  }
  const usageBefore = getUserQuotaUsage(access.user);
  const remainingBytes = Math.max(0, usageBefore.storageLimitBytes - usageBefore.storageBytesUsed);
  if (remainingBytes <= 0 || (contentLen > 0 && contentLen > remainingBytes)) {
    return NextResponse.json(
      { error: "Storage limit reached. Delete unused projects or ask the owner to raise your limit." },
      { status: 507 },
    );
  }

  let tmpPath = "";
  try {
    const contentType = req.headers.get("content-type") || "video/mp4";
    const isWebm = contentType.includes("webm") || req.headers.get("x-firsttake-ext") === "webm";
    const filename = isWebm ? "source.webm" : "source.mp4";
    const targetPath = getProjectSourcePath(id, filename);
    tmpPath = `${targetPath}.upload-${process.pid}-${Date.now()}.tmp`;

    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    if (!req.body) {
      return NextResponse.json({ error: "Empty request body" }, { status: 400 });
    }

    let bytesWritten = 0;
    const cap = Math.min(MAX_UPLOAD_BYTES, remainingBytes);
    const limiter = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        bytesWritten += chunk.length;
        if (bytesWritten > MAX_UPLOAD_BYTES) {
          cb(new Error("FILE_TOO_LARGE"));
          return;
        }
        if (bytesWritten > cap) {
          cb(new Error("QUOTA_EXCEEDED"));
          return;
        }
        cb(null, chunk);
      },
    });

    const nodeReadable = Readable.fromWeb(
      req.body as unknown as import("node:stream/web").ReadableStream,
    );
    await pipeline(nodeReadable, limiter, fs.createWriteStream(tmpPath));

    if (bytesWritten === 0) {
      fs.rmSync(tmpPath, { force: true });
      return NextResponse.json({ error: "Uploaded file was empty" }, { status: 400 });
    }

    const headBuf = Buffer.alloc(16);
    const fd = fs.openSync(tmpPath, "r");
    try {
      fs.readSync(fd, headBuf, 0, 16, 0);
    } finally {
      fs.closeSync(fd);
    }
    const validMagic = isWebm
      ? headBuf[0] === 0x1a && headBuf[1] === 0x45 && headBuf[2] === 0xdf && headBuf[3] === 0xa3
      : headBuf.subarray(4, 8).toString("ascii") === "ftyp" || headBuf.subarray(4, 8).toString("ascii") === "moov";
    if (!validMagic) {
      fs.rmSync(tmpPath, { force: true });
      return NextResponse.json({ error: "File does not look like a valid MP4 or WebM video." }, { status: 400 });
    }

    const probed = await probeMediaFile(tmpPath);
    if (!probed.width || !probed.height) {
      fs.rmSync(tmpPath, { force: true });
      return NextResponse.json({ error: "File does not contain a readable video track." }, { status: 400 });
    }

    fs.renameSync(tmpPath, targetPath);
    tmpPath = "";
    const stat = fs.statSync(targetPath);

    const framingHeader = req.headers.get("x-firsttake-framing");
    let nextFraming = project.framing;
    if (framingHeader) {
      try {
        const parsedFraming = FramingSchema.safeParse(JSON.parse(framingHeader));
        if (parsedFraming.success) nextFraming = parsedFraming.data;
      } catch {
        // Ignore malformed optional framing header
      }
    }

    const captureModeHeader = req.headers.get("x-firsttake-capture-mode");
    const captureMode =
      captureModeHeader === "screen" || captureModeHeader === "camera-screen"
        ? captureModeHeader
        : "camera";

    const markersHeader = req.headers.get("x-firsttake-markers");
    let markers = project.sourceMedia?.markers ?? [];
    if (markersHeader) {
      try {
        const parsed = JSON.parse(markersHeader);
        if (Array.isArray(parsed)) markers = parsed;
      } catch {
        // Ignore malformed optional markers header
      }
    }

    const durHeader = Number(req.headers.get("x-firsttake-duration-ms") || 0);
    const durationMs =
      probed.durationMs && probed.durationMs > 0
        ? probed.durationMs
        : Number.isFinite(durHeader) && durHeader > 0
          ? durHeader
          : 0;

    const updated = saveProject({
      ...project,
      status: "recorded",
      framing: nextFraming,
      sourceMedia: {
        filename,
        mimeType: isWebm ? "video/webm" : "video/mp4",
        bytes: stat.size,
        durationMs,
        width: probed.width,
        height: probed.height,
        frameRate: probed.frameRate ?? 30,
        sampleRate: probed.sampleRate ?? null,
        channels: probed.channels ?? null,
        videoCodec: probed.videoCodec ?? "h264",
        audioCodec: probed.audioCodec ?? null,
        captureMode,
        opfsSessionId: req.headers.get("x-firsttake-opfs-id") || null,
        uploadedAtIso: new Date().toISOString(),
        markers,
      },
    });

    saveEdl(
      id,
      createDefaultEdl(updated.framing.aspectRatio, Math.max(0.5, durationMs / 1000), 0),
    );

    return NextResponse.json({ project: readProject(id) }, { status: 201 });
  } catch (err) {
    if (tmpPath) fs.rmSync(tmpPath, { force: true });
    const msg = err instanceof Error ? err.message : String(err);
    if (msg === "FILE_TOO_LARGE") {
      return NextResponse.json({ error: "Recording exceeds the 1 GB upload limit." }, { status: 413 });
    }
    if (msg === "QUOTA_EXCEEDED") {
      return NextResponse.json(
        { error: "Storage limit reached. Delete unused projects or ask the owner to raise your limit." },
        { status: 507 },
      );
    }
    const friendly = formatFriendlyServiceError(err);
    return NextResponse.json({ error: friendly.message }, { status: friendly.status });
  }
}
