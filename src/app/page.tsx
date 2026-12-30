"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { APP_CONFIG } from "@/lib/config/app";
import {
  detectCaptureCapabilities,
  type AvcProfileId,
  type CaptureSessionHandle,
} from "@/lib/capture/types";
import { startMediaRecorderCapture } from "@/lib/capture/media-recorder-pipeline";
import { startWebCodecsCapture } from "@/lib/capture/webcodecs-pipeline";
import { opfsStorage } from "@/lib/opfs-storage";
import { formatBytes, formatRealResolution } from "@/lib/sync";
import { useSpikeStore, type TakeMode } from "@/stores/spike-store";
import type { RecordingSessionManifest } from "@/lib/schemas/recording";

const DRY_RUN_CLAP_WINDOWS_SEC: ReadonlyArray<{ at: number; label: string }> = [
  { at: 5, label: "Clap now (0:05)" },
  { at: 55, label: "Clap now (0:55)" },
];

const SOAK_CLAP_WINDOWS_SEC: ReadonlyArray<{ at: number; label: string }> = [
  { at: 10, label: "Clap now (0:10)" },
  { at: 300, label: "Clap now (5:00)" },
  { at: 590, label: "Clap now (9:50)" },
];

function formatClock(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function describeEndReason(manifest: RecordingSessionManifest): string {
  switch (manifest.endReason) {
    case "user_stopped":
      return `Saved take (${formatClock(manifest.durationMs)}).`;
    case "track_ended_unexpectedly": {
      const kind = manifest.endedTrackKind ?? "media";
      const label = manifest.endedTrackLabel ? ` (${manifest.endedTrackLabel})` : "";
      return `Your ${kind}${label} stopped unexpectedly — your take up to ${formatClock(manifest.durationMs)} was saved.`;
    }
    case "encoder_error":
      return `Recording hit an encoder error — partial take up to ${formatClock(manifest.durationMs)} was saved.`;
    case "crashed_or_unfinalized":
      return `Recovered take (${formatClock(manifest.durationMs)}) after unexpected interruption.`;
    default:
      return `Take saved (${formatClock(manifest.durationMs)}).`;
  }
}

export default function SpikePage() {
  const {
    phase,
    statusMessage,
    errorMessage,
    capabilities,
    budget,
    pipeline,
    avcProfile,
    takeMode,
    videoDevices,
    audioDevices,
    selectedVideoId,
    selectedAudioId,
    actualSettings,
    telemetry,
    samples,
    sessions,
    playbackUrl,
    playbackLabel,
    setPhase,
    setError,
    setCapabilities,
    setBudget,
    setPipeline,
    setAvcProfile,
    setTakeMode,
    setDevices,
    setSelectedVideoId,
    setSelectedAudioId,
    setActualSettings,
    setTelemetry,
    appendSample,
    clearSamples,
    setSessions,
    setLastFinalized,
    setPlayback,
  } = useSpikeStore();

  const previewRef = useRef<HTMLVideoElement | null>(null);
  const playbackRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const sessionRef = useRef<CaptureSessionHandle | null>(null);
  const lastSampleSecRef = useRef<number>(-1);
  const [playbackTime, setPlaybackTime] = useState({ current: 0, duration: 0 });
  const [rVfcDrops, setRVfcDrops] = useState(0);
  const [rVfcTotal, setRVfcTotal] = useState(0);
  const [tabHiddenDuringTake, setTabHiddenDuringTake] = useState(false);
  const [tabHiddenEvents, setTabHiddenEvents] = useState(0);

  const refreshSessions = useCallback(async () => {
    try {
      const list = await opfsStorage.listSessions();
      setSessions(list);
    } catch {
      // Surface only during recording/recovery actions.
    }
  }, [setSessions]);

  const stopPreviewStream = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  const openStream = useCallback(
    async (videoId?: string, audioId?: string) => {
      stopPreviewStream();
      setPhase("loading", "Requesting highest real camera resolution and microphone…");
      try {
        const videoConstraints: MediaTrackConstraints = {
          width: { ideal: 3840 },
          height: { ideal: 2160 },
          frameRate: { ideal: 60 },
          ...(videoId ? { deviceId: { exact: videoId } } : {}),
        };
        const audioConstraints: MediaTrackConstraints = {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          ...(audioId ? { deviceId: { exact: audioId } } : {}),
        };
        const stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraints,
          audio: audioConstraints,
        });
        streamRef.current = stream;

        const vTrack = stream.getVideoTracks()[0];
        const aTrack = stream.getAudioTracks()[0];
        if (!vTrack) {
          throw new Error("No video track returned by camera.");
        }
        const vs = vTrack.getSettings();
        const as = aTrack?.getSettings();
        setActualSettings({
          width: vs.width ?? 0,
          height: vs.height ?? 0,
          frameRate: vs.frameRate ? Number(vs.frameRate.toFixed(2)) : 0,
          sampleRate: as?.sampleRate ?? null,
          channels: as?.channelCount ?? null,
          videoLabel: vTrack.label || "Camera",
          audioLabel: aTrack?.label || "Microphone",
        });

        const allDevices = await navigator.mediaDevices.enumerateDevices();
        const vids = allDevices.filter((d) => d.kind === "videoinput");
        const auds = allDevices.filter((d) => d.kind === "audioinput");
        setDevices(vids, auds);
        setSelectedVideoId(vs.deviceId ?? videoId ?? vids[0]?.deviceId ?? "");
        setSelectedAudioId(as?.deviceId ?? audioId ?? auds[0]?.deviceId ?? "");

        if (previewRef.current) {
          previewRef.current.srcObject = stream;
          await previewRef.current.play().catch(() => {});
        }
        setPhase("ready", "Ready to record.");
      } catch (err) {
        const domErr = err as { name?: string; message?: string };
        if (domErr.name === "NotAllowedError" || domErr.name === "PermissionDeniedError") {
          setPhase(
            "permission-denied",
            "Camera or microphone permission was denied. Allow access in Chrome site settings, then click Retry.",
          );
          return;
        }
        setError(domErr.message || "Could not open camera or microphone.");
      }
    },
    [
      setActualSettings,
      setDevices,
      setError,
      setPhase,
      setSelectedAudioId,
      setSelectedVideoId,
      stopPreviewStream,
    ],
  );

  // Initial capability check + OPFS session discovery + camera open.
  useEffect(() => {
    let active = true;
    (async () => {
      const caps = await detectCaptureCapabilities();
      if (!active) return;
      setCapabilities(caps);
      if (!caps.secureContext || !caps.getUserMedia || !caps.opfsSyncAccessHandle) {
        setPhase(
          "unsupported",
          "This browser cannot run the local OPFS recorder. Open localhost in desktop Chrome or Edge.",
        );
        return;
      }
      await opfsStorage.requestPersistence();
      const budgetEst = await opfsStorage.estimateBudget();
      if (active) setBudget(budgetEst);
      await refreshSessions();
      if (active) await openStream();
    })();
    return () => {
      active = false;
      stopPreviewStream();
    };
  }, [openStream, refreshSessions, setBudget, setCapabilities, setPhase, stopPreviewStream]);

  // Track per-take preview dropped/total frames (baselined at recording start)
  // and whether the tab became hidden during the take.
  useEffect(() => {
    if (phase !== "recording") return;

    const video = previewRef.current as
      | (HTMLVideoElement & {
          requestVideoFrameCallback?: (cb: () => void) => number;
          cancelVideoFrameCallback?: (id: number) => void;
          getVideoPlaybackQuality?: () => {
            droppedVideoFrames: number;
            totalVideoFrames: number;
          };
        })
      | null;

    const startQuality = video?.getVideoPlaybackQuality?.();
    const baseDropped = startQuality?.droppedVideoFrames ?? 0;
    const baseTotal = startQuality?.totalVideoFrames ?? 0;

    const syncQuality = () => {
      const q = video?.getVideoPlaybackQuality?.();
      if (!q) return;
      setRVfcDrops(Math.max(0, q.droppedVideoFrames - baseDropped));
      setRVfcTotal(Math.max(0, q.totalVideoFrames - baseTotal));
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        setTabHiddenDuringTake(true);
        setTabHiddenEvents((n) => n + 1);
      }
    };
    if (document.visibilityState === "hidden") {
      setTabHiddenDuringTake(true);
      setTabHiddenEvents(1);
    }
    document.addEventListener("visibilitychange", onVisibilityChange);

    let rafId = 0;
    if (video?.requestVideoFrameCallback) {
      const tick = () => {
        syncQuality();
        rafId = video.requestVideoFrameCallback!(tick);
      };
      rafId = video.requestVideoFrameCallback(tick);
    }

    return () => {
      syncQuality();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      if (rafId && video?.cancelVideoFrameCallback) {
        video.cancelVideoFrameCallback(rafId);
      }
    };
  }, [phase]);

  const handleStop = useCallback(async () => {
    const active = sessionRef.current;
    if (!active) return;
    sessionRef.current = null;
    setPhase("finalizing", "Flushing and saving take to local storage…");
    try {
      await active.stop("user_stopped");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [setError, setPhase]);

  const handleStart = useCallback(async () => {
    const stream = streamRef.current;
    if (!stream || !capabilities) return;
    setTelemetry(null);
    clearSamples();
    setRVfcDrops(0);
    setRVfcTotal(0);
    setTabHiddenDuringTake(false);
    setTabHiddenEvents(0);
    lastSampleSecRef.current = -1;
    setLastFinalized(null);

    const sessionId = `take-${new Date().toISOString().replace(/[:.]/g, "-")}`;
    const callbacks = {
      onTelemetry: (t: NonNullable<typeof telemetry>) => {
        setTelemetry(t);
        const sec = Math.floor(t.elapsedMs / 1000);
        if (sec === 0 || (sec >= 30 && sec - lastSampleSecRef.current >= 30)) {
          lastSampleSecRef.current = sec;
          appendSample({
            elapsedSec: sec,
            flushedBytes: t.flushedBytes,
            flushedFragments: t.flushedFragments,
            droppedFrames: t.droppedFrames,
            usedHeapBytes: t.usedHeapBytes,
          });
        }
      },
      onFinalized: (manifest: RecordingSessionManifest) => {
        sessionRef.current = null;
        setLastFinalized(manifest);
        setPhase("ready", describeEndReason(manifest));
        void refreshSessions();
        void opfsStorage.estimateBudget().then(setBudget);
        // Load saved take immediately into the playback check panel.
        void opfsStorage.readSessionFile(manifest.sessionId).then(({ blob }) => {
          setPlayback(URL.createObjectURL(blob), manifest.sessionId);
        }).catch(() => {});
      },
      onError: (msg: string) => {
        setError(msg);
      },
    };

    try {
      setPhase("recording", "Recording…");
      const handle =
        pipeline === "webcodecs-mediabunny"
          ? await startWebCodecsCapture({
              sessionId,
              stream,
              capabilities,
              avcProfile,
              callbacks,
            })
          : await startMediaRecorderCapture({ sessionId, stream, capabilities, callbacks });
      sessionRef.current = handle;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [
    appendSample,
    avcProfile,
    capabilities,
    clearSamples,
    pipeline,
    refreshSessions,
    setBudget,
    setError,
    setLastFinalized,
    setPhase,
    setPlayback,
    setTelemetry,
  ]);

  // Warn user gently before accidental close during active recording.
  useEffect(() => {
    if (phase !== "recording") return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [phase]);

  // Auto-stop dry run (60s) or soak run (600s) only if requested.
  useEffect(() => {
    if (phase !== "recording" || !telemetry) return;
    if (takeMode === "dry-run-60s" && telemetry.elapsedMs >= 60_000) {
      void handleStop();
    } else if (takeMode === "soak-600s" && telemetry.elapsedMs >= 600_000) {
      void handleStop();
    }
  }, [handleStop, phase, takeMode, telemetry]);

  // Keyboard shortcuts: Space or R to start/stop when focused outside controls.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "SELECT", "TEXTAREA", "BUTTON"].includes(target.tagName)) {
        return;
      }
      if (e.code === "Space" || e.key.toLowerCase() === "r") {
        if (phase === "ready") {
          e.preventDefault();
          void handleStart();
        } else if (phase === "recording") {
          e.preventDefault();
          void handleStop();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleStart, handleStop, phase]);

  const handleSimulateTrackEnd = () => {
    const active = sessionRef.current;
    const track = streamRef.current?.getAudioTracks()[0];
    if (!active || !track) return;
    // Triggers the exact same handler registered on `track.onended` without unplugging hardware.
    track.dispatchEvent(new Event("ended"));
  };

  const handleSimulateCrash = () => {
    const active = sessionRef.current;
    if (!active) return;
    active.simulateCrash();
    sessionRef.current = null;
    setPhase(
      "ready",
      "Writer worker stopped abruptly without finalizing. Refresh sessions or reload to test recovery.",
    );
    void refreshSessions();
  };

  const handleRecover = async (sessionId: string) => {
    try {
      const summary = await opfsStorage.recoverSession(sessionId);
      const { blob } = await opfsStorage.readSessionFile(sessionId);
      setPlayback(URL.createObjectURL(blob), `${sessionId} (recovered)`);
      setPhase(
        "ready",
        `Recovered ${formatBytes(summary.recoverableBytes)} (${summary.completeFragments} complete fragments, trimmed ${formatBytes(summary.discardedTailBytes)} incomplete tail).`,
      );
      await refreshSessions();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handlePlaySession = async (sessionId: string) => {
    try {
      const { blob } = await opfsStorage.readSessionFile(sessionId);
      setPlayback(URL.createObjectURL(blob), sessionId);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDownloadSession = async (sessionId: string, filename: string) => {
    const { blob } = await opfsStorage.readSessionFile(sessionId);
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${sessionId}-${filename}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  const handleDownloadTelemetry = () => {
    const report = {
      app: APP_CONFIG.name,
      pipeline,
      avcProfile: pipeline === "webcodecs-mediabunny" ? avcProfile : null,
      takeMode,
      actualSettings,
      samples,
      rVfcDrops,
      rVfcTotal,
      tabHiddenDuringTake,
      tabHiddenEvents,
      gpuMetrics: "not measured",
      exportedAtIso: new Date().toISOString(),
    };
    const blob = new Blob([JSON.stringify(report, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `firsttake-telemetry-${Date.now()}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  const handleDeleteSession = async (sessionId: string) => {
    await opfsStorage.deleteSession(sessionId);
    await refreshSessions();
  };

  const seekPlayback = (fraction: number) => {
    const el = playbackRef.current;
    if (!el || !Number.isFinite(el.duration) || el.duration <= 0) return;
    el.currentTime = el.duration * fraction;
  };

  const elapsedSec = telemetry ? telemetry.elapsedMs / 1000 : 0;
  const clapWindows =
    takeMode === "dry-run-60s"
      ? DRY_RUN_CLAP_WINDOWS_SEC
      : takeMode === "soak-600s"
        ? SOAK_CLAP_WINDOWS_SEC
        : null;
  const activeClapPrompt =
    phase === "recording" && clapWindows
      ? clapWindows.find((w) => elapsedSec >= w.at - 1 && elapsedSec <= w.at + 3) ?? null
      : null;

  const recoverableItems = sessions.filter(
    (s) => s.manifest.status === "recording" || s.manifest.status === "interrupted",
  );

  return (
    <main className="min-h-screen bg-[var(--stage-bg)] text-[var(--stage-fg)]">
      {/* Top bar */}
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--stage-line)] px-6 py-3">
        <div className="flex items-center gap-3">
          <span className="text-base font-semibold tracking-tight">{APP_CONFIG.name}</span>
          <span className="text-xs text-[var(--stage-muted)]">Phase 0 capture spike</span>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-xs text-[var(--stage-muted)]">
          {actualSettings && actualSettings.width > 0 ? (
            <span>
              Camera: {formatRealResolution(actualSettings.width, actualSettings.height)} @{" "}
              {actualSettings.frameRate} fps
            </span>
          ) : (
            <span>Camera: not open</span>
          )}
          {budget && (
            <span>
              Browser storage: {formatBytes(budget.usageBytes)} used /{" "}
              {formatBytes(budget.quotaBytes)} budget
              {budget.persisted ? " (persisted)" : " (best-effort)"}
            </span>
          )}
        </div>
      </header>

      {/* Recovery banner */}
      {recoverableItems.length > 0 && (
        <section
          aria-live="polite"
          className="border-b border-[var(--stage-line)] bg-[var(--stage-surface)] px-6 py-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm">
              Found {recoverableItems.length} unfinished recording
              {recoverableItems.length > 1 ? "s" : ""} in local storage.
            </p>
            <div className="flex gap-2">
              {recoverableItems.slice(0, 1).map((item) => (
                <button
                  key={item.manifest.sessionId}
                  type="button"
                  onClick={() => void handleRecover(item.manifest.sessionId)}
                  className="rounded border border-[var(--stage-line)] bg-[var(--stage-fg)] px-3 py-1.5 text-xs font-medium text-[var(--stage-bg)]"
                >
                  Recover &amp; Play
                </button>
              ))}
              {recoverableItems.slice(0, 1).map((item) => (
                <button
                  key={`${item.manifest.sessionId}-del`}
                  type="button"
                  onClick={() => void handleDeleteSession(item.manifest.sessionId)}
                  className="rounded border border-[var(--stage-line)] px-3 py-1.5 text-xs text-[var(--stage-muted)]"
                >
                  Discard
                </button>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Clap prompt cue (visual only so mic records clean physical clap) */}
      {activeClapPrompt && (
        <div
          role="status"
          aria-live="assertive"
          className="border-b border-[var(--stage-line)] bg-[var(--stage-fg)] px-6 py-4 text-center text-lg font-semibold text-[var(--stage-bg)]"
        >
          {activeClapPrompt.label}
        </div>
      )}

      <div className="mx-auto grid max-w-6xl gap-6 p-6 lg:grid-cols-[1fr_320px]">
        {/* Stage column */}
        <div className="space-y-4">
          <div className="relative aspect-video overflow-hidden rounded border border-[var(--stage-line)] bg-black">
            <video
              ref={previewRef}
              muted
              playsInline
              autoPlay
              className="h-full w-full object-contain"
            />

            {phase === "recording" && (
              <div className="absolute left-4 top-4 flex items-center gap-2 rounded bg-[var(--stage-bg)] px-3 py-1.5 text-xs font-medium">
                <span
                  aria-hidden="true"
                  className="inline-block h-2.5 w-2.5 rounded-full bg-[var(--tally-red)]"
                />
                <span>REC {formatClock(telemetry?.elapsedMs ?? 0)}</span>
              </div>
            )}

            {(phase === "loading" ||
              phase === "permission-denied" ||
              phase === "unsupported" ||
              phase === "error") && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[var(--stage-bg)] p-6 text-center">
                <h2 className="text-base font-medium">
                  {phase === "loading" && "Starting camera"}
                  {phase === "permission-denied" && "Camera or microphone blocked"}
                  {phase === "unsupported" && "Browser feature missing"}
                  {phase === "error" && "Something went wrong"}
                </h2>
                <p className="max-w-md text-sm text-[var(--stage-muted)]">
                  {phase === "error" ? errorMessage : statusMessage}
                </p>
                {(phase === "permission-denied" || phase === "error") && (
                  <button
                    type="button"
                    onClick={() => void openStream()}
                    className="rounded border border-[var(--stage-line)] bg-[var(--stage-fg)] px-4 py-2 text-sm font-medium text-[var(--stage-bg)]"
                  >
                    Retry
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Primary record bar */}
          <div className="flex flex-wrap items-center justify-between gap-4 rounded border border-[var(--stage-line)] bg-[var(--stage-surface)] px-5 py-4">
            <div className="min-w-0 flex-1">
              <p aria-live="polite" className="text-sm font-medium">
                {phase === "recording"
                  ? "Recording to local browser storage…"
                  : statusMessage || "Ready"}
              </p>
              {telemetry && (
                <p className="mt-1 text-xs text-[var(--stage-muted)]">
                  Flushed: {formatBytes(telemetry.flushedBytes)} ({telemetry.flushedFragments}{" "}
                  chunks) · Frames: {telemetry.encodedFrames ?? "—"} · Dropped:{" "}
                  {telemetry.droppedFrames} encoder / {rVfcDrops} preview
                  {telemetry.skewMs !== undefined ? ` · Skew: ${telemetry.skewMs} ms` : ""} ·
                  Codec: {telemetry.videoCodec} / {telemetry.audioCodec ?? "none"}
                  {telemetry.usedHeapBytes !== null
                    ? ` · JS heap: ${formatBytes(telemetry.usedHeapBytes)}`
                    : ""}
                </p>
              )}
            </div>

            <div className="flex items-center gap-3">
              {phase === "recording" ? (
                <button
                  type="button"
                  onClick={() => void handleStop()}
                  className="rounded-full bg-[var(--tally-red)] px-6 py-3 text-sm font-semibold text-white hover:bg-[var(--tally-red-hover)]"
                >
                  Stop recording
                </button>
              ) : (
                <button
                  type="button"
                  disabled={phase !== "ready"}
                  onClick={() => void handleStart()}
                  className="rounded-full bg-[var(--tally-red)] px-6 py-3 text-sm font-semibold text-white hover:bg-[var(--tally-red-hover)] disabled:opacity-40"
                >
                  Start recording
                </button>
              )}
            </div>
          </div>

          {/* Diagnostics (spike only) */}
          {phase === "recording" && (
            <div className="flex flex-wrap items-center gap-3 rounded border border-[var(--stage-line)] bg-[var(--stage-surface)] px-4 py-3 text-xs">
              <span className="text-[var(--stage-muted)]">Spike tests:</span>
              <button
                type="button"
                onClick={handleSimulateTrackEnd}
                className="rounded border border-[var(--stage-line)] px-3 py-1.5 text-[var(--stage-fg)]"
              >
                Simulate mic track end
              </button>
              <button
                type="button"
                onClick={handleSimulateCrash}
                className="rounded border border-[var(--stage-line)] px-3 py-1.5 text-[var(--stage-fg)]"
              >
                Kill writer worker
              </button>
            </div>
          )}

          {/* Playback check panel */}
          {playbackUrl && (
            <section className="space-y-3 rounded border border-[var(--stage-line)] bg-[var(--stage-surface)] p-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-medium">Playback &amp; seek check: {playbackLabel}</h2>
                <span className="text-xs text-[var(--stage-muted)]">
                  {playbackTime.current.toFixed(1)}s /{" "}
                  {Number.isFinite(playbackTime.duration)
                    ? `${playbackTime.duration.toFixed(1)}s`
                    : "unknown"}
                </span>
              </div>
              <video
                ref={playbackRef}
                src={playbackUrl}
                controls
                onLoadedMetadata={(e) =>
                  setPlaybackTime({
                    current: e.currentTarget.currentTime,
                    duration: e.currentTarget.duration,
                  })
                }
                onTimeUpdate={(e) =>
                  setPlaybackTime({
                    current: e.currentTarget.currentTime,
                    duration: e.currentTarget.duration,
                  })
                }
                className="aspect-video w-full rounded bg-black"
              />
              <div className="flex flex-wrap gap-2 text-xs">
                {[0.25, 0.5, 0.75].map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => seekPlayback(f)}
                    className="rounded border border-[var(--stage-line)] px-3 py-1"
                  >
                    Seek {Math.round(f * 100)}%
                  </button>
                ))}
                {samples.length > 0 && (
                  <button
                    type="button"
                    onClick={handleDownloadTelemetry}
                    className="rounded border border-[var(--stage-line)] px-3 py-1"
                  >
                    Download telemetry JSON
                  </button>
                )}
              </div>
            </section>
          )}
        </div>

        {/* Side controls */}
        <aside className="space-y-4">
          <div className="space-y-3 rounded border border-[var(--stage-line)] bg-[var(--stage-surface)] p-4 text-sm">
            <h2 className="font-medium">Capture settings</h2>

            <label className="block space-y-1">
              <span className="text-xs text-[var(--stage-muted)]">Pipeline</span>
              <select
                value={pipeline}
                disabled={phase === "recording"}
                onChange={(e) =>
                  setPipeline(
                    e.target.value === "mediarecorder"
                      ? "mediarecorder"
                      : "webcodecs-mediabunny",
                  )
                }
                className="w-full rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] px-2.5 py-1.5 text-xs"
              >
                <option value="webcodecs-mediabunny">WebCodecs + Mediabunny (fMP4)</option>
                <option value="mediarecorder">MediaRecorder (baseline)</option>
              </select>
            </label>

            {pipeline === "webcodecs-mediabunny" && (
              <label className="block space-y-1">
                <span className="text-xs text-[var(--stage-muted)]">H.264 profile</span>
                <select
                  value={avcProfile}
                  disabled={phase === "recording"}
                  onChange={(e) => setAvcProfile(e.target.value as AvcProfileId)}
                  className="w-full rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] px-2.5 py-1.5 text-xs"
                >
                  <option value="high">High (avc1.6400)</option>
                  <option value="baseline">Constrained Baseline (avc1.4200)</option>
                </select>
              </label>
            )}

            <label className="block space-y-1">
              <span className="text-xs text-[var(--stage-muted)]">Take mode</span>
              <select
                value={takeMode}
                disabled={phase === "recording"}
                onChange={(e) => setTakeMode(e.target.value as TakeMode)}
                className="w-full rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] px-2.5 py-1.5 text-xs"
              >
                <option value="dry-run-60s">1-minute dry run (claps at 0:05 / 0:55)</option>
                <option value="soak-600s">10-minute drift run (claps at 0:10 / 5:00 / 9:50)</option>
                <option value="free">Free take (manual stop)</option>
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-xs text-[var(--stage-muted)]">Camera</span>
              <select
                value={selectedVideoId}
                disabled={phase === "recording" || videoDevices.length === 0}
                onChange={(e) => void openStream(e.target.value, selectedAudioId)}
                className="w-full rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] px-2.5 py-1.5 text-xs"
              >
                {videoDevices.length === 0 && <option value="">No camera found</option>}
                {videoDevices.map((d, i) => (
                  <option key={d.deviceId || i} value={d.deviceId}>
                    {d.label || `Camera ${i + 1}`}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-xs text-[var(--stage-muted)]">Microphone</span>
              <select
                value={selectedAudioId}
                disabled={phase === "recording" || audioDevices.length === 0}
                onChange={(e) => void openStream(selectedVideoId, e.target.value)}
                className="w-full rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] px-2.5 py-1.5 text-xs"
              >
                {audioDevices.length === 0 && <option value="">No microphone found</option>}
                {audioDevices.map((d, i) => (
                  <option key={d.deviceId || i} value={d.deviceId}>
                    {d.label || `Microphone ${i + 1}`}
                  </option>
                ))}
              </select>
            </label>

            {capabilities && (
              <dl className="grid grid-cols-2 gap-x-2 gap-y-1 border-t border-[var(--stage-line)] pt-3 text-xs">
                <dt className="text-[var(--stage-muted)]">WebCodecs AVC</dt>
                <dd>{capabilities.avcEncoder ? "yes" : "no"}</dd>
                <dt className="text-[var(--stage-muted)]">WebCodecs AAC</dt>
                <dd>{capabilities.aacEncoder ? "yes" : "no (Opus)"}</dd>
                <dt className="text-[var(--stage-muted)]">WebCodecs Opus</dt>
                <dd>{capabilities.opusEncoder ? "yes" : "no"}</dd>
                <dt className="text-[var(--stage-muted)]">OPFS worker</dt>
                <dd>{capabilities.opfsSyncAccessHandle ? "yes" : "no"}</dd>
                <dt className="text-[var(--stage-muted)]">GPU benchmark</dt>
                <dd>not measured</dd>
              </dl>
            )}
          </div>

          <div className="space-y-2 rounded border border-[var(--stage-line)] bg-[var(--stage-surface)] p-4 text-sm">
            <div className="flex items-center justify-between">
              <h2 className="font-medium">Local takes</h2>
              <button
                type="button"
                onClick={() => void refreshSessions()}
                className="text-xs text-[var(--stage-muted)] underline"
              >
                Refresh
              </button>
            </div>
            {sessions.length === 0 ? (
              <p className="text-xs text-[var(--stage-muted)]">No saved takes yet.</p>
            ) : (
              <ul className="space-y-2">
                {sessions.map((s) => (
                  <li
                    key={s.manifest.sessionId}
                    className="space-y-1.5 rounded border border-[var(--stage-line)] p-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium">{s.manifest.sessionId}</span>
                      <span className="text-[var(--stage-muted)]">{s.manifest.status}</span>
                    </div>
                    <p className="text-[var(--stage-muted)]">
                      {formatClock(s.manifest.durationMs)} · {formatBytes(s.fileSizeBytes)} ·{" "}
                      {s.manifest.pipeline === "webcodecs-mediabunny" ? "fMP4" : "MediaRecorder"}
                    </p>
                    {s.manifest.endReason === "track_ended_unexpectedly" && (
                      <p className="text-[var(--stage-fg)]">
                        Saved after {s.manifest.endedTrackKind ?? "track"} ended unexpectedly
                      </p>
                    )}
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {(s.manifest.status === "recording" ||
                        s.manifest.status === "interrupted") && (
                        <button
                          type="button"
                          onClick={() => void handleRecover(s.manifest.sessionId)}
                          className="rounded border border-[var(--stage-line)] bg-[var(--stage-fg)] px-2 py-0.5 text-[var(--stage-bg)]"
                        >
                          Recover
                        </button>
                      )}
                      {s.canPlay && (
                        <button
                          type="button"
                          onClick={() => void handlePlaySession(s.manifest.sessionId)}
                          className="rounded border border-[var(--stage-line)] px-2 py-0.5"
                        >
                          Play
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          void handleDownloadSession(s.manifest.sessionId, s.manifest.file.filename)
                        }
                        className="rounded border border-[var(--stage-line)] px-2 py-0.5"
                      >
                        Download
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteSession(s.manifest.sessionId)}
                        className="rounded border border-[var(--stage-line)] px-2 py-0.5 text-[var(--stage-muted)]"
                      >
                        Delete
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>
      </div>
    </main>
  );
}
