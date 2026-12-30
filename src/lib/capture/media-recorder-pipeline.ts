import { opfsStorage } from "@/lib/opfs-storage";
import type {
  CaptureSessionHandle,
  StartCaptureOptions,
} from "@/lib/capture/types";
import type {
  RecordingSessionManifest,
  TrackEndReason,
} from "@/lib/schemas/recording";

function pickRecorderMimeType(): { mimeType: string; filename: string } {
  const candidates: Array<{ mimeType: string; filename: string }> = [
    { mimeType: "video/mp4;codecs=avc1,mp4a.40.2", filename: "media.mp4" },
    { mimeType: "video/webm;codecs=vp9,opus", filename: "media.webm" },
    { mimeType: "video/webm;codecs=vp8,opus", filename: "media.webm" },
    { mimeType: "video/webm", filename: "media.webm" },
  ];
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c.mimeType)) return c;
  }
  return { mimeType: "video/webm", filename: "media.webm" };
}

export async function startMediaRecorderCapture(
  options: StartCaptureOptions,
): Promise<CaptureSessionHandle> {
  const { sessionId, stream, framing, callbacks } = options;
  const videoTrack = stream.getVideoTracks()[0];
  if (!videoTrack) {
    throw new Error("No active video track found on stream");
  }
  const audioTrack = stream.getAudioTracks()[0] ?? null;
  const vSettings = videoTrack.getSettings();
  const aSettings = audioTrack?.getSettings();

  const { mimeType, filename } = pickRecorderMimeType();
  const isMp4 = filename.endsWith(".mp4");

  await opfsStorage.createSession({
    sessionId,
    pipeline: "mediarecorder",
    file: {
      filename,
      mimeType,
      videoCodec: isMp4 ? "avc" : "vp9",
      audioCodec: audioTrack ? (isMp4 ? "aac" : "opus") : null,
      width: vSettings.width ?? 1280,
      height: vSettings.height ?? 720,
      frameRate: vSettings.frameRate ?? 30,
      sampleRate: aSettings?.sampleRate ?? (audioTrack ? 48_000 : null),
      channels: aSettings?.channelCount ?? (audioTrack ? 1 : null),
    },
    ...(framing ? { framing } : {}),
  });

  const recorder = new MediaRecorder(stream, { mimeType });
  const startWallMs = Date.now();
  let flushedBytes = 0;
  let flushedFragments = 0;
  let finalizedPromise: Promise<RecordingSessionManifest> | null = null;
  let writeChain: Promise<void> = Promise.resolve();
  let stopping = false;
  let lastError: string | null = null;

  const stopTracksCleanup: Array<() => void> = [];

  const finalizeTake = (
    reason: TrackEndReason,
    endedTrackKind: "video" | "audio" | null = null,
    endedTrackLabel: string | null = null,
  ): Promise<RecordingSessionManifest> => {
    if (finalizedPromise) return finalizedPromise;
    stopping = true;
    for (const detach of stopTracksCleanup) detach();

    finalizedPromise = new Promise<RecordingSessionManifest>(
      (resolve, reject) => {
        const finish = () => {
          void writeChain
            .then(() =>
              opfsStorage.finalize(sessionId, {
                status: "finalized",
                endReason: lastError ? "encoder_error" : reason,
                endedTrackKind,
                endedTrackLabel,
                durationMs: Date.now() - startWallMs,
                droppedFrames: 0,
              }),
            )
            .then((manifest) => {
              callbacks.onFinalized(manifest);
              resolve(manifest);
            })
            .catch(reject);
        };

        if (recorder.state === "inactive") {
          finish();
          return;
        }
        recorder.addEventListener("stop", finish, { once: true });
        try {
          recorder.stop();
        } catch {
          finish();
        }
      },
    );
    return finalizedPromise;
  };

  for (const track of stream.getTracks()) {
    const onEnded = () => {
      if (!stopping) {
        void finalizeTake(
          "track_ended_unexpectedly",
          track.kind === "video" ? "video" : "audio",
          track.label || null,
        );
      }
    };
    track.addEventListener("ended", onEnded);
    stopTracksCleanup.push(() => track.removeEventListener("ended", onEnded));
  }

  recorder.ondataavailable = (ev) => {
    if (!ev.data || ev.data.size === 0) return;
    const blob = ev.data;
    writeChain = writeChain
      .then(async () => {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        await opfsStorage.write(sessionId, bytes);
        const manifest = await opfsStorage.flush(sessionId, {
          durationMs: Date.now() - startWallMs,
          droppedFrames: 0,
          fragmentsDelta: 1,
        });
        flushedBytes = manifest.flushedBytes;
        flushedFragments = manifest.flushedFragments;
        callbacks.onTelemetry({
          elapsedMs: Date.now() - startWallMs,
          flushedBytes,
          flushedFragments,
          droppedFrames: 0,
          videoCodec: isMp4 ? "avc" : "vp9",
          audioCodec: audioTrack ? (isMp4 ? "aac" : "opus") : null,
          width: vSettings.width ?? 1280,
          height: vSettings.height ?? 720,
          frameRate: vSettings.frameRate ?? 30,
          usedHeapBytes: getUsedHeapBytes(),
        });
      })
      .catch((err) => {
        const msg = err instanceof Error ? err.message : String(err);
        lastError = msg;
        callbacks.onError(msg);
      });
  };

  recorder.onerror = () => {
    lastError = "MediaRecorder error";
    callbacks.onError(lastError);
    void finalizeTake("encoder_error");
  };

  recorder.start(1000);

  return {
    pipeline: "mediarecorder",
    sessionId,
    stop: (reason = "user_stopped", kind = null, label = null) =>
      finalizeTake(reason, kind, label),
    simulateCrash: () => {
      for (const detach of stopTracksCleanup) detach();
      opfsStorage.terminateForCrashTest();
      try {
        recorder.stop();
      } catch {
        // Ignore on simulated crash.
      }
    },
  };
}

function getUsedHeapBytes(): number | null {
  const perf = performance as Performance & {
    memory?: { usedJSHeapSize: number };
  };
  return perf.memory ? perf.memory.usedJSHeapSize : null;
}
