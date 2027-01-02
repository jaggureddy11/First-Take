import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import {
  buildCaptionCues,
  buildRenderSlices,
  buildSfxFilterLines,
  formatSrt,
  resolveEdlEvents,
  roundSec,
} from "@/lib/edl";
import { buildStandaloneOverlayDocument, escapeHtml } from "@/lib/composition/templates";
import { computeCropBox, EXPORT_TARGETS } from "@/lib/framing";
import type { Renderer, RenderExportInput } from "@/lib/providers/renderer";
import type { ExportRecord } from "@/lib/schemas/project";
import { minimalChildEnv } from "@/lib/server/child-env";
import { resolveSafeAssetPath } from "@/lib/server/project-store";
import { findChromeExecutable } from "@/lib/server/tools";

const FFMPEG_TIMEOUT_MS = Math.max(30_000, Number(process.env.FIRSTTAKE_FFMPEG_TIMEOUT_MS || 180_000));
const FFPROBE_TIMEOUT_MS = 30_000;
const CHROME_TIMEOUT_MS = Math.max(30_000, Number(process.env.FIRSTTAKE_CHROME_TIMEOUT_MS || 180_000));
const MAX_OVERLAY_SCREENSHOTS = Math.max(100, Number(process.env.FIRSTTAKE_MAX_OVERLAY_FRAMES || 1200));

function killChildSafely(child: ReturnType<typeof spawn>): void {
  try {
    child.kill("SIGTERM");
  } catch {
    return;
  }
  const forceTimer = setTimeout(() => {
    try {
      child.kill("SIGKILL");
    } catch {
      // Already exited.
    }
  }, 3000);
  forceTimer.unref?.();
}

