import fs from "node:fs";
import path from "node:path";
import { Transform } from "node:stream";
import { Readable } from "node:stream";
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
  getProjectDir,
  getProjectSourcePath,
  probeMediaFile,
  saveEdl,
  saveProject,
  writeFileAtomic,
} from "@/lib/server/project-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_UPLOAD_BYTES = 1024 * 1024 * 1024; // 1 GB
const MAX_CHUNK_BYTES = 16 * 1024 * 1024; // 16 MB per chunk
const STALE_UPLOAD_MS = 24 * 60 * 60 * 1000; // 24 hours
const UPLOAD_ID_RE = /^[a-zA-Z0-9_-]{4,80}$/;

type Ctx = { params: Promise<{ id: string }> };

function safeUploadDir(projectId: string, uploadId: string): string {
  if (!UPLOAD_ID_RE.test(uploadId)) {
    throw new Error("Invalid upload ID");
  }
  const base = path.join(getProjectDir(projectId), "uploads");
  const target = path.resolve(base, uploadId);
  if (!target.startsWith(base + path.sep)) {
    throw new Error("Path traversal blocked");
  }
  return target;
}

function cleanupStaleUploads(projectId: string): void {
  const base = path.join(getProjectDir(projectId), "uploads");
  if (!fs.existsSync(base)) return;
  const now = Date.now();
  try {
    for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const full = path.join(base, entry.name);
      try {
        const st = fs.statSync(full);
        if (now - st.mtimeMs > STALE_UPLOAD_MS) {
          fs.rmSync(full, { recursive: true, force: true });
        }
      } catch {
        // Ignore racing removal.
      }
    }
  } catch {
    // Non-fatal cleanup error.
  }
}

function dirSizeBytes(dir: string): number {
  let total = 0;
  try {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isFile()) total += fs.statSync(full).size;
    }
  } catch {
    return 0;
  }
  return total;
}

function looksLikeValidVideoContainer(buf: Buffer, ext: "mp4" | "webm"): boolean {
  if (buf.length < 12) return false;
  if (ext === "webm") {
    return buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
  }
  return buf.subarray(4, 8).toString("ascii") === "ftyp" || buf.subarray(4, 8).toString("ascii") === "moov";
}

export async function GET(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const access = requireProjectAccess(req, id);
  if ("response" in access) return access.response;

  const uploadId = new URL(req.url).searchParams.get("uploadId") || "";
  try {
    const dir = safeUploadDir(id, uploadId);
    if (!fs.existsSync(dir)) return NextResponse.json({ receivedChunks: [] });
    const received = fs
      .readdirSync(dir)
      .map((n) => /^chunk-(\d+)$/.exec(n)?.[1])
      .filter((v): v is string => Boolean(v))
      .map(Number)
      .sort((a, b) => a - b);
    return NextResponse.json({ receivedChunks: received });
  } catch {
    return NextResponse.json({ error: "Invalid upload ID" }, { status: 400 });
  }
}

