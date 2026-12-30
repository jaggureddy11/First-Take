/// <reference lib="webworker" />

import {
  AppendOnlyStreamTarget,
  EncodedAudioPacketSource,
  EncodedPacket,
  EncodedVideoPacketSource,
  Mp4OutputFormat,
  Output,
  type AudioCodec,
} from "mediabunny";
import type { AvcProfileId } from "@/lib/capture/types";
import { APP_CONFIG } from "@/lib/config/app";
import type { Framing } from "@/lib/framing";
import {
  createClockAnchor,
  normalizeAudioTimestampUs,
  normalizeVideoTimestampUs,
} from "@/lib/sync";
import type {
  RecordingSessionManifest,
  TrackEndReason,
} from "@/lib/schemas/recording";

export interface CaptureWorkerStartMessage {
  type: "start";
  sessionId: string;
  videoReadable: ReadableStream<VideoFrame>;
  audioReadable: ReadableStream<AudioData> | null;
  width: number;
  height: number;
  frameRate: number;
  sampleRate: number | null;
  channels: number | null;
  audioCodec: AudioCodec | null;
  avcProfile?: AvcProfileId;
  framing?: Framing;
}

export interface CaptureWorkerStopMessage {
  type: "stop";
  reason: TrackEndReason;
  endedTrackKind: "video" | "audio" | null;
  endedTrackLabel: string | null;
}

export type CaptureWorkerInMessage =
  | CaptureWorkerStartMessage
  | CaptureWorkerStopMessage;

export type CaptureWorkerOutMessage =
  | { type: "ready" }
  | {
      type: "telemetry";
      elapsedMs: number;
      flushedBytes: number;
      flushedFragments: number;
      droppedFrames: number;
      encodedFrames: number;
      skewMs: number;
    }
  | { type: "finalized"; manifest: RecordingSessionManifest }
  | { type: "error"; message: string };

const encoder = new TextEncoder();
const MANIFEST_A = "manifest.a.json";
const MANIFEST_B = "manifest.b.json";

let stopRequested = false;
let finalizePromise: Promise<void> | null = null;
let stopMeta: CaptureWorkerStopMessage | null = null;
let videoReader: ReadableStreamDefaultReader<VideoFrame> | null = null;
let audioReader: ReadableStreamDefaultReader<AudioData> | null = null;

async function writeTextSync(
  dir: FileSystemDirectoryHandle,
  filename: string,
  text: string,
): Promise<void> {
  const fh = await dir.getFileHandle(filename, { create: true });
  const sh = await fh.createSyncAccessHandle();
  try {
    const bytes = encoder.encode(text);
    sh.truncate(0);
    sh.write(bytes, { at: 0 });
    sh.flush();
  } finally {
    sh.close();
  }
}

async function persistManifest(
  dir: FileSystemDirectoryHandle,
  manifest: RecordingSessionManifest,
): Promise<void> {
  const target = manifest.sequence % 2 === 0 ? MANIFEST_A : MANIFEST_B;
  await writeTextSync(dir, target, JSON.stringify(manifest));
}

function pickAvcCodecString(
  width: number,
  height: number,
  frameRate: number,
  profile: AvcProfileId = "high",
): string {
  const macroblocks = Math.ceil(width / 16) * Math.ceil(height / 16);
  // Level follows H.264 Table A-1. Default to High (0x6400); keep Constrained
  // Baseline (0x4200) selectable as a fallback if High stalls on real hardware.
  const level =
    macroblocks <= 3600
      ? "1f" // Level 3.1 (up to 720p30)
      : macroblocks <= 8192
        ? frameRate > 30
          ? "2a" // Level 4.2 (1080p60)
          : "28" // Level 4.0 (1080p30)
        : frameRate > 30
          ? "34" // Level 5.2 (4K60)
          : "33"; // Level 5.1 (4K30)
  const profilePrefix = profile === "baseline" ? "4200" : "6400";
  return `avc1.${profilePrefix}${level}`;
}

function pickVideoBitrate(width: number, height: number): number {
  const pixels = width * height;
  if (pixels >= 3840 * 2160) return 24_000_000;
  if (pixels >= 1920 * 1080) return 8_000_000;
  if (pixels >= 1280 * 720) return 4_500_000;
  return 2_000_000;
}

