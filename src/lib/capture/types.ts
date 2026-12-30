import type { Framing } from "@/lib/framing";
import type {
  CaptureCapabilities,
  PipelineId,
  RecordingSessionManifest,
  TrackEndReason,
} from "@/lib/schemas/recording";

export interface LiveTelemetry {
  elapsedMs: number;
  flushedBytes: number;
  flushedFragments: number;
  droppedFrames: number;
  encodedFrames?: number;
  skewMs?: number;
  videoCodec: string;
  audioCodec: string | null;
  width: number;
  height: number;
  frameRate: number;
  usedHeapBytes: number | null;
}

export interface CaptureCallbacks {
  onTelemetry: (telemetry: LiveTelemetry) => void;
  onFinalized: (manifest: RecordingSessionManifest) => void;
  onError: (message: string) => void;
}

export type AvcProfileId = "high" | "baseline";

export interface StartCaptureOptions {
  sessionId: string;
  stream: MediaStream;
  capabilities: CaptureCapabilities;
  avcProfile?: AvcProfileId;
  framing?: Framing;
  callbacks: CaptureCallbacks;
}

export interface CaptureSessionHandle {
  pipeline: PipelineId;
  sessionId: string;
  stop(reason?: TrackEndReason, trackKind?: "video" | "audio" | null, trackLabel?: string | null): Promise<RecordingSessionManifest>;
  /** Spike diagnostic: abruptly kill the writer worker without finalizing. */
  simulateCrash(): void;
}

export async function detectCaptureCapabilities(): Promise<CaptureCapabilities> {
  const secureContext = typeof window !== "undefined" && window.isSecureContext;
  const getUserMedia =
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getUserMedia === "function";
  const webCodecs =
    typeof VideoEncoder !== "undefined" &&
    typeof AudioEncoder !== "undefined" &&
    typeof VideoFrame !== "undefined" &&
    typeof AudioData !== "undefined";
  const mediaStreamTrackProcessor =
    typeof (globalThis as { MediaStreamTrackProcessor?: unknown })
      .MediaStreamTrackProcessor === "function";

  let aacEncoder = false;
  let opusEncoder = false;
  let avcEncoder = false;

  if (webCodecs) {
    try {
      const aac = await AudioEncoder.isConfigSupported({
        codec: "mp4a.40.2",
        sampleRate: 48_000,
        numberOfChannels: 1,
        bitrate: 128_000,
      });
      aacEncoder = aac.supported === true;
    } catch {
      aacEncoder = false;
    }
    try {
      const opus = await AudioEncoder.isConfigSupported({
        codec: "opus",
        sampleRate: 48_000,
        numberOfChannels: 1,
        bitrate: 128_000,
      });
      opusEncoder = opus.supported === true;
    } catch {
      opusEncoder = false;
    }
    try {
      const avc = await VideoEncoder.isConfigSupported({
        codec: "avc1.42001f",
        width: 1280,
        height: 720,
        framerate: 30,
        bitrate: 4_000_000,
      });
      avcEncoder = avc.supported === true;
    } catch {
      avcEncoder = false;
    }
  }

  const mediaRecorder = typeof MediaRecorder !== "undefined";
  const mediaRecorderMp4 =
    mediaRecorder &&
    MediaRecorder.isTypeSupported("video/mp4;codecs=avc1,mp4a.40.2");
  const mediaRecorderWebmVp9Opus =
    mediaRecorder &&
    MediaRecorder.isTypeSupported("video/webm;codecs=vp9,opus");

  const opfsSyncAccessHandle =
    secureContext &&
    typeof navigator !== "undefined" &&
    typeof navigator.storage?.getDirectory === "function" &&
    typeof Worker !== "undefined";

  const recommendedPipeline: PipelineId =
    webCodecs && mediaStreamTrackProcessor && avcEncoder && (aacEncoder || opusEncoder) && opfsSyncAccessHandle
      ? "webcodecs-mediabunny"
      : "mediarecorder";

  return {
    secureContext,
    getUserMedia,
    webCodecs,
    mediaStreamTrackProcessor,
    aacEncoder,
    opusEncoder,
    avcEncoder,
    mediaRecorder,
    mediaRecorderMp4,
    mediaRecorderWebmVp9Opus,
    opfsSyncAccessHandle,
    recommendedPipeline,
  };
}
