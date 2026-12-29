/// <reference lib="webworker" />

import {
  AppendOnlyStreamTarget,
  AudioSample,
  AudioSampleSource,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
  VideoSample,
  VideoSampleSource,
  type AudioCodec,
} from "mediabunny";
import { APP_CONFIG } from "@/lib/config/app";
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
): string {
  const macroblocks = Math.ceil(width / 16) * Math.ceil(height / 16);
  // Use Constrained Baseline (0x4200) so encoders do not stall waiting on
  // B-frame reference pools during live capture. Level follows H.264 Table A-1.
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
  return `avc1.4200${level}`;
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
  let pendingManifestWrite: Promise<void> = Promise.resolve();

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

  // Keep REC clock and stats ticking even if video frames burst or stall.
  const telemetryTimer = self.setInterval(() => {
    emitTelemetry(true);
  }, 500);

  const format = new Mp4OutputFormat({
    fastStart: "fragmented",
    minimumFragmentDuration: 1,
    onMdat: () => {
      // Flush immediately once a complete moof+mdat fragment is written.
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

  const videoSource = new VideoSampleSource({
    codec: "avc",
    fullCodecString: pickAvcCodecString(msg.width, msg.height, msg.frameRate),
    bitrate: pickVideoBitrate(msg.width, msg.height),
    bitrateMode: "variable",
    keyFrameInterval: 1,
    latencyMode: "realtime",
  });
  output.addVideoTrack(videoSource, { frameRate: msg.frameRate });

  let audioSource: AudioSampleSource | null = null;
  if (msg.audioReadable && msg.audioCodec) {
    audioSource = new AudioSampleSource({
      codec: msg.audioCodec,
      quality: QUALITY_HIGH,
    });
    output.addAudioTrack(audioSource);
  }

  await output.start();
  self.postMessage({ type: "ready" } satisfies CaptureWorkerOutMessage);

  const clock = createClockAnchor(msg.frameRate, msg.sampleRate ?? 48_000);
  // Wait until both streams have delivered at least one sample before anchoring
  // T0 so camera/mic startup latency never creates a permanent A/V offset.
  const expectAudio = Boolean(msg.audioReadable && audioSource);
  let videoLive = false;
  let audioLive = !expectAudio;
  let gateOpen = !expectAudio;
  const gateDeadlineMs = performance.now() + 1500;
  const checkGate = () => {
    if (gateOpen) return true;
    if ((videoLive && audioLive) || performance.now() >= gateDeadlineMs) {
      gateOpen = true;
      return true;
    }
    return false;
  };

  const videoLoop = async () => {
    videoReader = msg.videoReadable.getReader();
    try {
      while (!stopRequested) {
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
          videoLive = true;
          if (!checkGate()) {
            continue;
          }
          const decision = normalizeVideoTimestampUs(clock, frame.timestamp);
          lastSkewMs = decision.skewUs / 1000;
          if (decision.action === "drop") {
            droppedFrames += 1;
            continue;
          }
          const sample = new VideoSample(frame, {
            timestamp: decision.timestampUs / 1_000_000,
            duration: decision.durationUs / 1_000_000,
          });
          try {
            await videoSource.add(sample);
            encodedFrames += 1;
          } finally {
            sample.close();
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
    if (!msg.audioReadable || !audioSource) return;
    audioReader = msg.audioReadable.getReader();
    try {
      while (!stopRequested) {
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
          if (!checkGate()) {
            continue;
          }
          const { timestampUs } = normalizeAudioTimestampUs(
            clock,
            data.timestamp,
            data.numberOfFrames,
          );
          const normalized = cloneAudioWithTimestamp(data, timestampUs);
          const sample = new AudioSample(normalized);
          try {
            await audioSource.add(sample);
          } finally {
            sample.close();
            normalized.close();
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

  // Wire worker stop handler for this active session.
  self.onmessage = (ev: MessageEvent<CaptureWorkerInMessage>) => {
    if (ev.data.type === "stop") {
      void requestFinalize(ev.data);
    }
  };

  let fatalErr: string | null = null;
  try {
    await Promise.all([videoLoop(), audioLoop()]);
  } catch (err) {
    fatalErr = err instanceof Error ? err.message : String(err);
  } finally {
    self.clearInterval(telemetryTimer);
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
