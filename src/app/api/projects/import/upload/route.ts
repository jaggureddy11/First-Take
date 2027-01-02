import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import { NextResponse } from "next/server";
import { createDefaultEdl } from "@/lib/edl";
import type { AspectRatio } from "@/lib/framing";
import {
  formatFriendlyServiceError,
  getUserBrand,
  getUserQuotaUsage,
  requireUser,
} from "@/lib/server/auth";
import { minimalChildEnv } from "@/lib/server/child-env";
import {
  createProject,
  discardIncompleteProject,
  getDataRoot,
  getProjectSourcePath,
  readProject,
  saveEdl,
  saveProject,
  writeFileAtomic,
} from "@/lib/server/project-store";

const execFileAsync = promisify(execFile);

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_IMPORT_BYTES = 1024 * 1024 * 1024; // 1 GB
const MAX_CHUNK_BYTES = 16 * 1024 * 1024; // 16 MB per chunk (well under Cloudflare 100 MB cap)
const UPLOAD_ID_RE = /^[a-zA-Z0-9_-]{4,80}$/;
const ALLOWED_EXTS = new Set([".mp4", ".mov", ".m4v", ".webm", ".mkv", ".avi"]);

function safeImportChunkDir(userId: string, uploadId: string): string {
  if (!UPLOAD_ID_RE.test(uploadId)) throw new Error("Invalid upload ID");
  const safeUser = userId.replace(/[^a-zA-Z0-9_-]/g, "_");
  const base = path.join(getDataRoot(), "tmp-imports", safeUser);
  const target = path.resolve(base, uploadId);
  if (!target.startsWith(base + path.sep)) throw new Error("Path traversal blocked");
  return target;
}

function dirSizeBytes(dir: string): number {
  let total = 0;
  try {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isFile()) total += fs.statSync(path.join(dir, e.name)).size;
    }
  } catch {
    return 0;
  }
  return total;
}

function cleanTitleFromFilename(raw: string): string {
  const base = path.basename(raw).replace(/\.[^.]+$/, "");
  const cleaned = base.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  return (cleaned || "Imported video").slice(0, 80);
}

function pickInitialRatio(width: number, height: number): {
  format: "reel" | "youtube";
  ratio: AspectRatio;
} {
  const aspect = height > 0 ? width / height : 16 / 9;
  if (aspect < 0.85) return { format: "reel", ratio: "9:16" };
  if (aspect <= 1.15) return { format: "reel", ratio: "1:1" };
  return { format: "youtube", ratio: "16:9" };
}

async function inspectImportedFile(filePath: string) {
  const { stdout } = await execFileAsync(
    "ffprobe",
    ["-v", "error", "-protocol_whitelist", "file", "-show_format", "-show_streams", "-of", "json", filePath],
    { env: minimalChildEnv() },
  );
  const data = JSON.parse(stdout) as {
    format?: { duration?: string };
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      width?: number;
      height?: number;
      avg_frame_rate?: string;
      r_frame_rate?: string;
      duration?: string;
      sample_rate?: string;
      channels?: number;
      side_data_list?: Array<{ rotation?: number }>;
      tags?: { rotate?: string };
    }>;
  };
  const v = data.streams?.find((s) => s.codec_type === "video");
  const a = data.streams?.find((s) => s.codec_type === "audio");
  if (!v || !v.width || !v.height) return null;
  const rawRot =
    v.side_data_list?.find((d) => typeof d.rotation === "number")?.rotation ??
    (v.tags?.rotate ? Number(v.tags.rotate) : 0);
  const rotation = ((Math.round(rawRot) % 360) + 360) % 360;
  const fpsStr = v.avg_frame_rate && v.avg_frame_rate !== "0/0" ? v.avg_frame_rate : v.r_frame_rate || "30/1";
  const [num, den] = fpsStr.split("/").map(Number);
  const frameRate = num && den && den > 0 ? Math.max(1, Math.min(120, Number((num / den).toFixed(2)))) : 30;
  const durSec = Number(data.format?.duration || v.duration || a?.duration || 0);
  return {
    width: v.width,
    height: v.height,
    rotation,
    frameRate,
    durationMs: Number.isFinite(durSec) && durSec > 0 ? Math.round(durSec * 1000) : 0,
    videoCodec: (v.codec_name || "unknown").toLowerCase(),
    audioCodec: a?.codec_name ? a.codec_name.toLowerCase() : null,
    sampleRate: a?.sample_rate ? Number(a.sample_rate) : null,
    channels: a?.channels ?? null,
  };
}

