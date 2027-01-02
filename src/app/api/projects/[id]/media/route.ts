import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { NextResponse } from "next/server";
import { createDefaultEdl } from "@/lib/edl";
import { FramingSchema } from "@/lib/framing";
import { getUserQuotaUsage, requireProjectAccess } from "@/lib/server/auth";
import {
  getProjectSourcePath,
  probeMediaFile,
  readProject,
  saveEdl,
  saveProject,
} from "@/lib/server/project-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

function serveFileWithRange(req: Request, filePath: string, mimeType: string): Response {
  const stat = fs.statSync(filePath);
  const total = stat.size;
  const rangeHeader = req.headers.get("range");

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
        "Content-Type": mimeType,
        "Content-Length": String(end - start + 1),
        "Content-Range": `bytes ${start}-${end}/${total}`,
        "Accept-Ranges": "bytes",
        "Cache-Control": "no-store",
      },
    });
  }

  const nodeStream = fs.createReadStream(filePath);
  const webStream = Readable.toWeb(nodeStream) as ReadableStream<Uint8Array>;
  return new Response(webStream, {
    status: 200,
    headers: {
      "Content-Type": mimeType,
      "Content-Length": String(total),
      "Accept-Ranges": "bytes",
      "Cache-Control": "no-store",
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
    return serveFileWithRange(req, filePath, project.sourceMedia.mimeType || "video/mp4");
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
  if (contentLen > 0) {
    const usage = getUserQuotaUsage(access.user);
    if (usage.storageBytesUsed + contentLen > usage.storageLimitBytes) {
      return NextResponse.json(
        { error: "Storage limit reached. Delete unused projects or ask the owner to raise your limit." },
        { status: 507 },
      );
    }
  }
  try {

    const contentType = req.headers.get("content-type") || "video/mp4";
    const isWebm = contentType.includes("webm") || req.headers.get("x-firsttake-ext") === "webm";
    const filename = isWebm ? "source.webm" : "source.mp4";
    const targetPath = getProjectSourcePath(id, filename);
    const tmpPath = `${targetPath}.upload.tmp`;

    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    if (!req.body) {
      return NextResponse.json({ error: "Empty request body" }, { status: 400 });
    }

    const nodeReadable = Readable.fromWeb(
      req.body as unknown as import("node:stream/web").ReadableStream,
    );
    await pipeline(nodeReadable, fs.createWriteStream(tmpPath));
    fs.renameSync(tmpPath, targetPath);

    const stat = fs.statSync(targetPath);
    if (stat.size === 0) {
      fs.rmSync(targetPath, { force: true });
      return NextResponse.json({ error: "Uploaded file was empty" }, { status: 400 });
    }

    const probed = await probeMediaFile(targetPath);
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

    const durationMs =
      probed.durationMs && probed.durationMs > 0
        ? probed.durationMs
        : Number(req.headers.get("x-firsttake-duration-ms") || 0);

    const updated = saveProject({
      ...project,
      status: "recorded",
      framing: nextFraming,
      sourceMedia: {
        filename,
        mimeType: isWebm ? "video/webm" : "video/mp4",
        bytes: stat.size,
        durationMs,
        width: probed.width ?? 1280,
        height: probed.height ?? 720,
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

    // Ensure every recorded project starts with a valid full-length EDL.
    saveEdl(
      id,
      createDefaultEdl(
        updated.framing.aspectRatio,
        Math.max(0.5, durationMs / 1000),
        updated.format === "youtube" ? 0 : 0,
      ),
    );

    return NextResponse.json({ project: readProject(id) }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Upload failed" },
      { status: 500 },
    );
  }
}
