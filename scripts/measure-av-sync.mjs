import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const DRIFT_THRESHOLD_MS = 100;

function parseArgs(argv) {
  const args = {
    file: null,
    transcodeTo: null,
    claps: [5, 55],
    videoClaps: null,
    extractClapFramesDir: null,
    windowHalfSec: 0.25,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--transcode-mp4" && argv[i + 1]) {
      args.transcodeTo = argv[++i];
    } else if (a === "--extract-clap-frames" && argv[i + 1]) {
      args.extractClapFramesDir = argv[++i];
    } else if (a.startsWith("--window-half-sec=")) {
      const n = Number(a.slice("--window-half-sec=".length));
      if (Number.isFinite(n) && n > 0 && n <= 2) args.windowHalfSec = n;
    } else if (a.startsWith("--claps=")) {
      args.claps = a
        .slice("--claps=".length)
        .split(",")
        .map(Number)
        .filter((n) => Number.isFinite(n) && n >= 0);
    } else if (a.startsWith("--video-claps=")) {
      args.videoClaps = a
        .slice("--video-claps=".length)
        .split(",")
        .map(Number)
        .filter((n) => Number.isFinite(n) && n >= 0);
    } else if (!args.file && !a.startsWith("--")) {
      args.file = a;
    }
  }
  return args;
}

function runFfprobe(file) {
  const raw = execFileSync(
    "ffprobe",
    [
      "-v",
      "error",
      "-show_entries",
      "format=format_name,duration,size:stream=index,codec_type,codec_name,width,height,r_frame_rate,avg_frame_rate,duration,start_time,sample_rate,channels",
      "-of",
      "json",
      file,
    ],
    { encoding: "utf8" },
  );
  return JSON.parse(raw);
}

function runDecodeCheck(file) {
  try {
    const out = execFileSync("ffmpeg", ["-v", "error", "-i", file, "-f", "null", "-"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    const lines = out.split("\n").map((l) => l.trim()).filter(Boolean);
    return { errorCount: lines.length, errors: lines.slice(0, 20) };
  } catch (err) {
    const stderr = (err.stderr || "").toString();
    const lines = stderr.split("\n").map((l) => l.trim()).filter(Boolean);
    return { errorCount: Math.max(1, lines.length), errors: lines.slice(0, 20) };
  }
}

function detectAudioClapOnset(file, windowStartSec, windowDurSec) {
  // Decode a mono 48kHz PCM window via separate-process ffmpeg and find the sharpest transient peak.
  const pcmBuf = execFileSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-ss",
      String(Math.max(0, windowStartSec)),
      "-t",
      String(windowDurSec),
      "-i",
      file,
      "-vn",
      "-ac",
      "1",
      "-ar",
      "48000",
      "-af",
      "highpass=f=800",
      "-f",
      "f32le",
      "pipe:1",
    ],
    { maxBuffer: 64 * 1024 * 1024 },
  );
  const floats = new Float32Array(
    pcmBuf.buffer,
    pcmBuf.byteOffset,
    Math.floor(pcmBuf.byteLength / 4),
  );
  if (floats.length === 0) return null;
  let peakIdx = 0;
  let peakVal = 0;
  for (let i = 0; i < floats.length; i++) {
    const v = Math.abs(floats[i]);
    if (v > peakVal) {
      peakVal = v;
      peakIdx = i;
    }
  }
  return {
    timeSec: Number((Math.max(0, windowStartSec) + peakIdx / 48000).toFixed(4)),
    peakAmplitude: Number(peakVal.toFixed(4)),
  };
}

