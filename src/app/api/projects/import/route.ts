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
  getProjectSourcePath,
  readProject,
  saveEdl,
  saveProject,
} from "@/lib/server/project-store";

const execFileAsync = promisify(execFile);

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_IMPORT_BYTES = 1024 * 1024 * 1024; // 1 GB safety cap
const ALLOWED_EXTS = new Set([".mp4", ".mov", ".m4v", ".webm", ".mkv", ".avi"]);

interface DetailedProbe {
  hasVideo: boolean;
  width: number;
  height: number;
  rotation: number;
  frameRate: number;
  durationMs: number;
  videoCodec: string;
  audioCodec: string | null;
  sampleRate: number | null;
  channels: number | null;
}

async function inspectImportedFile(filePath: string): Promise<DetailedProbe> {
  const { stdout } = await execFileAsync(
    "ffprobe",
    [
      "-v",
      "error",
      "-protocol_whitelist",
      "file",
      "-show_format",
      "-show_streams",
      "-of",
      "json",
      filePath,
    ],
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
  if (!v || !v.width || !v.height) {
    return {
      hasVideo: false,
      width: 0,
      height: 0,
      rotation: 0,
      frameRate: 30,
      durationMs: 0,
      videoCodec: "",
      audioCodec: null,
      sampleRate: null,
      channels: null,
    };
  }

  const rawRot =
    v.side_data_list?.find((d) => typeof d.rotation === "number")?.rotation ??
    (v.tags?.rotate ? Number(v.tags.rotate) : 0);
  const rotation = (((Math.round(rawRot) % 360) + 360) % 360);

  const fpsStr = v.avg_frame_rate && v.avg_frame_rate !== "0/0" ? v.avg_frame_rate : v.r_frame_rate || "30/1";
  const [num, den] = fpsStr.split("/").map(Number);
  const frameRate = num && den && den > 0 ? Math.max(1, Math.min(120, Number((num / den).toFixed(2)))) : 30;
  const durSec = Number(data.format?.duration || v.duration || a?.duration || 0);

  return {
    hasVideo: true,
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

/**
 * Streams a user-selected video file straight to disk, validates with ffprobe,
 * fast-remuxes compatible H.264 MP4s (or safely normalizes MOV/MKV/HEVC/rotated clips
 * to H.264/AAC +faststart MP4), creates the project, and lands straight in /edit.
 */
export async function POST(req: Request) {
  const auth = requireUser(req);
  if ("response" in auth) return auth.response;

  let createdProjectId: string | null = null;
  let uploadTmpPath: string | null = null;

  try {
    if (!req.body) {
      return NextResponse.json({ error: "No video file received." }, { status: 400 });
    }

    const rawName = decodeURIComponent(req.headers.get("x-firsttake-filename") || "video.mp4");
    const ext = path.extname(rawName).toLowerCase() || ".mp4";
    if (!ALLOWED_EXTS.has(ext)) {
      return NextResponse.json(
        { error: `Unsupported file type (${ext}). Please import MP4, MOV, M4V, WebM, MKV, or AVI.` },
        { status: 400 },
      );
    }

    const contentLength = Number(req.headers.get("content-length") || 0);
    if (contentLength > MAX_IMPORT_BYTES) {
      return NextResponse.json(
        { error: "File is larger than 1 GB. Please trim or compress it first." },
        { status: 413 },
      );
    }
    const usage = getUserQuotaUsage(auth.user);
    const remainingBytes = Math.max(0, usage.storageLimitBytes - usage.storageBytesUsed);
    if (remainingBytes <= 0 || (contentLength > 0 && contentLength > remainingBytes)) {
      return NextResponse.json(
        { error: "Storage limit reached. Delete unused projects or ask the owner to raise your limit." },
        { status: 507 },
      );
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
    fs.mkdirSync(path.dirname(targetMp4Path), { recursive: true });

    // Stream upload to disk while enforcing byte cap & remaining user quota so RAM stays tiny.
    let bytesWritten = 0;
    const cap = Math.min(MAX_IMPORT_BYTES, remainingBytes);
    const limiter = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        bytesWritten += chunk.length;
        if (bytesWritten > MAX_IMPORT_BYTES) {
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
    await pipeline(nodeReadable, limiter, fs.createWriteStream(uploadTmpPath));

    if (bytesWritten === 0) {
      throw new Error("EMPTY_FILE");
    }

    let probe: DetailedProbe;
    try {
      probe = await inspectImportedFile(uploadTmpPath);
    } catch {
      throw new Error("INVALID_VIDEO");
    }
    if (!probe.hasVideo || probe.durationMs < 100) {
      throw new Error("INVALID_VIDEO");
    }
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
      // Fast path: zero quality loss, instant +faststart remux for smooth scrubbing.
      await execFileAsync(
        "ffmpeg",
        [
          "-y",
          "-v",
          "error",
          "-protocol_whitelist",
          "file",
          "-i",
          uploadTmpPath,
          "-c",
          "copy",
          "-movflags",
          "+faststart",
          targetMp4Path,
        ],
        { env: minimalChildEnv() },
      );
    } else {
      // Normalize MOV/MKV/WebM/HEVC/ProRes/rotated video to browser-universal H.264/AAC MP4.
      const ffArgs = [
        "-y",
        "-v",
        "error",
        "-protocol_whitelist",
        "file",
        "-i",
        uploadTmpPath,
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "20",
        "-pix_fmt",
        "yuv420p",
        ...(probe.audioCodec ? ["-c:a", "aac", "-b:a", "192k", "-ar", "48000"] : ["-an"]),
        "-movflags",
        "+faststart",
        targetMp4Path,
      ];
      await execFileAsync("ffmpeg", ffArgs, { env: minimalChildEnv() });
    }

    fs.rmSync(uploadTmpPath, { force: true });
    uploadTmpPath = null;

    const finalProbe = await inspectImportedFile(targetMp4Path);
    const stat = fs.statSync(targetMp4Path);
    const { format, ratio } = pickInitialRatio(finalProbe.width, finalProbe.height);

    const updated = saveProject({
      ...project,
      format,
      status: "recorded",
      framing: {
        aspectRatio: ratio,
        cropOffsetX: 0.5,
        cropOffsetY: 0.5,
        rotationDeg: 0,
      },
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
        opfsSessionId: null,
        uploadedAtIso: new Date().toISOString(),
        markers: [],
      },
    });

    saveEdl(
      updated.id,
      createDefaultEdl(ratio, Math.max(0.5, finalProbe.durationMs / 1000), 0),
    );

    return NextResponse.json({ project: readProject(updated.id) }, { status: 201 });
  } catch (err) {
    if (uploadTmpPath) fs.rmSync(uploadTmpPath, { force: true });
    if (createdProjectId) discardIncompleteProject(createdProjectId);

    const msg = err instanceof Error ? err.message : String(err);
    if (msg === "FILE_TOO_LARGE") {
      return NextResponse.json(
        { error: "File is larger than 1 GB. Please trim or compress it first." },
        { status: 413 },
      );
    }
    if (msg === "QUOTA_EXCEEDED") {
      return NextResponse.json(
        { error: "Storage limit reached. Delete unused projects or ask the owner to raise your limit." },
        { status: 507 },
      );
    }
    if (msg === "EMPTY_FILE") {
      return NextResponse.json({ error: "Selected file is empty." }, { status: 400 });
    }
    if (msg === "INVALID_VIDEO") {
      return NextResponse.json(
        { error: "That file does not contain a playable video track." },
        { status: 400 },
      );
    }
    if (msg.startsWith("VIDEO_TOO_LONG:")) {
      const mins = msg.split(":")[1] || "3";
      return NextResponse.json(
        { error: `Free accounts support videos up to ${mins} minutes long. Trim your clip and try importing again.` },
        { status: 400 },
      );
    }
    const friendly = formatFriendlyServiceError(err);
    return NextResponse.json({ error: friendly.message }, { status: friendly.status });
  }
}
