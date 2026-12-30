import type {
  AvcProfileId,
  CaptureSessionHandle,
  StartCaptureOptions,
} from "@/lib/capture/types";
import type {
  RecordingSessionManifest,
  TrackEndReason,
} from "@/lib/schemas/recording";
import type {
  CaptureWorkerInMessage,
  CaptureWorkerOutMessage,
} from "@/workers/capture.worker";

interface TrackProcessorCtor {
  new <T>(init: { track: MediaStreamTrack }): { readable: ReadableStream<T> };
}

function getUsedHeapBytes(): number | null {
  const perf = performance as Performance & {
    memory?: { usedJSHeapSize: number };
  };
  return perf.memory ? perf.memory.usedJSHeapSize : null;
}

export async function startWebCodecsCapture(
  options: StartCaptureOptions,
): Promise<CaptureSessionHandle> {
  const { sessionId, stream, capabilities, avcProfile = "high", framing, callbacks } = options;
  const videoTrack = stream.getVideoTracks()[0];
  if (!videoTrack) {
    throw new Error("No active video track found on stream");
  }
  const audioTrack = stream.getAudioTracks()[0] ?? null;

  const Processor = (
    globalThis as { MediaStreamTrackProcessor?: TrackProcessorCtor }
  ).MediaStreamTrackProcessor;
  if (!Processor) {
    throw new Error("MediaStreamTrackProcessor is not available in this browser");
  }

  const vSettings = videoTrack.getSettings();
  const aSettings = audioTrack?.getSettings();
  const width = vSettings.width ?? 1280;
  const height = vSettings.height ?? 720;
  const frameRate = vSettings.frameRate ?? 30;
  const sampleRate = aSettings?.sampleRate ?? (audioTrack ? 48_000 : null);
  const channels = aSettings?.channelCount ?? (audioTrack ? 1 : null);

  // Use native WebCodecs AAC when supported; otherwise Opus (no LGPL WASM encoder).
  // Server FFmpeg transcodes Opus to AAC on export.
  const audioCodec = audioTrack
    ? capabilities.aacEncoder
      ? "aac"
      : capabilities.opusEncoder
        ? "opus"
        : null
    : null;

  const videoProcessor = new Processor<VideoFrame>({ track: videoTrack });
  const audioProcessor =
    audioTrack && audioCodec ? new Processor<AudioData>({ track: audioTrack }) : null;

  const worker = new Worker(
    new URL("../../workers/capture.worker.ts", import.meta.url),
    { type: "module" },
  );

  let finalizedPromise: Promise<RecordingSessionManifest> | null = null;
  let resolveFinalized!: (manifest: RecordingSessionManifest) => void;
  let rejectFinalized!: (err: Error) => void;
  let stopping = false;

  const detachListeners: Array<() => void> = [];

  const donePromise = new Promise<RecordingSessionManifest>((res, rej) => {
    resolveFinalized = res;
    rejectFinalized = rej;
  });

  const readyPromise = new Promise<void>((res, rej) => {
    worker.onmessage = (ev: MessageEvent<CaptureWorkerOutMessage>) => {
      const msg = ev.data;
      if (msg.type === "ready") {
        res();
        return;
      }
      if (msg.type === "telemetry") {
        callbacks.onTelemetry({
          elapsedMs: msg.elapsedMs,
          flushedBytes: msg.flushedBytes,
          flushedFragments: msg.flushedFragments,
          droppedFrames: msg.droppedFrames,
          encodedFrames: msg.encodedFrames,
          skewMs: msg.skewMs,
          videoCodec: "avc",
          audioCodec,
          width,
          height,
          frameRate,
          usedHeapBytes: getUsedHeapBytes(),
        });
        return;
      }
      if (msg.type === "finalized") {
        for (const detach of detachListeners) detach();
        callbacks.onFinalized(msg.manifest);
        worker.terminate();
        resolveFinalized(msg.manifest);
        return;
      }
      if (msg.type === "error") {
        callbacks.onError(msg.message);
        rej(new Error(msg.message));
      }
    };

    worker.onerror = (ev) => {
      const err = new Error(ev.message || "Capture worker crashed");
      callbacks.onError(err.message);
      rej(err);
      rejectFinalized(err);
    };
  });

  const stop = (
    reason: TrackEndReason = "user_stopped",
    endedTrackKind: "video" | "audio" | null = null,
    endedTrackLabel: string | null = null,
  ): Promise<RecordingSessionManifest> => {
    if (finalizedPromise) return finalizedPromise;
    stopping = true;
    for (const detach of detachListeners) detach();
    const stopMsg: CaptureWorkerInMessage = {
      type: "stop",
      reason,
      endedTrackKind,
      endedTrackLabel,
    };
    worker.postMessage(stopMsg);
    finalizedPromise = donePromise;
    return finalizedPromise;
  };

  for (const track of stream.getTracks()) {
    const onEnded = () => {
      if (!stopping) {
        void stop(
          "track_ended_unexpectedly",
          track.kind === "video" ? "video" : "audio",
          track.label || null,
        );
      }
    };
    track.addEventListener("ended", onEnded);
    detachListeners.push(() => track.removeEventListener("ended", onEnded));
  }

  const startMsg: CaptureWorkerInMessage = {
    type: "start",
    sessionId,
    videoReadable: videoProcessor.readable,
    audioReadable: audioProcessor ? audioProcessor.readable : null,
    width,
    height,
    frameRate,
    sampleRate,
    channels,
    audioCodec,
    avcProfile,
    ...(framing ? { framing } : {}),
  };

  const transfers: Transferable[] = [videoProcessor.readable];
  if (audioProcessor) transfers.push(audioProcessor.readable);
  worker.postMessage(startMsg, transfers);

  await readyPromise;

  return {
    pipeline: "webcodecs-mediabunny",
    sessionId,
    stop,
    simulateCrash: () => {
      for (const detach of detachListeners) detach();
      worker.terminate();
      rejectFinalized(new Error("Capture worker terminated (simulated crash)"));
    },
  };
}
