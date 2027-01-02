import fs from "node:fs";
import path from "node:path";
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

type Ctx = { params: Promise<{ id: string }> };

function safeUploadDir(projectId: string, uploadId: string): string {
  const cleanId = uploadId.replace(/[^a-zA-Z0-9_-]/g, "");
  if (!cleanId || cleanId.length < 4 || cleanId.length > 80) {
    throw new Error("Invalid upload ID");
  }
  const base = path.join(getProjectDir(projectId), "uploads");
  const target = path.resolve(base, cleanId);
  if (!target.startsWith(base + path.sep)) {
    throw new Error("Path traversal blocked");
  }
  return target;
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
    const uploadId = req.headers.get("x-upload-id") || "";
    const chunkIndex = Number(req.headers.get("x-chunk-index"));
    const totalChunks = Number(req.headers.get("x-total-chunks"));
    const totalBytes = Number(req.headers.get("x-total-bytes") || 0);
    const ext = req.headers.get("x-firsttake-ext") === "webm" ? "webm" : "mp4";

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
    if (totalBytes > MAX_UPLOAD_BYTES) {
      return NextResponse.json({ error: "Recording exceeds the 1 GB upload limit." }, { status: 413 });
    }

    // Check per-user storage quota on the first chunk.
    if (chunkIndex === 0 && totalBytes > 0) {
      const usage = getUserQuotaUsage(user);
      if (usage.storageBytesUsed + totalBytes > usage.storageLimitBytes) {
        return NextResponse.json(
          { error: "Storage limit reached. Delete unused projects or ask the owner to raise your limit." },
          { status: 507 },
        );
      }
    }

    const buf = Buffer.from(await req.arrayBuffer());
    if (buf.length === 0 || buf.length > MAX_CHUNK_BYTES) {
      return NextResponse.json({ error: "Chunk size out of allowed bounds." }, { status: 400 });
    }

    const uploadDir = safeUploadDir(id, uploadId);
    writeFileAtomic(path.join(uploadDir, `chunk-${chunkIndex}`), buf);

    // Check if all chunks have arrived.
    for (let i = 0; i < totalChunks; i++) {
      if (!fs.existsSync(path.join(uploadDir, `chunk-${i}`))) {
        return NextResponse.json({ ok: true, complete: false, chunkIndex });
      }
    }

    // Assemble complete recording atomically.
    const filename = ext === "webm" ? "source.webm" : "source.mp4";
    const targetPath = getProjectSourcePath(id, filename);
    const tmpPath = `${targetPath}.upload.tmp`;
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    const out = fs.createWriteStream(tmpPath);
    try {
      for (let i = 0; i < totalChunks; i++) {
        const chunkData = fs.readFileSync(path.join(uploadDir, `chunk-${i}`));
        await new Promise<void>((resolve, reject) => {
          out.write(chunkData, (err) => (err ? reject(err) : resolve()));
        });
      }
      await new Promise<void>((resolve, reject) => {
        out.end((err?: Error | null) => (err ? reject(err) : resolve()));
      });
    } catch (err) {
      out.destroy();
      fs.rmSync(tmpPath, { force: true });
      throw err;
    }

    fs.renameSync(tmpPath, targetPath);
    fs.rmSync(uploadDir, { recursive: true, force: true });

    const stat = fs.statSync(targetPath);
    const probed = await probeMediaFile(targetPath);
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
    const durationMs = probed.durationMs && probed.durationMs > 0 ? probed.durationMs : durHeader;
    const captureModeRaw = req.headers.get("x-firsttake-capture-mode") || "camera";
    const captureMode =
      captureModeRaw === "screen" || captureModeRaw === "camera-screen" ? captureModeRaw : "camera";

    const updated = saveProject({
      ...project,
      status: project.status === "draft" || project.status === "planned" ? "recorded" : project.status,
      framing: nextFraming,
      sourceMedia: {
        filename,
        mimeType: req.headers.get("x-firsttake-mime") || (ext === "webm" ? "video/webm" : "video/mp4"),
        bytes: stat.size,
        durationMs,
        width: probed.width ?? 1280,
        height: probed.height ?? 720,
        frameRate: probed.frameRate ?? 30,
        sampleRate: probed.sampleRate ?? 48000,
        channels: probed.channels ?? 1,
        videoCodec: probed.videoCodec ?? (ext === "webm" ? "vp8" : "h264"),
        audioCodec: probed.audioCodec ?? "aac",
        captureMode,
        opfsSessionId: uploadId,
        uploadedAtIso: new Date().toISOString(),
        markers: [],
      },
    });
    saveEdl(id, createDefaultEdl(nextFraming.aspectRatio, Math.max(0.5, durationMs / 1000), 0));

    return NextResponse.json({ ok: true, complete: true, project: updated }, { status: 201 });
  } catch (err) {
    const friendly = formatFriendlyServiceError(err);
    return NextResponse.json({ error: friendly.message }, { status: friendly.status });
  }
}