function extractClapFrames(file, clapIndex, centerSec, halfSec, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const winStart = Math.max(0, centerSec - halfSec);
  const winDur = halfSec * 2;
  // Query exact decoded frame PTS inside the window via ffprobe (no drawtext needed).
  const probeRaw = execFileSync(
    "ffprobe",
    [
      "-v",
      "error",
      "-select_streams",
      "v:0",
      "-read_intervals",
      `${winStart.toFixed(3)}%${(winStart + winDur + 0.1).toFixed(3)}`,
      "-show_entries",
      "frame=best_effort_timestamp_time",
      "-of",
      "json",
      file,
    ],
    { encoding: "utf8" },
  );
  const parsed = JSON.parse(probeRaw);
  const ptsList = (parsed.frames || [])
    .map((f) => Number(f.best_effort_timestamp_time))
    .filter((t) => Number.isFinite(t) && t >= winStart && t <= winStart + winDur);

  const rawPattern = path.join(outDir, `clap-${clapIndex}-raw-%03d.png`);
  execFileSync(
    "ffmpeg",
    [
      "-y",
      "-v",
      "error",
      "-ss",
      winStart.toFixed(3),
      "-t",
      winDur.toFixed(3),
      "-i",
      file,
      "-vsync",
      "0",
      "-vf",
      "scale=480:-1",
      rawPattern,
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );

  const rawFiles = fs
    .readdirSync(outDir)
    .filter((f) => f.startsWith(`clap-${clapIndex}-raw-`) && f.endsWith(".png"))
    .sort();

  const frames = [];
  for (let i = 0; i < rawFiles.length; i++) {
    const ptsSec = i < ptsList.length ? Number(ptsList[i].toFixed(4)) : null;
    const oldPath = path.join(outDir, rawFiles[i]);
    const label = ptsSec !== null ? `t${ptsSec.toFixed(3)}s` : `f${String(i + 1).padStart(3, "0")}`;
    const newName = `clap-${clapIndex}-${String(i + 1).padStart(2, "0")}-${label}.png`;
    const newPath = path.join(outDir, newName);
    fs.renameSync(oldPath, newPath);
    frames.push({
      file: newPath,
      ptsSec,
      deltaFromAudioMs: ptsSec !== null ? Number(((ptsSec - centerSec) * 1000).toFixed(1)) : null,
    });
  }
  return { windowStartSec: Number(winStart.toFixed(4)), windowEndSec: Number((winStart + winDur).toFixed(4)), frames };
}

function transcodeToAacMp4(input, output) {
  execFileSync(
    "ffmpeg",
    [
      "-y",
      "-i",
      input,
      "-c:v",
      "copy",
      "-c:a",
      "aac",
      "-b:a",
      "192k",
      "-movflags",
      "+faststart",
      output,
    ],
    { stdio: ["ignore", "pipe", "pipe"] },
  );
}

const args = parseArgs(process.argv.slice(2));
if (!args.file) {
  console.error(
    "Usage: node scripts/measure-av-sync.mjs <file> [--claps=5,55] [--video-claps=5.01,55.02] [--extract-clap-frames <dir>] [--window-half-sec=0.25] [--transcode-mp4 out.mp4]",
  );
  process.exit(1);
}

const inputPath = path.resolve(args.file);
if (!fs.existsSync(inputPath)) {
  console.error(`File not found: ${inputPath}`);
  process.exit(1);
}

const probe = runFfprobe(inputPath);
const decode = runDecodeCheck(inputPath);
const vStream = probe.streams.find((s) => s.codec_type === "video");
const aStream = probe.streams.find((s) => s.codec_type === "audio");
const durationSec = Number(probe.format.duration || vStream?.duration || 0);

const report = {
  file: inputPath,
  format: probe.format.format_name,
  bytes: Number(probe.format.size),
  hasContainerDuration: Boolean(probe.format.duration),
  durationSec,
  video: vStream
    ? {
        codec: vStream.codec_name,
        width: vStream.width,
        height: vStream.height,
        rFrameRate: vStream.r_frame_rate,
        avgFrameRate: vStream.avg_frame_rate,
        startTime: vStream.start_time,
      }
    : null,
  audio: aStream
    ? {
        codec: aStream.codec_name,
        sampleRate: Number(aStream.sample_rate),
        channels: Number(aStream.channels),
        startTime: aStream.start_time,
      }
    : null,
  decode,
  clapCandidates: [],
  driftCheck: null,
  transcodedMp4: null,
  gpuMetrics: "not measured",
};

if (aStream && durationSec > 0) {
  for (let idx = 0; idx < args.claps.length; idx++) {
    const target = args.claps[idx];
    if (target >= durationSec) continue;
    const winStart = Math.max(0, target - 4);
    const winDur = Math.min(8, durationSec - winStart);
    const peak = detectAudioClapOnset(inputPath, winStart, winDur);
    let frameStrip = null;
    if (args.extractClapFramesDir && peak) {
      frameStrip = extractClapFrames(
        inputPath,
        idx + 1,
        peak.timeSec,
        args.windowHalfSec,
        path.resolve(args.extractClapFramesDir),
      );
    }
    report.clapCandidates.push({ clapIndex: idx + 1, targetSec: target, audioPeak: peak, frameStrip });
  }
}

if (args.videoClaps && args.videoClaps.length === report.clapCandidates.length) {
  const pairs = report.clapCandidates
    .map((c, idx) => ({
      clapIndex: c.clapIndex,
      targetSec: c.targetSec,
      audioPeakSec: c.audioPeak?.timeSec ?? null,
      audioPeakAmplitude: c.audioPeak?.peakAmplitude ?? null,
      videoFrameSec: args.videoClaps[idx],
    }))
    .filter((p) => p.audioPeakSec !== null)
    .map((p) => {
      const offsetMs = Number(((p.videoFrameSec - p.audioPeakSec) * 1000).toFixed(2));
      return {
        ...p,
        offsetMs,
        passed: Math.abs(offsetMs) < DRIFT_THRESHOLD_MS,
      };
    });
  const maxAbsOffsetMs =
    pairs.length > 0 ? Math.max(...pairs.map((p) => Math.abs(p.offsetMs))) : null;
  const anyFailed = pairs.some((p) => !p.passed);
  report.driftCheck = {
    thresholdMs: DRIFT_THRESHOLD_MS,
    pairs,
    maxAbsOffsetMs,
    passed: pairs.length > 0 ? !anyFailed : null,
  };
}

if (args.transcodeTo) {
  const outPath = path.resolve(args.transcodeTo);
  transcodeToAacMp4(inputPath, outPath);
  const outProbe = runFfprobe(outPath);
  const outDecode = runDecodeCheck(outPath);
  report.transcodedMp4 = {
    file: outPath,
    bytes: Number(outProbe.format.size),
    hasContainerDuration: Boolean(outProbe.format.duration),
    videoCodec: outProbe.streams.find((s) => s.codec_type === "video")?.codec_name ?? null,
    audioCodec: outProbe.streams.find((s) => s.codec_type === "audio")?.codec_name ?? null,
    decodeErrors: outDecode.errorCount,
  };
}

function parseRational(r) {
  if (!r || typeof r !== "string") return 0;
  const [n, d] = r.split("/").map(Number);
  return d ? n / d : n || 0;
}

if (report.video) {
  const avgFps = parseRational(report.video.avgFrameRate);
  report.video.avgFpsNumeric = Number(avgFps.toFixed(2));
}

console.log(JSON.stringify(report, null, 2));

let failed = false;
if (!report.hasContainerDuration) {
  console.error("FAIL: container duration header is missing");
  failed = true;
}
if (report.decode.errorCount > 0) {
  console.error(`FAIL: ${report.decode.errorCount} decode error(s)`);
  failed = true;
}
if (report.driftCheck && report.driftCheck.passed === false) {
  for (const p of report.driftCheck.pairs) {
    if (!p.passed) {
      console.error(
        `FAIL: clap #${p.clapIndex} (${p.targetSec}s) offset ${p.offsetMs} ms (video ${p.videoFrameSec}s vs audio ${p.audioPeakSec}s) exceeds < ${DRIFT_THRESHOLD_MS} ms`,
      );
    }
  }
  failed = true;
}
if (report.video) {
  const avgFps = parseRational(report.video.avgFrameRate);
  const rFps = parseRational(report.video.rFrameRate);
  if (rFps > 0 && avgFps < rFps * 0.8) {
    console.error(`FAIL: avg FPS (${avgFps.toFixed(2)}) is <80% of nominal FPS (${rFps.toFixed(2)})`);
    failed = true;
  }
}
if (failed) process.exit(1);