function runProc(
  cmd: string,
  args: string[],
  signal?: AbortSignal,
  onStderr?: (text: string) => void,
  timeoutMs = cmd === "ffprobe" ? FFPROBE_TIMEOUT_MS : FFMPEG_TIMEOUT_MS,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { env: minimalChildEnv() });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finishErr = (err: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      reject(err);
    };
    const timer = setTimeout(() => {
      killChildSafely(child);
      finishErr(new Error(`${path.basename(cmd)} timed out after ${Math.round(timeoutMs / 1000)}s.`));
    }, timeoutMs);
    timer.unref?.();
    const onAbort = () => {
      killChildSafely(child);
      finishErr(new Error("Export cancelled"));
    };
    if (signal) {
      if (signal.aborted) {
        killChildSafely(child);
        finishErr(new Error("Export cancelled"));
        return;
      }
      signal.addEventListener("abort", onAbort, { once: true });
    }
    child.stdout.on("data", (d) => {
      stdout += String(d);
    });
    child.stderr.on("data", (d) => {
      const s = String(d);
      stderr += s;
      onStderr?.(s);
    });
    child.on("error", (err) => {
      finishErr(err);
    });
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${path.basename(cmd)} failed (${code}): ${stderr.slice(-600)}`));
    });
  });
}

async function probeSourceMeta(filePath: string): Promise<{
  width: number;
  height: number;
  rotation: 0 | 90 | 180 | 270;
  hasAudio: boolean;
  durationSec: number;
}> {
  const { stdout } = await runProc("ffprobe", [
    "-v",
    "error",
    "-protocol_whitelist",
    "file",
    "-show_format",
    "-show_streams",
    "-of",
    "json",
    filePath,
  ]);
  const data = JSON.parse(stdout) as {
    format?: { duration?: string };
    streams?: Array<{
      codec_type?: string;
      width?: number;
      height?: number;
      duration?: string;
      side_data_list?: Array<{ rotation?: number }>;
      tags?: { rotate?: string };
    }>;
  };
  const v = data.streams?.find((s) => s.codec_type === "video");
  const a = data.streams?.find((s) => s.codec_type === "audio");
  const rawRot =
    v?.side_data_list?.find((d) => typeof d.rotation === "number")?.rotation ??
    (v?.tags?.rotate ? Number(v.tags.rotate) : 0);
  const normRot = (((Math.round(rawRot) % 360) + 360) % 360) as 0 | 90 | 180 | 270;
  const dur = Number(data.format?.duration || v?.duration || a?.duration || 0);
  return {
    width: v?.width ?? 1280,
    height: v?.height ?? 720,
    rotation: normRot === 90 || normRot === 180 || normRot === 270 ? normRot : 0,
    hasAudio: Boolean(a),
    durationSec: Math.max(0.1, dur),
  };
}

function fileToDataUrl(filePath: string): string | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const ext = path.extname(filePath).toLowerCase();
    const mime =
      ext === ".png"
        ? "image/png"
        : ext === ".webp"
          ? "image/webp"
          : ext === ".jpg" || ext === ".jpeg"
            ? "image/jpeg"
            : ext === ".gif"
              ? "image/gif"
              : null;
    if (!mime) return null;
    return `data:${mime};base64,${fs.readFileSync(filePath).toString("base64")}`;
  } catch {
    return null;
  }
}

/** Loads local OFL-1.1 woff2 font CSS inline so headless Chrome renders identical fonts offline. */
function buildInlineFontCss(): string {
  const specs = [
    { pkg: "@fontsource/instrument-sans", family: "Instrument Sans", weight: 400, file: "instrument-sans-latin-400-normal.woff2" },
    { pkg: "@fontsource/instrument-sans", family: "Instrument Sans", weight: 600, file: "instrument-sans-latin-600-normal.woff2" },
    { pkg: "@fontsource/instrument-sans", family: "Instrument Sans", weight: 700, file: "instrument-sans-latin-700-normal.woff2" },
    { pkg: "@fontsource/montserrat", family: "Montserrat", weight: 700, file: "montserrat-latin-700-normal.woff2" },
    { pkg: "@fontsource/montserrat", family: "Montserrat", weight: 800, file: "montserrat-latin-800-normal.woff2" },
    { pkg: "@fontsource/poppins", family: "Poppins", weight: 700, file: "poppins-latin-700-normal.woff2" },
    { pkg: "@fontsource/poppins", family: "Poppins", weight: 800, file: "poppins-latin-800-normal.woff2" },
    { pkg: "@fontsource/anton", family: "Anton", weight: 400, file: "anton-latin-400-normal.woff2" },
    { pkg: "@fontsource/bebas-neue", family: "Bebas Neue", weight: 400, file: "bebas-neue-latin-400-normal.woff2" },
    { pkg: "@fontsource/archivo-black", family: "Archivo Black", weight: 400, file: "archivo-black-latin-400-normal.woff2" },
    { pkg: "@fontsource/bangers", family: "Bangers", weight: 400, file: "bangers-latin-400-normal.woff2" },
    { pkg: "@fontsource/noto-sans-devanagari", family: "Noto Sans Devanagari", weight: 600, file: "noto-sans-devanagari-devanagari-600-normal.woff2" },
    { pkg: "@fontsource/noto-sans-kannada", family: "Noto Sans Kannada", weight: 600, file: "noto-sans-kannada-kannada-600-normal.woff2" },
    { pkg: "@fontsource/noto-sans-telugu", family: "Noto Sans Telugu", weight: 600, file: "noto-sans-telugu-telugu-600-normal.woff2" },
    { pkg: "@fontsource/noto-sans-tamil", family: "Noto Sans Tamil", weight: 600, file: "noto-sans-tamil-tamil-600-normal.woff2" },
  ];
  const rules: string[] = [];
  for (const s of specs) {
    const p = path.join(process.cwd(), "node_modules", s.pkg, "files", s.file);
    if (!fs.existsSync(p)) continue;
    const b64 = fs.readFileSync(p).toString("base64");
    rules.push(
      `@font-face{font-family:"${s.family}";font-style:normal;font-weight:${s.weight};src:url(data:font/woff2;base64,${b64}) format("woff2");}`,
    );
  }
  return rules.join("\n");
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close((err) => {
        if (err) reject(err);
        else if (port > 0) resolve(port);
        else reject(new Error("Could not allocate free port"));
      });
    });
  });
}

async function renderThumbnailWithTitle(params: {
  baseJpgPath: string;
  outJpgPath: string;
  title: string;
  width: number;
  height: number;
  tmpDir: string;
  signal?: AbortSignal;
}): Promise<boolean> {
  const chromePath = findChromeExecutable();
  if (!chromePath || !fs.existsSync(params.baseJpgPath)) return false;

  const imgB64 = fs.readFileSync(params.baseJpgPath).toString("base64");
  const fontCss = buildInlineFontCss();
  const safeTitle = escapeHtml(params.title.trim());
  const fontSize = Math.round(Math.min(params.width, params.height) * 0.085);
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:;"><style>
${fontCss}
*{box-sizing:border-box;margin:0;padding:0}
body{width:${params.width}px;height:${params.height}px;overflow:hidden;position:relative;background:#000;font-family:"Instrument Sans","Noto Sans Devanagari","Noto Sans Kannada","Noto Sans Telugu","Noto Sans Tamil",sans-serif}
img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.shade{position:absolute;left:0;right:0;bottom:0;height:48%;background:linear-gradient(to top,rgba(0,0,0,0.78),rgba(0,0,0,0))}
.title{position:absolute;left:6%;right:6%;bottom:8%;color:#fff;font-size:${fontSize}px;font-weight:700;line-height:1.08;letter-spacing:-0.025em;text-shadow:0 4px 18px rgba(0,0,0,0.65);word-break:break-word}
</style></head><body><img src="data:image/jpeg;base64,${imgB64}" /><div class="shade"></div><div class="title">${safeTitle}</div></body></html>`;

  const port = await getFreePort();
  const profileDir = path.join(params.tmpDir, "chrome-thumb-prof");
  fs.mkdirSync(profileDir, { recursive: true });
  const chrome = spawn(
    chromePath,
    [
      "--headless=new",
      "--remote-debugging-address=127.0.0.1",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profileDir}`,
      "--host-resolver-rules=MAP * ~NOTFOUND",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-dev-shm-usage",
      "--disable-gpu-sandbox",
      "--hide-scrollbars",
      `--window-size=${params.width},${params.height}`,
      "about:blank",
    ],
    { stdio: "ignore", env: minimalChildEnv() },
  );
  let ws: WebSocket | null = null;
  try {
    let pageUrl: string | null = null;
    for (let i = 0; i < 40; i++) {
      if (params.signal?.aborted) throw new Error("Export cancelled");
      try {
        const resp = await fetch(`http://127.0.0.1:${port}/json/list`);
        const list = (await resp.json()) as Array<{ type?: string; webSocketDebuggerUrl?: string }>;
        const target = list.find((t) => t.type === "page");
        if (target?.webSocketDebuggerUrl) {
          pageUrl = target.webSocketDebuggerUrl;
          break;
        }
      } catch {
        // Wait for CDP startup
      }
      await new Promise((r) => setTimeout(r, 120));
    }
    if (!pageUrl) return false;
    ws = new WebSocket(pageUrl);
    await new Promise<void>((res, rej) => {
      ws!.onopen = () => res();
      ws!.onerror = () => rej(new Error("Chrome CDP socket failed"));
    });
    let nextId = 0;
    const pending = new Map<number, { resolve: (v: Record<string, unknown>) => void; reject: (e: Error) => void }>();
    ws.onmessage = (event) => {
      const msg = JSON.parse(String(event.data)) as { id?: number; result?: Record<string, unknown>; error?: unknown };
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id)!;
        pending.delete(msg.id);
        if (msg.error) p.reject(new Error(JSON.stringify(msg.error)));
        else p.resolve(msg.result ?? {});
      }
    };
    const send = (method: string, methodParams: Record<string, unknown> = {}) =>
      new Promise<Record<string, unknown>>((resolve, reject) => {
        const id = ++nextId;
        pending.set(id, { resolve, reject });
        ws!.send(JSON.stringify({ id, method, params: methodParams }));
      });
    await send("Page.enable");
    await send("Emulation.setDeviceMetricsOverride", {
      width: params.width,
      height: params.height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    const frameTree = await send("Page.getFrameTree");
    const frameId = ((frameTree.frameTree as { frame?: { id?: string } })?.frame?.id) ?? "";
    if (!frameId) return false;
    await send("Page.setDocumentContent", { frameId, html });
    await send("Runtime.evaluate", { expression: "document.fonts.ready", awaitPromise: true });
    const shot = await send("Page.captureScreenshot", {
      format: "jpeg",
      quality: 92,
      fromSurface: true,
      clip: { x: 0, y: 0, width: params.width, height: params.height, scale: 1 },
    });
    fs.writeFileSync(params.outJpgPath, Buffer.from(String(shot.data || ""), "base64"));
    return true;
  } finally {
    try {
      ws?.close();
    } catch {
      // Ignore close error.
    }
    killChildSafely(chrome);
  }
}