export async function GET(req: Request) {
  const auth = requireUser(req);
  if ("response" in auth) return auth.response;
  const uploadId = new URL(req.url).searchParams.get("uploadId") || "";
  try {
    const dir = safeImportChunkDir(auth.user.id, uploadId);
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

export async function POST(req: Request) {
  const auth = requireUser(req);
  if ("response" in auth) return auth.response;

  let createdProjectId: string | null = null;
  let assemblingDir = "";
  let uploadTmpPath = "";

  try {
    const uploadId = (req.headers.get("x-upload-id") || "").trim();
    const chunkIndex = Number(req.headers.get("x-chunk-index"));
    const totalChunks = Number(req.headers.get("x-total-chunks"));
    const totalBytes = Number(req.headers.get("x-total-bytes") || "");
    const rawName = decodeURIComponent(req.headers.get("x-firsttake-filename") || "video.mp4");
    const ext = path.extname(rawName).toLowerCase() || ".mp4";

    if (!UPLOAD_ID_RE.test(uploadId)) {
      return NextResponse.json({ error: "Invalid upload ID" }, { status: 400 });
    }
    if (!ALLOWED_EXTS.has(ext)) {
      return NextResponse.json(
        { error: `Unsupported file type (${ext}). Import MP4, MOV, M4V, WebM, MKV, or AVI.` },
        { status: 400 },
      );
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
    if (!Number.isFinite(totalBytes) || totalBytes <= 0 || totalBytes > MAX_IMPORT_BYTES) {
      return NextResponse.json({ error: "File exceeds the 1 GB upload limit." }, { status: 413 });
    }
    if (!req.body) {
      return NextResponse.json({ error: "Empty chunk body." }, { status: 400 });
    }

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
    await pipeline(
      Readable.fromWeb(req.body as unknown as import("node:stream/web").ReadableStream),
      limiter,
    );
    if (chunkBytes === 0) {
      return NextResponse.json({ error: "Chunk size out of allowed bounds." }, { status: 400 });
    }
    const buf = Buffer.concat(parts);

    const chunkDir = safeImportChunkDir(auth.user.id, uploadId);
    const existingBytes = dirSizeBytes(chunkDir);
    if (existingBytes + buf.length > MAX_IMPORT_BYTES) {
      return NextResponse.json({ error: "File exceeds the 1 GB upload limit." }, { status: 413 });
    }

    const usage = getUserQuotaUsage(auth.user);
    if (usage.storageBytesUsed + existingBytes + buf.length > usage.storageLimitBytes) {
      return NextResponse.json(
        { error: "Storage limit reached. Delete unused projects or ask the owner to raise your limit." },
        { status: 507 },
      );
    }

    writeFileAtomic(path.join(chunkDir, `chunk-${chunkIndex}`), buf);

    for (let i = 0; i < totalChunks; i++) {
      if (!fs.existsSync(path.join(chunkDir, `chunk-${i}`))) {
        return NextResponse.json({ ok: true, complete: false, chunkIndex });
      }
    }

    assemblingDir = `${chunkDir}.assembling-${process.pid}-${Date.now()}`;
    try {
      fs.renameSync(chunkDir, assemblingDir);
    } catch {
      return NextResponse.json({ ok: true, complete: false, chunkIndex });
    }

    const title = cleanTitleFromFilename(rawName);
    const project = createProject({
      title,
      format: "youtube",
      aspectRatio: "16:9",
      ownerId: auth.user.id,
      brand: getUserBrand(auth.user),
      allowGlobalAssets: auth.user.role === "owner",
    });
    createdProjectId = project.id;

    const targetMp4Path = getProjectSourcePath(project.id, "source.mp4");
    uploadTmpPath = path.join(path.dirname(targetMp4Path), `import-raw${ext}`);
    const out = fs.createWriteStream(uploadTmpPath);
    let assembled = 0;
    for (let i = 0; i < totalChunks; i++) {
      const data = fs.readFileSync(path.join(assemblingDir, `chunk-${i}`));
      assembled += data.length;
      if (assembled > MAX_IMPORT_BYTES) throw new Error("FILE_TOO_LARGE");
      await new Promise<void>((resolve, reject) => {
        out.write(data, (err) => (err ? reject(err) : resolve()));
      });
    }
    await new Promise<void>((resolve, reject) => {
      out.end((err?: Error | null) => (err ? reject(err) : resolve()));
    });
    fs.rmSync(assemblingDir, { recursive: true, force: true });
    assemblingDir = "";

    const probe = await inspectImportedFile(uploadTmpPath).catch(() => null);
    if (!probe || probe.durationMs < 100) throw new Error("INVALID_VIDEO");
    const maxSec = auth.user.maxVideoSeconds ?? (auth.user.role === "owner" ? 600 : 180);
    if (auth.user.role !== "owner" && probe.durationMs / 1000 > maxSec + 1) {
      throw new Error(`VIDEO_TOO_LONG:${Math.round(maxSec / 60)}`);
    }

    const isCompatibleMp4 =
      (ext === ".mp4" || ext === ".m4v") &&
      probe.videoCodec === "h264" &&
      (probe.audioCodec === "aac" || probe.audioCodec === "mp3" || probe.audioCodec === null) &&
      probe.rotation === 0;

    if (isCompatibleMp4) {
      await execFileAsync(
        "ffmpeg",
        ["-y", "-v", "error", "-protocol_whitelist", "file", "-i", uploadTmpPath, "-c", "copy", "-movflags", "+faststart", targetMp4Path],
        { env: minimalChildEnv() },
      );
    } else {
      await execFileAsync(
        "ffmpeg",
        [
          "-y", "-v", "error", "-protocol_whitelist", "file", "-i", uploadTmpPath,
          "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p",
          ...(probe.audioCodec ? ["-c:a", "aac", "-b:a", "192k", "-ar", "48000"] : ["-an"]),
          "-movflags", "+faststart", targetMp4Path,
        ],
        { env: minimalChildEnv() },
      );
    }

    fs.rmSync(uploadTmpPath, { force: true });
    uploadTmpPath = "";

    const finalProbe = await inspectImportedFile(targetMp4Path);
    if (!finalProbe) throw new Error("INVALID_VIDEO");
    const stat = fs.statSync(targetMp4Path);
    const { format, ratio } = pickInitialRatio(finalProbe.width, finalProbe.height);

    const updated = saveProject({
      ...project,
      format,
      status: "recorded",
      framing: { aspectRatio: ratio, cropOffsetX: 0.5, cropOffsetY: 0.5, rotationDeg: 0 },
      sourceMedia: {
        filename: "source.mp4",
        mimeType: "video/mp4",
        bytes: stat.size,
        durationMs: finalProbe.durationMs,
        width: finalProbe.width,
        height: finalProbe.height,
        frameRate: finalProbe.frameRate,
        sampleRate: finalProbe.sampleRate,
        channels: finalProbe.channels,
        videoCodec: finalProbe.videoCodec,
        audioCodec: finalProbe.audioCodec,
        captureMode: "import",
        opfsSessionId: uploadId,
        uploadedAtIso: new Date().toISOString(),
        markers: [],
      },
    });
    saveEdl(updated.id, createDefaultEdl(ratio, Math.max(0.5, finalProbe.durationMs / 1000), 0));

    return NextResponse.json({ ok: true, complete: true, project: readProject(updated.id) }, { status: 201 });
  } catch (err) {
    if (assemblingDir) fs.rmSync(assemblingDir, { recursive: true, force: true });
    if (uploadTmpPath) fs.rmSync(uploadTmpPath, { force: true });
    if (createdProjectId) discardIncompleteProject(createdProjectId);
    const msg = err instanceof Error ? err.message : String(err);
    if (msg === "CHUNK_TOO_LARGE" || msg === "FILE_TOO_LARGE") {
      return NextResponse.json({ error: "File exceeds the 1 GB upload limit." }, { status: 413 });
    }
    if (msg === "INVALID_VIDEO") {
      return NextResponse.json({ error: "That file does not contain a playable video track." }, { status: 400 });
    }
    if (msg.startsWith("VIDEO_TOO_LONG:")) {
      const mins = msg.split(":")[1] || "3";
      return NextResponse.json(
        { error: `Free accounts support videos up to ${mins} minutes long. Trim your clip and try importing again.` },
        { status: 400 },
      );
    }
    if (msg === "Invalid upload ID" || msg === "Path traversal blocked") {
      return NextResponse.json({ error: "Invalid upload ID" }, { status: 400 });
    }
    const friendly = formatFriendlyServiceError(err);
    return NextResponse.json({ error: friendly.message }, { status: friendly.status });
  }
}