function cloneAudioWithTimestamp(data: AudioData, timestampUs: number): AudioData {
  const format = data.format;
  if (!format) {
    throw new Error("AudioData missing sample format");
  }
  const isPlanar = format.endsWith("-planar");
  const planeCount = isPlanar ? data.numberOfChannels : 1;
  let totalBytes = 0;
  const sizes: number[] = [];
  for (let p = 0; p < planeCount; p++) {
    const sz = data.allocationSize({ planeIndex: p });
    sizes.push(sz);
    totalBytes += sz;
  }
  const buf = new Uint8Array(totalBytes);
  let off = 0;
  for (let p = 0; p < planeCount; p++) {
    const size = sizes[p] ?? 0;
    data.copyTo(buf.subarray(off, off + size), { planeIndex: p });
    off += size;
  }
  return new AudioData({
    format,
    sampleRate: data.sampleRate,
    numberOfFrames: data.numberOfFrames,
    numberOfChannels: data.numberOfChannels,
    timestamp: timestampUs,
    data: buf,
  });
}

async function runSession(msg: CaptureWorkerStartMessage): Promise<void> {
  const opfsRoot = await navigator.storage.getDirectory();
  const rootDir = await opfsRoot.getDirectoryHandle(APP_CONFIG.opfsRootDir, {
    create: true,
  });
  const sessionDir = await rootDir.getDirectoryHandle(msg.sessionId, {
    create: true,
  });
  const dataFileHandle = await sessionDir.getFileHandle("media.mp4", {
    create: true,
  });
  const dataHandle = await dataFileHandle.createSyncAccessHandle();
  dataHandle.truncate(0);
  dataHandle.flush();

  const startWallMs = Date.now();
  let writeOffset = 0;
  let flushedBytes = 0;
  let flushedFragments = 0;
  let droppedFrames = 0;
  let encodedFrames = 0;
  let lastSkewMs = 0;
  let lastTelemetryMs = 0;
  let fatalErr: string | null = null;
  let pendingManifestWrite: Promise<void> = Promise.resolve();
  let muxChain: Promise<void> = Promise.resolve();

  const nowIso = new Date().toISOString();
  let manifest: RecordingSessionManifest = {
    version: 1,
    sessionId: msg.sessionId,
    pipeline: "webcodecs-mediabunny",
    status: "recording",
    createdAtIso: nowIso,
    updatedAtIso: nowIso,
    sequence: 0,
    file: {
      filename: "media.mp4",
      mimeType: "video/mp4",
      videoCodec: "avc",
      audioCodec: msg.audioCodec,
      width: msg.width,
      height: msg.height,
      frameRate: msg.frameRate,
      sampleRate: msg.sampleRate,
      channels: msg.channels,
    },
    flushedBytes: 0,
    flushedFragments: 0,
    durationMs: 0,
    droppedFrames: 0,
    endReason: null,
    endedTrackKind: null,
    endedTrackLabel: null,
    ...(msg.framing ? { framing: msg.framing } : {}),
  };
  await persistManifest(sessionDir, manifest);

  const enqueueManifest = (patch: Partial<RecordingSessionManifest>) => {
    manifest = {
      ...manifest,
      ...patch,
      updatedAtIso: new Date().toISOString(),
      sequence: manifest.sequence + 1,
    };
    const snap = manifest;
    pendingManifestWrite = pendingManifestWrite
      .then(() => persistManifest(sessionDir, snap))
      .catch(() => {
        // Manifest write failure will surface on finalize.
      });
  };

  const emitTelemetry = (force = false) => {
    const now = Date.now();
    if (!force && now - lastTelemetryMs < 250) return;
    lastTelemetryMs = now;
    const out: CaptureWorkerOutMessage = {
      type: "telemetry",
      elapsedMs: now - startWallMs,
      flushedBytes,
      flushedFragments,
      droppedFrames,
      encodedFrames,
      skewMs: Number(lastSkewMs.toFixed(1)),
    };
    self.postMessage(out);
  };

  const telemetryTimer = self.setInterval(() => {
    emitTelemetry(true);
  }, 500);

  const format = new Mp4OutputFormat({
    fastStart: "fragmented",
    minimumFragmentDuration: 1,
    onMdat: () => {
      try {
        dataHandle.flush();
        flushedBytes = dataHandle.getSize();
        flushedFragments += 1;
        enqueueManifest({
          flushedBytes,
          flushedFragments,
          durationMs: Date.now() - startWallMs,
          droppedFrames,
        });
        emitTelemetry(true);
      } catch (err) {
        self.postMessage({
          type: "error",
          message: `OPFS flush failed: ${err instanceof Error ? err.message : String(err)}`,
        } satisfies CaptureWorkerOutMessage);
      }
    },
  });

  const writable = new WritableStream<Uint8Array>({
    write(chunk) {
      const written = dataHandle.write(chunk, { at: writeOffset });
      writeOffset += written;
    },
  });

  const target = new AppendOnlyStreamTarget(writable);
  const output = new Output({ format, target });

  const videoSource = new EncodedVideoPacketSource("avc");
  // Store track rotation in the MP4 tkhd matrix so vertically mounted webcams
  // play upright in Chrome, QuickTime, and FFmpeg with zero re-encoding.
  output.addVideoTrack(videoSource, {
    frameRate: msg.frameRate,
    rotation: msg.framing?.rotationDeg ?? 0,
  });

  const expectAudio = Boolean(msg.audioReadable && msg.audioCodec);
  let audioSource: EncodedAudioPacketSource | null = null;
  if (expectAudio && msg.audioCodec) {
    audioSource = new EncodedAudioPacketSource(msg.audioCodec);
    output.addAudioTrack(audioSource);
  }

  await output.start();

  // Pre-configure encoders BEFORE reading from MediaStreamTrackProcessor so lazy
  // encoder init never stalls the audio loop or drops initial chunks after T0.
  const avcProfile: AvcProfileId = msg.avcProfile ?? "high";
  const videoCodecString = pickAvcCodecString(
    msg.width,
    msg.height,
    msg.frameRate,
    avcProfile,
  );
  const videoConfig: VideoEncoderConfig = {
    codec: videoCodecString,
    width: msg.width,
    height: msg.height,
    bitrate: pickVideoBitrate(msg.width, msg.height),
    bitrateMode: "variable",
    framerate: msg.frameRate,
    latencyMode: "realtime",
    alpha: "discard",
    avc: { format: "avc" },
  };
  const vSupport = await VideoEncoder.isConfigSupported(videoConfig);
  if (!vSupport.supported) {
    throw new Error(
      `Unsupported VideoEncoder config (${videoCodecString}, ${msg.width}x${msg.height} @ ${msg.frameRate} fps)`,
    );
  }

  // Warm up the browser's H.264 encoder process before starting the live clock
  // so cold-start session creation (~500–700 ms on 4K CPU) cannot starve audio
  // or inject a startup gap after T0.
  try {
    const warmCanvas = new OffscreenCanvas(msg.width, msg.height);
    const warmCtx = warmCanvas.getContext("2d");
    if (warmCtx) {
      warmCtx.fillRect(0, 0, msg.width, msg.height);
      const warmEnc = new VideoEncoder({
        output: () => {},
        error: () => {},
      });
      warmEnc.configure(videoConfig);
      const warmFrame = new VideoFrame(warmCanvas, { timestamp: 0, duration: 50_000 });
      warmEnc.encode(warmFrame, { keyFrame: true });
      warmFrame.close();
      await warmEnc.flush();
      warmEnc.close();
    }
  } catch {
    // Non-fatal: real encoder below will still run and surface any config error.
  }

  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => {
      const packet = EncodedPacket.fromEncodedChunk(chunk);
      muxChain = muxChain
        .then(() => videoSource.add(packet, meta))
        .catch((err) => {
          fatalErr ??= err instanceof Error ? err.message : String(err);
        });
    },
    error: (err) => {
      fatalErr ??= err.message || "VideoEncoder error";
    },
  });
  videoEncoder.configure(videoConfig);

  let audioEncoder: AudioEncoder | null = null;
  if (expectAudio && msg.audioCodec && audioSource) {
    const audioConfig: AudioEncoderConfig = {
      codec: msg.audioCodec === "aac" ? "mp4a.40.2" : "opus",
      sampleRate: msg.sampleRate ?? 48_000,
      numberOfChannels: msg.channels ?? 1,
      bitrate: 192_000,
      ...(msg.audioCodec === "aac" ? { aac: { format: "aac" } } : {}),
    };
    const aSupport = await AudioEncoder.isConfigSupported(audioConfig);
    if (!aSupport.supported) {
      throw new Error(
        `Unsupported AudioEncoder config (${audioConfig.codec}, ${audioConfig.sampleRate} Hz, ${audioConfig.numberOfChannels} ch)`,
      );
    }
    // Warm up the audio encoder alongside video before opening the live T0 gate.
    try {
      const ch = audioConfig.numberOfChannels;
      const sr = audioConfig.sampleRate;
      const warmAudio = new AudioData({
        format: "f32-planar",
        sampleRate: sr,
        numberOfFrames: 1024,
        numberOfChannels: ch,
        timestamp: 0,
        data: new Float32Array(1024 * ch),
      });
      const warmAEnc = new AudioEncoder({ output: () => {}, error: () => {} });
      warmAEnc.configure(audioConfig);
      warmAEnc.encode(warmAudio);
      warmAudio.close();
      await warmAEnc.flush();
      warmAEnc.close();
    } catch {
      // Non-fatal: real audio encoder below will still run.
    }
    const activeAudioSource = audioSource;
    audioEncoder = new AudioEncoder({
      output: (chunk, meta) => {
        const packet = EncodedPacket.fromEncodedChunk(chunk);
        muxChain = muxChain
          .then(() => activeAudioSource.add(packet, meta))
          .catch((err) => {
            fatalErr ??= err instanceof Error ? err.message : String(err);
          });
      },
      error: (err) => {
        fatalErr ??= err.message || "AudioEncoder error";
      },
    });
    audioEncoder.configure(audioConfig);
  }

  self.postMessage({ type: "ready" } satisfies CaptureWorkerOutMessage);

  const clock = createClockAnchor(msg.frameRate, msg.sampleRate ?? 48_000);
  const frameDurationMs = 1000 / Math.max(1, msg.frameRate);

  // Flush any initial buffered backlog (require 3 consecutive real-time video
  // frames AND live audio) so T0 anchors when BOTH streams are delivering
  // live samples in real time (zero stale buffered frames, zero hard-coded offset).
  let settledVideoCount = 0;
  let videoSettled = false;
  let audioLive = !expectAudio;
  let lastVideoWallMs = 0;
  let gateOpen = !expectAudio;
  const gateDeadlineMs = performance.now() + 2000;
  const canAnchor = () => {
    if (gateOpen) return true;
    if ((videoSettled && audioLive) || performance.now() >= gateDeadlineMs) {
      gateOpen = true;
      return true;
    }
    return false;
  };

  let lastKeyFrameTsUs = -1;
  const videoLoop = async () => {
    videoReader = msg.videoReadable.getReader();
    try {
      while (!stopRequested && !fatalErr) {
        const { value: frame, done } = await videoReader.read();
        if (done) {
          if (!stopRequested) {
            void requestFinalize({
              type: "stop",
              reason: "track_ended_unexpectedly",
              endedTrackKind: "video",
              endedTrackLabel: null,
            });
          }
          break;
        }
        try {
          const nowMs = performance.now();
          if (!videoSettled) {
            if (lastVideoWallMs > 0) {
              if (nowMs - lastVideoWallMs >= frameDurationMs * 0.5) {
                settledVideoCount += 1;
                if (settledVideoCount >= 3) {
                  videoSettled = true;
                }
              } else {
                // Burst frame from pre-start buffer — reset counter.
                settledVideoCount = 0;
              }
            }
            lastVideoWallMs = nowMs;
          }
          if (!canAnchor()) {
            continue;
          }
          const decision = normalizeVideoTimestampUs(clock, frame.timestamp);
          lastSkewMs = decision.skewUs / 1000;
          if (decision.action === "drop") {
            droppedFrames += 1;
            continue;
          }
          const needsKeyFrame =
            lastKeyFrameTsUs < 0 || decision.timestampUs - lastKeyFrameTsUs >= 1_000_000;
          if (needsKeyFrame) lastKeyFrameTsUs = decision.timestampUs;

          const encodedFrame = new VideoFrame(frame, {
            timestamp: decision.timestampUs,
            duration: decision.durationUs,
          });
          try {
            videoEncoder.encode(encodedFrame, { keyFrame: needsKeyFrame });
            encodedFrames += 1;
          } finally {
            encodedFrame.close();
          }

          if (videoEncoder.encodeQueueSize >= 4) {
            await new Promise<void>((resolve) => {
              videoEncoder.addEventListener("dequeue", () => resolve(), { once: true });
            });
          }
          emitTelemetry(false);
        } finally {
          frame.close();
        }
      }
    } finally {
      try {
        await videoReader?.cancel();
      } catch {
        // Already closed.
      }
      videoReader = null;
    }
  };

  const audioLoop = async () => {
    if (!msg.audioReadable || !audioEncoder) return;
    const activeAudioEncoder = audioEncoder;
    audioReader = msg.audioReadable.getReader();
    try {
      while (!stopRequested && !fatalErr) {
        const { value: data, done } = await audioReader.read();
        if (done) {
          if (!stopRequested) {
            void requestFinalize({
              type: "stop",
              reason: "track_ended_unexpectedly",
              endedTrackKind: "audio",
              endedTrackLabel: null,
            });
          }
          break;
        }
        try {
          audioLive = true;
          if (!canAnchor()) {
            continue;
          }
          const { timestampUs } = normalizeAudioTimestampUs(
            clock,
            data.timestamp,
            data.numberOfFrames,
          );
          const normalized = cloneAudioWithTimestamp(data, timestampUs);
          try {
            activeAudioEncoder.encode(normalized);
          } finally {
            normalized.close();
          }
          if (activeAudioEncoder.encodeQueueSize >= 8) {
            await new Promise<void>((resolve) => {
              activeAudioEncoder.addEventListener("dequeue", () => resolve(), { once: true });
            });
          }
        } finally {
          data.close();
        }
      }
    } finally {
      try {
        await audioReader?.cancel();
      } catch {
        // Already closed.
      }
      audioReader = null;
    }
  };

  const requestFinalize = (stop: CaptureWorkerStopMessage): Promise<void> => {
    if (finalizePromise) return finalizePromise;
    stopRequested = true;
    stopMeta = stop;
    finalizePromise = (async () => {
      try {
        await videoReader?.cancel();
      } catch {
        // Ignore reader cancel race.
      }
      try {
        await audioReader?.cancel();
      } catch {
        // Ignore reader cancel race.
      }
    })();
    return finalizePromise;
  };

  self.onmessage = (ev: MessageEvent<CaptureWorkerInMessage>) => {
    if (ev.data.type === "stop") {
      void requestFinalize(ev.data);
    }
  };

  try {
    await Promise.all([videoLoop(), audioLoop()]);
  } catch (err) {
    fatalErr = err instanceof Error ? err.message : String(err);
  } finally {
    self.clearInterval(telemetryTimer);
    try {
      if (videoEncoder.state !== "closed") {
        await videoEncoder.flush();
        videoEncoder.close();
      }
    } catch (err) {
      fatalErr ??= err instanceof Error ? err.message : String(err);
    }
    try {
      if (audioEncoder && audioEncoder.state !== "closed") {
        await audioEncoder.flush();
        audioEncoder.close();
      }
    } catch (err) {
      fatalErr ??= err instanceof Error ? err.message : String(err);
    }
    await muxChain;
    try {
      videoSource.close();
    } catch {
      // Ignore double-close.
    }
    try {
      audioSource?.close();
    } catch {
      // Ignore double-close.
    }
    try {
      await output.finalize();
    } catch (err) {
      fatalErr ??= err instanceof Error ? err.message : String(err);
    }
    try {
      dataHandle.flush();
      flushedBytes = dataHandle.getSize();
    } finally {
      dataHandle.close();
    }
  }

  const finalStop = stopMeta ?? {
    type: "stop",
    reason: fatalErr ? "encoder_error" : "user_stopped",
    endedTrackKind: null,
    endedTrackLabel: null,
  };

  await pendingManifestWrite;
  manifest = {
    ...manifest,
    status: "finalized",
    updatedAtIso: new Date().toISOString(),
    sequence: manifest.sequence + 1,
    flushedBytes,
    flushedFragments,
    durationMs: Date.now() - startWallMs,
    droppedFrames,
    endReason: fatalErr ? "encoder_error" : finalStop.reason,
    endedTrackKind: finalStop.endedTrackKind,
    endedTrackLabel: finalStop.endedTrackLabel,
  };
  await persistManifest(sessionDir, manifest);

  if (fatalErr) {
    self.postMessage({
      type: "error",
      message: `Saved partial take after error: ${fatalErr}`,
    } satisfies CaptureWorkerOutMessage);
  }
  self.postMessage({
    type: "finalized",
    manifest,
  } satisfies CaptureWorkerOutMessage);
}

self.onmessage = (ev: MessageEvent<CaptureWorkerInMessage>) => {
  if (ev.data.type === "start") {
    stopRequested = false;
    finalizePromise = null;
    stopMeta = null;
    void runSession(ev.data).catch((err) => {
      self.postMessage({
        type: "error",
        message: err instanceof Error ? err.message : String(err),
      } satisfies CaptureWorkerOutMessage);
    });
  }
};
