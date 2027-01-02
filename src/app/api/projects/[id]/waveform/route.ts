import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { NextResponse } from "next/server";
import { requireProjectAccess } from "@/lib/server/auth";
import { minimalChildEnv } from "@/lib/server/child-env";
import { getProjectDir, getProjectSourcePath, writeJsonAtomic } from "@/lib/server/project-store";

const execFileAsync = promisify(execFile);

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const BINS = 600;

/**
 * Extracts normalized audio waveform peaks (0..1) from the project's immutable source.mp4
 * using separate-process FFmpeg (8 kHz mono signed 16-bit PCM). Cached as waveform.json.
 */
export async function GET(
  req: Request,
  ctx: { params: Promise<{ id: string }> },
) {
  const { id } = await ctx.params;
  const access = requireProjectAccess(req, id);
  if ("response" in access) return access.response;
  const project = access.project;
  if (!project.sourceMedia) {
    return NextResponse.json({ error: "Media not found" }, { status: 404 });
  }

  const projectDir = getProjectDir(id);
  const cachePath = path.join(projectDir, "waveform.json");
  const sourcePath = getProjectSourcePath(id, project.sourceMedia.filename);
  if (!fs.existsSync(sourcePath)) {
    return NextResponse.json({ error: "Source file missing" }, { status: 404 });
  }

  if (fs.existsSync(cachePath)) {
    try {
      const cached = JSON.parse(fs.readFileSync(cachePath, "utf8")) as { peaks?: number[] };
      if (Array.isArray(cached.peaks) && cached.peaks.length > 0) {
        return NextResponse.json({ peaks: cached.peaks, bins: cached.peaks.length });
      }
    } catch {
      // Regenerate below
    }
  }

  try {
    const { stdout } = await execFileAsync(
      "ffmpeg",
      [
        "-v",
        "error",
        "-protocol_whitelist",
        "file",
        "-i",
        sourcePath,
        "-vn",
        "-ac",
        "1",
        "-ar",
        "2000",
        "-f",
        "s16le",
        "pipe:1",
      ],
      { encoding: "buffer", maxBuffer: 25 * 1024 * 1024, env: minimalChildEnv() },
    );

    const buf = stdout as Buffer;
    const totalSamples = Math.floor(buf.length / 2);
    if (totalSamples === 0) {
      return NextResponse.json({ peaks: [], bins: 0 });
    }

    const binSize = Math.max(1, Math.floor(totalSamples / BINS));
    const rawPeaks: number[] = [];
    let globalMax = 0.001;
    for (let i = 0; i < totalSamples; i += binSize) {
      const end = Math.min(totalSamples, i + binSize);
      let maxAbs = 0;
      for (let j = i; j < end; j++) {
        const v = Math.abs(buf.readInt16LE(j * 2)) / 32768;
        if (v > maxAbs) maxAbs = v;
      }
      if (maxAbs > globalMax) globalMax = maxAbs;
      rawPeaks.push(maxAbs);
    }

    const peaks = rawPeaks.map((p) => Number((p / globalMax).toFixed(3)));
    writeJsonAtomic(cachePath, { peaks });
    return NextResponse.json({ peaks, bins: peaks.length });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Waveform extraction failed" },
      { status: 500 },
    );
  }
}