/**
 * Renders transparent overlay PNG frames through a single headless Chrome CDP session
 * using the exact same HTML/CSS composition generator as live preview.
 */
async function renderOverlayConcatScript(params: {
  tmpDir: string;
  width: number;
  height: number;
  totalDurationSec: number;
  breakpoints: number[];
  renderHtml: (timeSec: number) => string;
  signal?: AbortSignal;
  onProgress?: (pct: number, stage: string) => void;
}): Promise<string | null> {
  const chromePath = findChromeExecutable();
  if (!chromePath) return null;

  const { tmpDir, width, height, totalDurationSec, breakpoints, renderHtml, signal, onProgress } = params;
  let intervals: Array<{ start: number; end: number; mid: number }> = [];
  for (let i = 0; i < breakpoints.length - 1; i++) {
    const s = breakpoints[i]!;
    const e = breakpoints[i + 1]!;
    if (e - s >= 0.04) {
      intervals.push({ start: s, end: e, mid: s + (e - s) / 2 });
    }
  }
  if (intervals.length > MAX_OVERLAY_SCREENSHOTS) {
    // Coarsen adjacent intervals deterministically so export cannot exhaust disk or hang.
    const stride = Math.ceil(intervals.length / MAX_OVERLAY_SCREENSHOTS);
    const merged: Array<{ start: number; end: number; mid: number }> = [];
    for (let i = 0; i < intervals.length; i += stride) {
      const group = intervals.slice(i, i + stride);
      const start = group[0]!.start;
      const end = group[group.length - 1]!.end;
      merged.push({ start, end, mid: start + (end - start) / 2 });
    }
    intervals = merged;
  }
  if (intervals.length === 0) return null;

  const port = await getFreePort();
  const profileDir = path.join(tmpDir, "chrome-prof");
  fs.mkdirSync(profileDir, { recursive: true });

  const chrome = spawn(
    chromePath,
    [
      "--headless=new",
      "--remote-debugging-address=127.0.0.1",
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profileDir}`,
      "--host-resolver-rules=MAP * ~NOTFOUND",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-dev-shm-usage",
      "--disable-gpu-sandbox",
      "--hide-scrollbars",
      `--window-size=${width},${height}`,
      "about:blank",
    ],
    { stdio: "ignore", env: minimalChildEnv() },
  );

  const deadlineMs = Date.now() + CHROME_TIMEOUT_MS;
  const onAbort = () => {
    killChildSafely(chrome);
  };
  signal?.addEventListener("abort", onAbort, { once: true });

  let ws: WebSocket | null = null;
  try {
    let pageUrl: string | null = null;
    for (let i = 0; i < 40; i++) {
      if (signal?.aborted) throw new Error("Export cancelled");
      try {
        const resp = await fetch(`http://127.0.0.1:${port}/json/list`);
        const list = (await resp.json()) as Array<{ type?: string; webSocketDebuggerUrl?: string }>;
        const target = list.find((t) => t.type === "page");
        if (target?.webSocketDebuggerUrl) {
          pageUrl = target.webSocketDebuggerUrl;
          break;
        }
      } catch {
        // Wait for CDP startup
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    if (!pageUrl) {
      throw new Error("Could not connect to headless Chrome for overlay rendering.");
    }

    ws = new WebSocket(pageUrl);
    await new Promise<void>((res, rej) => {
      ws!.onopen = () => res();
      ws!.onerror = () => rej(new Error("Chrome CDP socket failed"));
    });

    let nextId = 0;
    const pending = new Map<number, { resolve: (v: Record<string, unknown>) => void; reject: (e: Error) => void }>();
    ws.onmessage = (event) => {
      const msg = JSON.parse(String(event.data)) as { id?: number; result?: Record<string, unknown>; error?: unknown };
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id)!;
        pending.delete(msg.id);
        if (msg.error) p.reject(new Error(JSON.stringify(msg.error)));
        else p.resolve(msg.result ?? {});
      }
    };
    const send = (method: string, methodParams: Record<string, unknown> = {}) =>
      new Promise<Record<string, unknown>>((resolve, reject) => {
        const id = ++nextId;
        pending.set(id, { resolve, reject });
        ws!.send(JSON.stringify({ id, method, params: methodParams }));
      });

    await send("Page.enable");
    await send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await send("Emulation.setDefaultBackgroundColorOverride", {
      color: { r: 0, g: 0, b: 0, a: 0 },
    });

    const frameTree = await send("Page.getFrameTree");
    const frameId = ((frameTree.frameTree as { frame?: { id?: string } })?.frame?.id) ?? "";

    const lines: string[] = ["ffconcat version 1.0"];
    let lastPng = "";
    const ovDir = path.join(tmpDir, "overlays");
    fs.mkdirSync(ovDir, { recursive: true });

    for (let i = 0; i < intervals.length; i++) {
      if (signal?.aborted) throw new Error("Export cancelled");
      if (Date.now() > deadlineMs) {
        throw new Error(`Overlay rendering timed out after ${Math.round(CHROME_TIMEOUT_MS / 1000)}s.`);
      }
      const iv = intervals[i]!;
      const html = renderHtml(iv.mid);
      const htmlPath = path.join(ovDir, `ov-${String(i).padStart(4, "0")}.html`);
      const pngPath = path.join(ovDir, `ov-${String(i).padStart(4, "0")}.png`);
      fs.writeFileSync(htmlPath, html, "utf8");

      if (frameId) {
        await send("Page.setDocumentContent", { frameId, html });
      }
      const shot = await send("Page.captureScreenshot", {
        format: "png",
        fromSurface: true,
        clip: { x: 0, y: 0, width, height, scale: 1 },
      });
      const buf = Buffer.from(String(shot.data || ""), "base64");
      fs.writeFileSync(pngPath, buf);
      lastPng = pngPath;

      lines.push(`file '${pngPath.replaceAll("'", "'\\''")}'`);
      lines.push(`duration ${(iv.end - iv.start).toFixed(4)}`);

      if (i === 0 || (i + 1) % 5 === 0 || i === intervals.length - 1) {
        const pct = 15 + Math.round(((i + 1) / intervals.length) * 35);
        onProgress?.(pct, `Rendering overlays (${i + 1}/${intervals.length})…`);
      }
    }

    if (lastPng && totalDurationSec > 0) {
      // FFmpeg concat demuxer requires repeating the final image filename.
      lines.push(`file '${lastPng.replaceAll("'", "'\\''")}'`);
    }

    const concatPath = path.join(tmpDir, "overlays.ffconcat");
    fs.writeFileSync(concatPath, lines.join("\n") + "\n", "utf8");
    return concatPath;
  } finally {
    signal?.removeEventListener("abort", onAbort);
    try {
      ws?.close();
    } catch {
      // Ignore close errors
    }
    killChildSafely(chrome);
  }
}