export async function POST(req: Request, ctx: Ctx) {
  const { id } = await ctx.params;
  const access = requireProjectAccess(req, id);
  if ("response" in access) return access.response;
  const { user, project } = access;

  try {
    cleanupStaleUploads(id);

    const uploadId = (req.headers.get("x-upload-id") || "").trim();
    const chunkIndex = Number(req.headers.get("x-chunk-index"));
    const totalChunks = Number(req.headers.get("x-total-chunks"));
    const totalBytes = Number(req.headers.get("x-total-bytes") || "");
    const ext: "mp4" | "webm" = req.headers.get("x-firsttake-ext") === "webm" ? "webm" : "mp4";

    if (!UPLOAD_ID_RE.test(uploadId)) {
      return NextResponse.json({ error: "Invalid upload ID" }, { status: 400 });
    }
    if (
      !Number.isInteger(chunkIndex) ||
      !Number.isInteger(totalChunks) ||
      totalChunks < 1 ||
      totalChunks > 512 ||
      chunkIndex < 0 ||
      chunkIndex >= totalChunks
    ) {
      return NextResponse.json({ error: "Invalid chunk metadata" }, { status: 400 });
    }
    if (!Number.isFinite(totalBytes) || totalBytes <= 0 || totalBytes > MAX_UPLOAD_BYTES) {
      return NextResponse.json({ error: "Upload size is invalid or exceeds the 1 GB limit." }, { status: 413 });
    }
    if (!req.body) {
      return NextResponse.json({ error: "Empty chunk body." }, { status: 400 });
    }

    // Stream chunk into bounded buffer so an oversized chunk cannot OOM the process.
    const parts: Buffer[] = [];
    let chunkBytes = 0;
    const limiter = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        chunkBytes += chunk.length;
        if (chunkBytes > MAX_CHUNK_BYTES) {
          cb(new Error("CHUNK_TOO_LARGE"));
          return;
        }
        parts.push(chunk);
        cb();
      },
    });
    const nodeIn = Readable.fromWeb(req.body as unknown as import("node:stream/web").ReadableStream);
    await pipeline(nodeIn, limiter);
    if (chunkBytes === 0) {
      return NextResponse.json({ error: "Chunk size out of allowed bounds." }, { status: 400 });
    }
    const buf = Buffer.concat(parts);

    const uploadDir = safeUploadDir(id, uploadId);
    const existingUploadBytes = dirSizeBytes(uploadDir);
    if (existingUploadBytes + buf.length > MAX_UPLOAD_BYTES) {
      return NextResponse.json({ error: "Upload exceeds the 1 GB limit." }, { status: 413 });
    }

    // Check per-user storage quota on EVERY chunk (accounts for actual bytes on disk).
    const usage = getUserQuotaUsage(user);
    if (usage.storageBytesUsed + buf.length > usage.storageLimitBytes) {
      return NextResponse.json(
        { error: "Storage limit reached. Delete unused projects or ask the owner to raise your limit." },
        { status: 507 },
      );
    }

    writeFileAtomic(path.join(uploadDir, `chunk-${chunkIndex}`), buf);

    // Check if all chunks have arrived.
    for (let i = 0; i < totalChunks; i++) {
      if (!fs.existsSync(path.join(uploadDir, `chunk-${i}`))) {
        return NextResponse.json({ ok: true, complete: false, chunkIndex });
      }
    }

    // Atomic assembly lock: rename uploadDir so two concurrent final chunks never race.
    const assemblingDir = `${uploadDir}.assembling-${process.pid}-${Date.now()}`;
    try {
      fs.renameSync(uploadDir, assemblingDir);
    } catch {
      return NextResponse.json({ ok: true, complete: false, chunkIndex });
    }

    const filename = ext === "webm" ? "source.webm" : "source.mp4";
    const targetPath = getProjectSourcePath(id, filename);
    const tmpPath = `${targetPath}.upload-${Date.now()}.tmp`;
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    let assembledBytes = 0;
    let firstHeader = Buffer.alloc(0);
    const out = fs.createWriteStream(tmpPath);
    try {
      for (let i = 0; i < totalChunks; i++) {
        const chunkData = fs.readFileSync(path.join(assemblingDir, `chunk-${i}`));
        if (i === 0) firstHeader = chunkData.subarray(0, 16);
        assembledBytes += chunkData.length;
        if (assembledBytes > MAX_UPLOAD_BYTES) {
          throw new Error("UPLOAD_TOO_LARGE");
        }
        await new Promise<void>((resolve, reject) => {
          out.write(chunkData, (err) => (err ? reject(err) : resolve()));
        });
      }
      await new Promise<void>((resolve, reject) => {
        out.end((err?: Error | null) => (err ? reject(err) : resolve()));
      });

      if (!looksLikeValidVideoContainer(firstHeader, ext)) {
        throw new Error("INVALID_VIDEO");
      }

      const probed = await probeMediaFile(tmpPath);
      if (!probed.width || !probed.height) {
        throw new Error("INVALID_VIDEO");
      }

      fs.renameSync(tmpPath, targetPath);
      fs.rmSync(assemblingDir, { recursive: true, force: true });

      const stat = fs.statSync(targetPath);
      const framingHeader = req.headers.get("x-firsttake-framing");
      let nextFraming = project.framing;
      if (framingHeader) {
        try {
          const parsedFraming = FramingSchema.safeParse(JSON.parse(framingHeader));
          if (parsedFraming.success) nextFraming = parsedFraming.data;
        } catch {
          // Ignore malformed optional framing header.
        }
      }
      const durHeader = Number(req.headers.get("x-firsttake-duration-ms") || 0);
      const durationMs =
        probed.durationMs && probed.durationMs > 0
          ? probed.durationMs
          : Number.isFinite(durHeader) && durHeader > 0
            ? durHeader
            : 0;
      const captureModeRaw = req.headers.get("x-firsttake-capture-mode") || "camera";
      const captureMode =
        captureModeRaw === "screen" || captureModeRaw === "camera-screen" ? captureModeRaw : "camera";

      // Ignore untrusted x-firsttake-mime header; derive strictly from validated container ext.
      const mimeType: "video/mp4" | "video/webm" = ext === "webm" ? "video/webm" : "video/mp4";

      const updated = saveProject({
        ...project,
        status: project.status === "draft" || project.status === "planned" ? "recorded" : project.status,
        framing: nextFraming,
        sourceMedia: {
          filename,
          mimeType,
          bytes: stat.size,
          durationMs,
          width: probed.width,
          height: probed.height,
          frameRate: probed.frameRate ?? 30,
          sampleRate: probed.sampleRate ?? null,
          channels: probed.channels ?? null,
          videoCodec: probed.videoCodec ?? (ext === "webm" ? "vp8" : "h264"),
          audioCodec: probed.audioCodec ?? null,
          captureMode,
          opfsSessionId: uploadId,
          uploadedAtIso: new Date().toISOString(),
          markers: [],
        },
      });
      saveEdl(id, createDefaultEdl(nextFraming.aspectRatio, Math.max(0.5, durationMs / 1000), 0));

      return NextResponse.json({ ok: true, complete: true, project: updated }, { status: 201 });
    } catch (err) {
      out.destroy();
      fs.rmSync(tmpPath, { force: true });
      fs.rmSync(assemblingDir, { recursive: true, force: true });
      throw err;
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg === "CHUNK_TOO_LARGE" || msg === "UPLOAD_TOO_LARGE") {
      return NextResponse.json({ error: "Upload exceeds allowed size limit." }, { status: 413 });
    }
    if (msg === "INVALID_VIDEO") {
      return NextResponse.json({ error: "That upload does not contain a valid video file." }, { status: 400 });
    }
    if (msg === "Invalid upload ID" || msg === "Path traversal blocked") {
      return NextResponse.json({ error: "Invalid upload ID" }, { status: 400 });
    }
    const friendly = formatFriendlyServiceError(err);
    return NextResponse.json({ error: friendly.message }, { status: friendly.status });
  }
}