export class FfmpegRenderer implements Renderer {
  readonly id = "hyperframes-html-ffmpeg";

  async render(input: RenderExportInput): Promise<ExportRecord> {
    const startMs = Date.now();
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "firsttake-export-"));
    const exportId = `exp-${crypto.randomBytes(4).toString("hex")}`;
    const mp4Filename = `${exportId}-${input.ratio.replace(":", "x")}.mp4`;
    const mp4Path = path.join(input.outputDir, mp4Filename);
    fs.mkdirSync(input.outputDir, { recursive: true });

    try {
      input.onProgress?.(2, "Inspecting source recording…");
      const meta = await probeSourceMeta(input.sourcePath);
      const target = EXPORT_TARGETS[input.ratio];
      const outW = target.width;
      const outH = target.height;

      const resolved = resolveEdlEvents(input.edl, input.transcript?.words ?? []);
      const cues = buildCaptionCues(resolved.mappedWords, input.ratio, input.brand.captionWordsPerLine);
      const endScreenSec =
        input.edl.youtubeEndScreenSec > 0 ? Math.min(20, input.edl.youtubeEndScreenSec) : 0;
      const totalDurationSec = roundSec(resolved.totalDurationSec + endScreenSec);

      if (resolved.spans.length === 0) {
        throw new Error("All video segments are cut. Enable at least one segment before exporting.");
      }

      // Apply unbaked sourceRotationDeg when container tkhd has no rotation metadata.
      const unbakedRot: 0 | 90 | 180 | 270 = meta.rotation === 0 ? input.sourceRotationDeg : 0;
      const rotFilter =
        unbakedRot === 90
          ? "transpose=1,"
          : unbakedRot === 270
            ? "transpose=2,"
            : unbakedRot === 180
              ? "transpose=2,transpose=2,"
              : "";
      const effectiveSourceRot = meta.rotation !== 0 ? meta.rotation : unbakedRot;
      const effW = effectiveSourceRot === 90 || effectiveSourceRot === 270 ? meta.height : meta.width;
      const effH = effectiveSourceRot === 90 || effectiveSourceRot === 270 ? meta.width : meta.height;

      // Check if we need Chrome HTML overlays (captions, graphics, CTAs, logo, handle, or end card).
      const hasBrandOverlay = Boolean(input.brand.logo || input.brand.handle);
      const hasGraphicsOrCta = resolved.resolvedEvents.some(
        (r) => r.event.type === "graphic" || r.event.type === "cta" || r.event.type === "caption_style",
      );
      const needsOverlays =
        (input.burnCaptions && cues.length > 0) ||
        hasGraphicsOrCta ||
        hasBrandOverlay ||
        endScreenSec > 0;

      let overlayConcatPath: string | null = null;
      if (needsOverlays) {
        const bps = new Set<number>([0, totalDurationSec]);
        if (input.burnCaptions) {
          for (const cue of cues) {
            bps.add(roundSec(Math.max(0, Math.min(totalDurationSec, cue.outStartSec))));
            bps.add(roundSec(Math.max(0, Math.min(totalDurationSec, cue.outEndSec))));
            for (const mw of cue.words) {
              bps.add(roundSec(Math.max(0, Math.min(totalDurationSec, mw.outStartSec))));
              bps.add(roundSec(Math.max(0, Math.min(totalDurationSec, mw.outEndSec))));
            }
          }
        }
        for (const r of resolved.resolvedEvents) {
          bps.add(roundSec(Math.max(0, Math.min(totalDurationSec, r.outStartSec))));
          bps.add(roundSec(Math.max(0, Math.min(totalDurationSec, r.outEndSec))));
        }
        if (endScreenSec > 0) {
          bps.add(roundSec(Math.max(0, totalDurationSec - endScreenSec)));
        }
    const sortedBps = Array.from(bps).sort((a, b) => a - b);

        // Cap ultra-dense breakpoints on very long videos so Intel CPU finishes reliably.
        const denseCapped: number[] = [];
        for (const t of sortedBps) {
          if (denseCapped.length === 0 || t - denseCapped[denseCapped.length - 1]! >= 0.08) {
            denseCapped.push(t);
          }
        }
        if (denseCapped[denseCapped.length - 1] !== totalDurationSec) {
          denseCapped.push(totalDurationSec);
        }

        const fontCss = buildInlineFontCss();
        const logoDataUrl = input.brand.logo
          ? fileToDataUrl(resolveSafeAssetPath(input.projectId, input.brand.logo.filename))
          : null;
        const channelImageDataUrl = input.brand.channelImage
          ? fileToDataUrl(resolveSafeAssetPath(input.projectId, input.brand.channelImage.filename))
          : null;

        input.onProgress?.(12, "Starting headless Chrome for shared HTML overlays…");
        overlayConcatPath = await renderOverlayConcatScript({
          tmpDir,
          width: outW,
          height: outH,
          totalDurationSec,
          breakpoints: denseCapped,
          signal: input.signal,
          onProgress: input.onProgress,
          renderHtml: (timeSec) =>
            buildStandaloneOverlayDocument(
              {
                timeSec,
                totalDurationSec,
                width: outW,
                height: outH,
                ratio: input.ratio,
                brand: input.brand,
                captionStyle: input.edl.captionStyle,
                burnCaptions: input.burnCaptions,
                cues,
                resolvedEvents: resolved.resolvedEvents,
                youtubeEndScreenSec: endScreenSec,
                logoDataUrl,
                channelImageDataUrl,
              },
              fontCss,
            ),
        });
      }

      // Build Stage 1 intermediate concat video using exact zoom/reframe sub-slices
      // so hook zooms, emphasis zooms, and reframes inside a single long clip ALWAYS render!
      input.onProgress?.(55, "Cutting, reframing, zooming, and compositing video…");
      const filterLines: string[] = [];
      const concatInputs: string[] = [];
      const slices = buildRenderSlices(resolved.spans, resolved.resolvedEvents, {
        cropOffsetX: input.cropOffsetX,
        cropOffsetY: input.cropOffsetY,
      });

      for (let i = 0; i < slices.length; i++) {
        const sl = slices[i]!;
        const segFrom = Math.max(0, Math.min(meta.durationSec, sl.srcFrom));
        const segTo = Math.max(segFrom + 0.04, Math.min(meta.durationSec, sl.srcTo));
        const segDur = Math.max(0.04, segTo - segFrom);
        const s = segFrom.toFixed(4);
        const e = segTo.toFixed(4);

        const slCrop = computeCropBox(effW, effH, 0, input.ratio, sl.cropOffsetX, sl.cropOffsetY);
        const scx = Math.floor(slCrop.x / 2) * 2;
        const scy = Math.floor(slCrop.y / 2) * 2;
        const scw = Math.max(2, Math.min(effW - scx, slCrop.evenWidth));
        const sch = Math.max(2, Math.min(effH - scy, slCrop.evenHeight));
        const zw = Math.max(2, Math.floor((scw / sl.zoomScale) / 2) * 2);
        const zh = Math.max(2, Math.floor((sch / sl.zoomScale) / 2) * 2);
        const zx = scx + Math.floor((scw - zw) / 2);
        const zy = scy + Math.floor((sch - zh) / 2);

        filterLines.push(
          `[0:v]trim=start=${s}:end=${e},setpts=PTS-STARTPTS,${rotFilter}crop=${zw}:${zh}:${zx}:${zy},scale=${outW}:${outH}:flags=lanczos,setsar=1,fps=30,format=yuv420p[v${i}];`,
        );
        if (meta.hasAudio) {
          filterLines.push(
            `[0:a]atrim=start=${s}:end=${e},apad=whole_dur=${segDur.toFixed(4)},atrim=duration=${segDur.toFixed(4)},asetpts=PTS-STARTPTS,aformat=sample_rates=48000:channel_layouts=stereo[a${i}];`,
          );
        } else {
          filterLines.push(
            `anullsrc=r=48000:cl=stereo,atrim=duration=${segDur.toFixed(4)}[a${i}];`,
          );
        }
        concatInputs.push(`[v${i}][a${i}]`);
      }

      let count = slices.length;
      if (endScreenSec > 0) {
        filterLines.push(
          `color=c=#1b1c1e:s=${outW}x${outH}:d=${endScreenSec.toFixed(3)}:r=30,format=yuv420p[vtail];`,
        );
        filterLines.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${endScreenSec.toFixed(3)}[atail];`);
        concatInputs.push(`[vtail][atail]`);
        count += 1;
      }

      filterLines.push(`${concatInputs.join("")}concat=n=${count}:v=1:a=1[vcat][acat]`);

      let finalVLabel = "[vcat]";
      let finalALabel = "[acat]";
      const ffmpegInputs = ["-i", input.sourcePath];
      let nextInputIdx = 1;

      if (overlayConcatPath) {
        ffmpegInputs.push("-f", "concat", "-safe", "0", "-i", overlayConcatPath);
        filterLines.push(`;`);
        filterLines.push(`[${nextInputIdx}:v]fps=30,format=rgba[ov];[vcat][ov]overlay=0:0:eof_action=pass:format=auto[vov]`);
        finalVLabel = "[vov]";
        nextInputIdx += 1;
      }

      const musicEvents = resolved.resolvedEvents.filter((r) => r.event.type === "music");
      const enabledMusicEv = musicEvents.find((r) => r.event.enabled);
      const shouldMixMusic =
        Boolean(input.musicPath && fs.existsSync(input.musicPath)) &&
        (musicEvents.length === 0 || Boolean(enabledMusicEv));

      if (shouldMixMusic && input.musicPath) {
        const musicVol =
          enabledMusicEv?.event.type === "music" ? enabledMusicEv.event.volume : input.brand.musicVolume;
        const shouldDuck =
          enabledMusicEv?.event.type === "music" ? enabledMusicEv.event.duckUnderSpeech : true;

        ffmpegInputs.push("-stream_loop", "-1", "-i", input.musicPath);
        const vol = Math.max(0, Math.min(1, musicVol)).toFixed(2);
        filterLines.push(`;`);
        if (shouldDuck && meta.hasAudio) {
          // Real sidechain ducking: music drops smoothly while voice speaks, lifts in pauses.
          filterLines.push(
            `[acat]asplit=2[voice_sc][voice_mix];[${nextInputIdx}:a]atrim=duration=${totalDurationSec.toFixed(3)},volume=${vol},aformat=sample_rates=48000:channel_layouts=stereo[mus_raw];[mus_raw][voice_sc]sidechaincompress=threshold=0.04:ratio=6:attack=40:release=350[mus_duck];[voice_mix][mus_duck]amix=inputs=2:duration=first:normalize=0:dropout_transition=2[amix]`,
          );
        } else {
          filterLines.push(
            `[${nextInputIdx}:a]atrim=duration=${totalDurationSec.toFixed(3)},volume=${vol},aformat=sample_rates=48000:channel_layouts=stereo[mus];[acat][mus]amix=inputs=2:duration=first:normalize=0:dropout_transition=2[amix]`,
          );
        }
        finalALabel = "[amix]";
        nextInputIdx += 1;
      }

      // Procedural license-free sound effects (pop, click, chime, whoosh) synced to output time.
      const sfxPlan = buildSfxFilterLines(resolved.resolvedEvents, finalALabel, totalDurationSec);
      if (sfxPlan.count > 0) {
        filterLines.push(`;`);
        filterLines.push(sfxPlan.lines.join(";\n"));
        finalALabel = sfxPlan.outputLabel;
      }

      const filterScriptPath = path.join(tmpDir, "filter.txt");
      fs.writeFileSync(filterScriptPath, filterLines.join("\n"), "utf8");

      const baseOutputPath = path.join(tmpDir, "base.mp4");
      await runProc(
        "ffmpeg",
        [
          "-y",
          "-v", "error",
          "-progress", "pipe:2",
          ...ffmpegInputs,
          "-filter_complex_script", filterScriptPath,
          "-map", finalVLabel,
          "-map", finalALabel,
          "-c:v", "libx264",
          "-preset", "veryfast",
          "-crf", "20",
          "-pix_fmt", "yuv420p",
          "-c:a", "aac",
          "-b:a", "192k",
          "-ar", "48000",
          "-movflags", "+faststart",
          "-t", totalDurationSec.toFixed(3),
          baseOutputPath,
        ],
        input.signal,
        (chunk) => {
          const m = /out_time_us=(\d+)/.exec(chunk);
          if (m && totalDurationSec > 0) {
            const curSec = Number(m[1]) / 1_000_000;
            const pct = Math.min(82, 55 + Math.round((curSec / totalDurationSec) * 27));
            input.onProgress?.(pct, `Encoding video (${curSec.toFixed(1)}s / ${totalDurationSec.toFixed(1)}s)…`);
          }
        },
      );

      // Step 4: Two-pass EBU R128 loudness normalization to ~-14 LUFS.
      let measuredLufs: number | null = null;
      if (input.normalizeLoudness && totalDurationSec >= 0.6) {
        input.onProgress?.(85, "Normalizing loudness to −14 LUFS…");
        try {
          const pass1 = await runProc(
            "ffmpeg",
            [
              "-hide_banner",
              "-i", baseOutputPath,
              "-af", "loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json",
              "-f", "null",
              "-",
            ],
            input.signal,
          );
          const jsonMatch = /\{[\s\S]*"input_i"[\s\S]*\}/.exec(pass1.stderr);
          if (jsonMatch) {
            const stats = JSON.parse(jsonMatch[0]) as {
              input_i?: string;
              input_tp?: string;
              input_lra?: string;
              input_thresh?: string;
              target_offset?: string;
            };
            const inI = Number(stats.input_i);
            const inTp = Number(stats.input_tp);
            const inLra = Number(stats.input_lra);
            const inThresh = Number(stats.input_thresh);
            const inOff = Number(stats.target_offset);
            if (
              Number.isFinite(inI) &&
              inI > -70 &&
              Number.isFinite(inTp) &&
              Number.isFinite(inLra) &&
              Number.isFinite(inThresh) &&
              Number.isFinite(inOff)
            ) {
              await runProc(
                "ffmpeg",
                [
                  "-y",
                  "-v", "error",
                  "-i", baseOutputPath,
                  "-c:v", "copy",
                  "-af", `loudnorm=I=-14:TP=-1.5:LRA=11:measured_I=${inI}:measured_TP=${inTp}:measured_LRA=${inLra}:measured_thresh=${inThresh}:offset=${inOff}:linear=true`,
                  "-c:a", "aac",
                  "-b:a", "192k",
                  "-ar", "48000",
                  "-movflags", "+faststart",
                  mp4Path,
                ],
                input.signal,
              );
              // Measure actual post-loudnorm loudness instead of assuming -14.0.
              try {
                const verifyPass = await runProc(
                  "ffmpeg",
                  [
                    "-hide_banner",
                    "-i", mp4Path,
                    "-af", "loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json",
                    "-f", "null",
                    "-",
                  ],
                  input.signal,
                );
                const vm = /\{[\s\S]*"input_i"[\s\S]*\}/.exec(verifyPass.stderr);
                if (vm) {
                  const vstats = JSON.parse(vm[0]) as { input_i?: string };
                  const vLufs = Number(vstats.input_i);
                  if (Number.isFinite(vLufs) && vLufs > -70) {
                    measuredLufs = Number(vLufs.toFixed(1));
                  }
                }
              } catch {
                measuredLufs = null;
              }
            } else {
              fs.copyFileSync(baseOutputPath, mp4Path);
            }
          } else {
            fs.copyFileSync(baseOutputPath, mp4Path);
          }
        } catch {
          // If loudnorm fails on silent audio, preserve the clean base MP4.
          fs.copyFileSync(baseOutputPath, mp4Path);
        }
      } else {
        fs.copyFileSync(baseOutputPath, mp4Path);
      }

      // Step 5: Sidecar SRT file.
      let srtFilename: string | null = null;
      if (cues.length > 0) {
        srtFilename = `${exportId}-${input.ratio.replace(":", "x")}.srt`;
        fs.writeFileSync(path.join(input.outputDir, srtFilename), formatSrt(cues), "utf8");
      }

      // Step 6: Thumbnail JPEG (with optional title overlay via headless Chrome if requested).
      let thumbnailFilename: string | null = null;
      if (input.thumbnailTimeSec !== null) {
        input.onProgress?.(94, "Extracting thumbnail…");
        thumbnailFilename = `${exportId}-${input.ratio.replace(":", "x")}.jpg`;
        const thumbPath = path.join(input.outputDir, thumbnailFilename);
        const ts = Math.max(0, Math.min(Math.max(0, totalDurationSec - 0.1), input.thumbnailTimeSec));
        await runProc(
          "ffmpeg",
          ["-y", "-v", "error", "-ss", ts.toFixed(2), "-i", mp4Path, "-frames:v", "1", "-q:v", "2", thumbPath],
          input.signal,
        );
        if (input.thumbnailTitle && input.thumbnailTitle.trim()) {
          const baseThumbPath = path.join(tmpDir, "thumb-base.jpg");
          fs.copyFileSync(thumbPath, baseThumbPath);
          const rendered = await renderThumbnailWithTitle({
            baseJpgPath: baseThumbPath,
            outJpgPath: thumbPath,
            title: input.thumbnailTitle.trim(),
            width: outW,
            height: outH,
            tmpDir,
            signal: input.signal,
          });
          if (!rendered) {
            const safeTitle = escapeHtml(input.thumbnailTitle.trim());
            fs.writeFileSync(path.join(input.outputDir, `${exportId}-thumb-title.txt`), safeTitle, "utf8");
          }
        }
      }

      const stat = fs.statSync(mp4Path);
      input.onProgress?.(100, "Export finished.");
      return {
        id: exportId,
        ratio: input.ratio,
        filename: mp4Filename,
        srtFilename,
        thumbnailFilename,
        width: outW,
        height: outH,
        bytes: stat.size,
        durationMs: Math.round(totalDurationSec * 1000),
        elapsedExportMs: Date.now() - startMs,
        burnedCaptions: input.burnCaptions && cues.length > 0,
        loudnessLufs: measuredLufs,
        createdAtIso: new Date().toISOString(),
      };
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }
}
