"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CropPreview } from "@/components/crop-preview";
import { ScriptNotepad } from "@/components/script-notepad";
import {
  detectCaptureCapabilities,
  type AvcProfileId,
  type CaptureSessionHandle,
} from "@/lib/capture/types";
import { startMediaRecorderCapture } from "@/lib/capture/media-recorder-pipeline";
import { startWebCodecsCapture } from "@/lib/capture/webcodecs-pipeline";
import { BrandWordmark } from "@/components/brand-wordmark";
import { APP_CONFIG } from "@/lib/config/app";
import { getSafeZoneInsets } from "@/lib/config/safe-zones";
import {
  computeCropBox,
  DEFAULT_FRAMING,
  FramingSchema,
  getEffectiveDimensions,
  getUpscaleWarning,
  RATIO_OPTIONS,
  type Framing,
  type RotationDeg,
} from "@/lib/framing";
import { opfsStorage } from "@/lib/opfs-storage";
import { formatBytes, formatRealResolution } from "@/lib/sync";
import { useNotesStore } from "@/stores/notes-store";
import { useSpikeStore, type TakeMode } from "@/stores/spike-store";
import type { RecordingSessionManifest } from "@/lib/schemas/recording";

const MIN_VIEWPORT_WIDTH = 1280;
const MIN_VIEWPORT_HEIGHT = 600;
const FRAMING_STORAGE_KEY = "firsttake:framing:v1";
const SAFE_ZONES_STORAGE_KEY = "firsttake:safe-zones:v1";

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

function nextRotation(deg: RotationDeg): RotationDeg {
  if (deg === 0) return 90;
  if (deg === 90) return 180;
  if (deg === 180) return 270;
  return 0;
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

function loadSavedFraming(): Framing {
  try {
    const raw = window.localStorage.getItem(FRAMING_STORAGE_KEY);
    if (!raw) return DEFAULT_FRAMING;
    const parsed = FramingSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : DEFAULT_FRAMING;
  } catch {
    return DEFAULT_FRAMING;
  }
}

function loadSavedSafeZones(): boolean {
  try {
    return window.localStorage.getItem(SAFE_ZONES_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export default function StudioPage() {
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

  // Subscribe strictly to layout fields so typing/scrolling in notes never re-renders the stage.
  const notesPosition = useNotesStore((s) => s.position);

  const previewRef = useRef<HTMLVideoElement | null>(null);
  const playbackRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const sessionRef = useRef<CaptureSessionHandle | null>(null);
  const lastSampleSecRef = useRef<number>(-1);
  const framingPersistTimerRef = useRef<number | null>(null);

  const [viewport, setViewport] = useState<{ w: number; h: number } | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [framing, setFraming] = useState<Framing>(DEFAULT_FRAMING);
  const [framingHydrated, setFramingHydrated] = useState(false);
  const [showSafeZones, setShowSafeZones] = useState(false);

  const [playbackManifest, setPlaybackManifest] = useState<RecordingSessionManifest | null>(null);
  const [playbackFraming, setPlaybackFraming] = useState<Framing>(DEFAULT_FRAMING);
  const [playbackVideoDims, setPlaybackVideoDims] = useState<{ w: number; h: number }>({
    w: 0,
    h: 0,
  });
  const [playbackPlaying, setPlaybackPlaying] = useState(false);
  const [playbackTime, setPlaybackTime] = useState({ current: 0, duration: 0 });

  const [rVfcDrops, setRVfcDrops] = useState(0);
  const [rVfcTotal, setRVfcTotal] = useState(0);
  const [tabHiddenDuringTake, setTabHiddenDuringTake] = useState(false);
  const [tabHiddenEvents, setTabHiddenEvents] = useState(0);

  // Measure viewport and hydrate saved framing/safe-zones once on mount.
  useEffect(() => {
    const updateViewport = () => {
      setViewport({ w: window.innerWidth, h: window.innerHeight });
    };
    updateViewport();
    window.addEventListener("resize", updateViewport);
    setFraming(loadSavedFraming());
    setShowSafeZones(loadSavedSafeZones());
    setFramingHydrated(true);
    return () => window.removeEventListener("resize", updateViewport);
  }, []);

  useEffect(() => {
    if (!framingHydrated) return;
    try {
      window.localStorage.setItem(FRAMING_STORAGE_KEY, JSON.stringify(framing));
    } catch {
      // Ignore quota/storage errors on private contexts.
    }
  }, [framing, framingHydrated]);

  useEffect(() => {
    if (!framingHydrated) return;
    try {
      window.localStorage.setItem(SAFE_ZONES_STORAGE_KEY, showSafeZones ? "1" : "0");
    } catch {
      // Ignore quota/storage errors.
    }
  }, [showSafeZones, framingHydrated]);

  useEffect(() => {
    return () => {
      if (framingPersistTimerRef.current !== null) {
        window.clearTimeout(framingPersistTimerRef.current);
      }
    };
  }, []);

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

  const isTooSmall =
    viewport !== null &&
    (viewport.w < MIN_VIEWPORT_WIDTH || viewport.h < MIN_VIEWPORT_HEIGHT);

  // Reattach active MediaStream whenever returning from playback or small-screen guard.
  useEffect(() => {
    if (!playbackUrl && !isTooSmall && previewRef.current && streamRef.current) {
      previewRef.current.srcObject = streamRef.current;
      void previewRef.current.play().catch(() => {});
    }
  }, [playbackUrl, isTooSmall]);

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

  const openPlaybackSession = useCallback(
    (blob: Blob, manifest: RecordingSessionManifest, label?: string) => {
      const bakedRot: RotationDeg =
        manifest.pipeline === "webcodecs-mediabunny"
          ? (manifest.framing?.rotationDeg ?? 0)
          : 0;
      const initialDims =
        manifest.file.width > 0 && manifest.file.height > 0
          ? getEffectiveDimensions(manifest.file.width, manifest.file.height, bakedRot)
          : { width: 0, height: 0 };
      setPlaybackManifest(manifest);
      setPlaybackFraming(manifest.framing ?? framing);
      setPlaybackVideoDims({ w: initialDims.width, h: initialDims.height });
      setPlaybackPlaying(false);
      setPlaybackTime({ current: 0, duration: manifest.durationMs / 1000 });
      setPlayback(URL.createObjectURL(blob), label ?? manifest.sessionId);
    },
    [framing, setPlayback],
  );

  const closePlayback = useCallback(() => {
    setPlayback(null, null);
    setPlaybackManifest(null);
    setPlaybackPlaying(false);
  }, [setPlayback]);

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
    closePlayback();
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
        void opfsStorage
          .readSessionFile(manifest.sessionId)
          .then(({ blob, manifest: fresh }) => {
            openPlaybackSession(blob, fresh, fresh.sessionId);
          })
          .catch(() => {});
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
              framing,
              callbacks,
            })
          : await startMediaRecorderCapture({
              sessionId,
              stream,
              capabilities,
              framing,
              callbacks,
            });
      sessionRef.current = handle;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, [
    appendSample,
    avcProfile,
    capabilities,
    clearSamples,
    closePlayback,
    framing,
    openPlaybackSession,
    pipeline,
    refreshSessions,
    setBudget,
    setError,
    setLastFinalized,
    setPhase,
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

  // Auto-stop dry run (60s) or soak run (600s) when selected.
  useEffect(() => {
    if (phase !== "recording" || !telemetry) return;
    if (takeMode === "dry-run-60s" && telemetry.elapsedMs >= 60_000) {
      void handleStop();
    } else if (takeMode === "soak-600s" && telemetry.elapsedMs >= 600_000) {
      void handleStop();
    }
  }, [handleStop, phase, takeMode, telemetry]);

  // Keyboard shortcuts: Space or R start/stop only outside notes, crop sliders, and inputs.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target) {
        if (target.closest("[data-notes-panel='true']")) return;
        if (target.closest("[data-crop-viewport='true']")) return;
        if (target.isContentEditable) return;
        if (["INPUT", "SELECT", "TEXTAREA", "BUTTON"].includes(target.tagName)) return;
      }
      if (playbackUrl) return;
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
  }, [handleStart, handleStop, phase, playbackUrl]);

  const activeFraming = playbackUrl ? playbackFraming : framing;

  const updateActiveFraming = useCallback(
    (patch: Partial<Framing>) => {
      if (playbackUrl && playbackManifest) {
        // Keep baked rotation tied to the recorded file's tkhd matrix during playback.
        const cropPatch: Partial<Framing> = {};
        if (patch.aspectRatio !== undefined) cropPatch.aspectRatio = patch.aspectRatio;
        if (patch.cropOffsetX !== undefined) cropPatch.cropOffsetX = patch.cropOffsetX;
        if (patch.cropOffsetY !== undefined) cropPatch.cropOffsetY = patch.cropOffsetY;
        if (Object.keys(cropPatch).length === 0) return;
        setPlaybackFraming((prev) => {
          const next: Framing = { ...prev, ...cropPatch };
          if (framingPersistTimerRef.current !== null) {
            window.clearTimeout(framingPersistTimerRef.current);
          }
          const sessionId = playbackManifest.sessionId;
          framingPersistTimerRef.current = window.setTimeout(() => {
            void opfsStorage
              .updateFraming(sessionId, next)
              .then((updated) => {
                setPlaybackManifest(updated);
                void refreshSessions();
              })
              .catch(() => {});
          }, 250);
          return next;
        });
        return;
      }
      if (phase === "recording") return;
      setFraming((prev) => ({ ...prev, ...patch }));
    },
    [phase, playbackManifest, playbackUrl, refreshSessions],
  );

  const handleSimulateTrackEnd = () => {
    const active = sessionRef.current;
    const track = streamRef.current?.getAudioTracks()[0];
    if (!active || !track) return;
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
      const { blob, manifest } = await opfsStorage.readSessionFile(sessionId);
      openPlaybackSession(blob, manifest, `${sessionId} (recovered)`);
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
      const { blob, manifest } = await opfsStorage.readSessionFile(sessionId);
      openPlaybackSession(blob, manifest, sessionId);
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
      framing,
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
    if (playbackManifest?.sessionId === sessionId) {
      closePlayback();
    }
    await opfsStorage.deleteSession(sessionId);
    await refreshSessions();
  };

  const togglePlayPause = () => {
    const el = playbackRef.current;
    if (!el) return;
    if (el.paused) {
      void el.play().catch(() => {});
      setPlaybackPlaying(true);
    } else {
      el.pause();
      setPlaybackPlaying(false);
    }
  };

  const seekPlaybackFraction = (fraction: number) => {
    const el = playbackRef.current;
    if (!el || !Number.isFinite(el.duration) || el.duration <= 0) return;
    el.currentTime = el.duration * fraction;
  };

  const seekPlaybackTime = (sec: number) => {
    const el = playbackRef.current;
    if (!el || !Number.isFinite(el.duration) || el.duration <= 0) return;
    el.currentTime = Math.min(el.duration, Math.max(0, sec));
  };

  const playbackBakedRotation: RotationDeg =
    playbackManifest?.pipeline === "webcodecs-mediabunny"
      ? (playbackManifest.framing?.rotationDeg ?? 0)
      : 0;

  const liveSourceW = actualSettings?.width ?? 0;
  const liveSourceH = actualSettings?.height ?? 0;
  const activeSourceW = playbackUrl ? playbackVideoDims.w : liveSourceW;
  const activeSourceH = playbackUrl ? playbackVideoDims.h : liveSourceH;
  const activeBakedRot: RotationDeg = playbackUrl ? playbackBakedRotation : 0;
  const activeExtraRot: RotationDeg = ((((activeFraming.rotationDeg - activeBakedRot) % 360) +
    360) %
    360) as RotationDeg;

  const activeCrop = useMemo(() => {
    if (activeSourceW <= 0 || activeSourceH <= 0) return null;
    return computeCropBox(
      activeSourceW,
      activeSourceH,
      activeExtraRot,
      activeFraming.aspectRatio,
      activeFraming.cropOffsetX,
      activeFraming.cropOffsetY,
    );
  }, [activeExtraRot, activeFraming, activeSourceH, activeSourceW]);

  const upscaleWarning = useMemo(() => {
    if (!activeCrop) return null;
    return getUpscaleWarning(activeCrop.width, activeCrop.height, activeFraming.aspectRatio);
  }, [activeCrop, activeFraming.aspectRatio]);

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

  const controlsLocked = phase === "recording" && !playbackUrl;

  if (isTooSmall) {
    return (
      <main
        data-small-screen-message="true"
        className="flex min-h-screen items-center justify-center bg-[var(--stage-bg)] p-8 text-center text-[var(--stage-fg)]"
      >
        <div className="max-w-md space-y-2 rounded border border-[var(--stage-line)] bg-[var(--stage-surface)] p-6">
          <h1 className="flex justify-center">
            <BrandWordmark theme="dark" size="md" />
          </h1>
          <p className="text-sm text-[var(--stage-muted)]">
            Open {APP_CONFIG.name} on a laptop or desktop window at least 1280×600 to record.
          </p>
          <p className="text-xs text-[var(--stage-muted)]">
            Current window: {viewport.w}×{viewport.h}
          </p>
        </div>
      </main>
    );
  }

  return (
    <main className="flex h-screen flex-col overflow-hidden bg-[var(--stage-bg)] text-[var(--stage-fg)]">
      {/* Compact top bar */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-4 border-b border-[var(--stage-line)] px-4">
        <div className="flex items-center gap-3">
          <BrandWordmark theme="dark" size="sm" />
          {actualSettings && actualSettings.width > 0 ? (
            <span className="text-xs text-[var(--stage-muted)]">
              Camera: {formatRealResolution(actualSettings.width, actualSettings.height)} @{" "}
              {actualSettings.frameRate} fps
            </span>
          ) : (
            <span className="text-xs text-[var(--stage-muted)]">Camera: not open</span>
          )}
        </div>

        <div className="flex items-center gap-3 text-xs text-[var(--stage-muted)]">
          {budget && (
            <span className="hidden xl:inline">
              Storage: {formatBytes(budget.usageBytes)} / {formatBytes(budget.quotaBytes)}
              {budget.persisted ? " (persisted)" : " (best-effort)"}
            </span>
          )}
          <button
            type="button"
            onClick={() => setSettingsOpen((v) => !v)}
            aria-expanded={settingsOpen}
            className="rounded border border-[var(--stage-line)] bg-[var(--stage-surface)] px-2.5 py-1 text-xs text-[var(--stage-fg)] hover:bg-[var(--stage-bg)]"
          >
            Settings{sessions.length > 0 ? ` & takes (${sessions.length})` : ""}
          </button>
        </div>
      </header>

      {/* Recovery banner */}
      {recoverableItems.length > 0 && (
        <section
          aria-live="polite"
          className="shrink-0 border-b border-[var(--stage-line)] bg-[var(--stage-surface)] px-4 py-2"
        >
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs">
              Found {recoverableItems.length} unfinished recording
              {recoverableItems.length > 1 ? "s" : ""} in local storage.
            </p>
            <div className="flex gap-2">
              {recoverableItems.slice(0, 1).map((item) => (
                <button
                  key={item.manifest.sessionId}
                  type="button"
                  onClick={() => void handleRecover(item.manifest.sessionId)}
                  className="rounded border border-[var(--stage-line)] bg-[var(--stage-fg)] px-2.5 py-1 text-xs font-medium text-[var(--stage-bg)]"
                >
                  Recover &amp; Play
                </button>
              ))}
              {recoverableItems.slice(0, 1).map((item) => (
                <button
                  key={`${item.manifest.sessionId}-del`}
                  type="button"
                  onClick={() => void handleDeleteSession(item.manifest.sessionId)}
                  className="rounded border border-[var(--stage-line)] px-2.5 py-1 text-xs text-[var(--stage-muted)]"
                >
                  Discard
                </button>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Workspace row: stage + optional settings drawer */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <div
          className={`flex min-h-0 min-w-0 flex-1 gap-3 p-3 ${
            notesPosition === "top-center" ? "flex-col items-center" : "flex-row"
          }`}
        >
          {notesPosition === "left" && (
            <ScriptNotepad className="h-full shrink-0" />
          )}

          {notesPosition === "top-center" && (
            <div className="flex w-full max-w-[680px] shrink-0 justify-center">
              <ScriptNotepad className="w-full" />
            </div>
          )}

          {/* Main stage column */}
          <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2">
            {/* Visual clap prompt cue */}
            {activeClapPrompt && !playbackUrl && (
              <div
                role="status"
                aria-live="assertive"
                className="shrink-0 rounded border border-[var(--stage-line)] bg-[var(--stage-fg)] px-4 py-1.5 text-center text-sm font-semibold text-[var(--stage-bg)]"
              >
                {activeClapPrompt.label}
              </div>
            )}

            {/* Shared CropPreview: live camera or post-record playback */}
            <div className="relative min-h-0 flex-1">
              {playbackUrl ? (
                <CropPreview
                  key={`playback-${playbackManifest?.sessionId ?? "active"}`}
                  videoRef={playbackRef}
                  src={playbackUrl}
                  sourceWidth={playbackVideoDims.w || activeSourceW}
                  sourceHeight={playbackVideoDims.h || activeSourceH}
                  framing={playbackFraming}
                  bakedRotationDeg={playbackBakedRotation}
                  showSafeZones={showSafeZones}
                  onLoadedMetadata={(el) => {
                    if (el.videoWidth > 0 && el.videoHeight > 0) {
                      setPlaybackVideoDims({ w: el.videoWidth, h: el.videoHeight });
                    }
                    setPlaybackTime({
                      current: el.currentTime,
                      duration: el.duration,
                    });
                  }}
                  onTimeUpdate={(el) => {
                    setPlaybackTime({
                      current: el.currentTime,
                      duration: el.duration,
                    });
                  }}
                  onEnded={() => setPlaybackPlaying(false)}
                  onFramingChange={updateActiveFraming}
                >
                  <div className="pointer-events-none absolute left-3 top-3 rounded bg-[var(--stage-bg)] px-2.5 py-1 text-xs font-medium">
                    Playback: {playbackLabel}
                  </div>
                </CropPreview>
              ) : (
                <CropPreview
                  key="live"
                  videoRef={previewRef}
                  sourceWidth={liveSourceW}
                  sourceHeight={liveSourceH}
                  framing={framing}
                  bakedRotationDeg={0}
                  locked={controlsLocked}
                  showSafeZones={showSafeZones}
                  muted
                  autoPlay
                  onFramingChange={updateActiveFraming}
                >
                  {phase === "recording" && (
                    <div className="pointer-events-none absolute left-3 top-3 flex items-center gap-2 rounded bg-[var(--stage-bg)] px-2.5 py-1 text-xs font-medium">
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
                </CropPreview>
              )}
            </div>

            {/* Playback scrubber (shown only when reviewing a saved take) */}
            {playbackUrl && (
              <div className="flex shrink-0 flex-wrap items-center gap-2 rounded border border-[var(--stage-line)] bg-[var(--stage-surface)] px-3 py-2 text-xs">
                <button
                  type="button"
                  onClick={togglePlayPause}
                  className="rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] px-2.5 py-1 font-medium text-[var(--stage-fg)]"
                >
                  {playbackPlaying ? "Pause" : "Play"}
                </button>
                <input
                  type="range"
                  aria-label="Seek playback"
                  min={0}
                  max={Number.isFinite(playbackTime.duration) && playbackTime.duration > 0 ? playbackTime.duration : 1}
                  step={0.05}
                  value={Math.min(
                    playbackTime.current,
                    Number.isFinite(playbackTime.duration) && playbackTime.duration > 0
                      ? playbackTime.duration
                      : 1,
                  )}
                  onChange={(e) => seekPlaybackTime(Number(e.target.value))}
                  className="min-w-[140px] flex-1 accent-[var(--stage-fg)]"
                />
                <span className="tabular-nums text-[var(--stage-muted)]">
                  {playbackTime.current.toFixed(1)}s /{" "}
                  {Number.isFinite(playbackTime.duration)
                    ? `${playbackTime.duration.toFixed(1)}s`
                    : "unknown"}
                </span>
                {[0.25, 0.5, 0.75].map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => seekPlaybackFraction(f)}
                    className="rounded border border-[var(--stage-line)] px-2 py-1"
                  >
                    {Math.round(f * 100)}%
                  </button>
                ))}
                {samples.length > 0 && (
                  <button
                    type="button"
                    onClick={handleDownloadTelemetry}
                    className="rounded border border-[var(--stage-line)] px-2 py-1"
                  >
                    Download JSON
                  </button>
                )}
                <button
                  type="button"
                  onClick={closePlayback}
                  className="rounded border border-[var(--stage-line)] bg-[var(--stage-fg)] px-2.5 py-1 font-medium text-[var(--stage-bg)]"
                >
                  Back to camera
                </button>
              </div>
            )}

            {/* Primary bottom bar: Record button + Ratio picker + Framing readout */}
            <div className="shrink-0 space-y-1.5 rounded border border-[var(--stage-line)] bg-[var(--stage-surface)] px-4 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  {/* Single tally-red record/stop button */}
                  {phase === "recording" ? (
                    <button
                      type="button"
                      onClick={() => void handleStop()}
                      className="rounded-full bg-[var(--tally-red)] px-5 py-2 text-sm font-semibold text-white hover:bg-[var(--tally-red-hover)]"
                    >
                      Stop recording
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={phase !== "ready"}
                      onClick={() => void handleStart()}
                      className="rounded-full bg-[var(--tally-red)] px-5 py-2 text-sm font-semibold text-white hover:bg-[var(--tally-red-hover)] disabled:opacity-40"
                    >
                      Start recording
                    </button>
                  )}

                  {/* Ratio picker right beside the record button */}
                  <div
                    role="group"
                    aria-label="Aspect ratio"
                    className="flex rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] p-0.5 text-xs"
                  >
                    {RATIO_OPTIONS.map((opt) => {
                      const active = activeFraming.aspectRatio === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={controlsLocked}
                          aria-pressed={active}
                          onClick={() => updateActiveFraming({ aspectRatio: opt.id })}
                          className={`rounded px-2.5 py-1 transition-colors disabled:opacity-50 ${
                            active
                              ? "bg-[var(--stage-fg)] font-medium text-[var(--stage-bg)]"
                              : "text-[var(--stage-muted)] hover:text-[var(--stage-fg)]"
                          }`}
                        >
                          {opt.shortLabel}
                        </button>
                      );
                    })}
                  </div>

                  {/* Rotate 90° and safe-zone toggle */}
                  <button
                    type="button"
                    disabled={controlsLocked || Boolean(playbackUrl)}
                    title={playbackUrl ? "Rotation is set before recording" : "Rotate camera 90°"}
                    onClick={() =>
                      updateActiveFraming({ rotationDeg: nextRotation(activeFraming.rotationDeg) })
                    }
                    className="rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] px-2.5 py-1 text-xs text-[var(--stage-fg)] disabled:opacity-50"
                  >
                    Rotate 90° ({activeFraming.rotationDeg}°)
                  </button>

                  <button
                    type="button"
                    aria-pressed={showSafeZones}
                    onClick={() => setShowSafeZones((v) => !v)}
                    title={getSafeZoneInsets(activeFraming.aspectRatio).note}
                    className={`rounded border border-[var(--stage-line)] px-2.5 py-1 text-xs ${
                      showSafeZones
                        ? "bg-[var(--stage-fg)] font-medium text-[var(--stage-bg)]"
                        : "bg-[var(--stage-bg)] text-[var(--stage-muted)] hover:text-[var(--stage-fg)]"
                    }`}
                  >
                    Safe zones
                  </button>
                </div>

                {/* Cropped size & live status readout */}
                <div className="text-right text-xs text-[var(--stage-muted)]">
                  {activeCrop && (
                    <span className="tabular-nums text-[var(--stage-fg)]">
                      Crop: {activeCrop.width}×{activeCrop.height}
                    </span>
                  )}
                  {controlsLocked && <span className="ml-2">· Locked while recording</span>}
                  {!controlsLocked && activeCrop && (activeCrop.maxPanX > 0 || activeCrop.maxPanY > 0) && (
                    <span className="ml-2">· Drag frame or arrow keys</span>
                  )}
                </div>
              </div>

              {/* Plain status / upscale warning / live telemetry row */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--stage-muted)]">
                <span aria-live="polite" className="truncate">
                  {phase === "recording" && telemetry
                    ? `Flushed: ${formatBytes(telemetry.flushedBytes)} (${telemetry.flushedFragments} chunks) · Frames: ${telemetry.encodedFrames ?? "—"} · Dropped: ${telemetry.droppedFrames} encoder / ${rVfcDrops} preview · Skew: ${telemetry.skewMs ?? 0} ms${telemetry.usedHeapBytes !== null ? ` · Heap: ${formatBytes(telemetry.usedHeapBytes)}` : ""}`
                    : statusMessage || "Ready"}
                </span>
                {upscaleWarning && (
                  <span data-upscale-warning="true" className="text-[var(--stage-fg)]">
                    {upscaleWarning}
                  </span>
                )}
              </div>
            </div>
          </div>

          {notesPosition === "right" && (
            <ScriptNotepad className="h-full shrink-0" />
          )}
        </div>

        {/* Collapsible Settings & Local Takes side drawer */}
        {settingsOpen && (
          <aside className="flex h-full w-80 shrink-0 flex-col gap-4 overflow-y-auto border-l border-[var(--stage-line)] bg-[var(--stage-surface)] p-4 text-sm">
            <div className="flex items-center justify-between">
              <h2 className="font-medium">Capture settings</h2>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="text-xs text-[var(--stage-muted)] underline"
              >
                Close
              </button>
            </div>

            <div className="space-y-3">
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
                  <option value="free">Free take (manual stop)</option>
                  <option value="dry-run-60s">1-minute dry run (claps at 0:05 / 0:55)</option>
                  <option value="soak-600s">10-minute drift run (claps at 0:10 / 5:00 / 9:50)</option>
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

              {pipeline === "mediarecorder" && (
                <p className="text-xs text-[var(--stage-muted)]">
                  MediaRecorder cannot write MP4 rotation metadata; rotation applies in preview and export.
                </p>
              )}

              {phase === "recording" && (
                <div className="space-y-2 border-t border-[var(--stage-line)] pt-3 text-xs">
                  <p className="text-[var(--stage-muted)]">Recovery checks</p>
                  <div className="flex flex-col gap-1.5">
                    <button
                      type="button"
                      onClick={handleSimulateTrackEnd}
                      className="rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] px-3 py-1.5 text-left text-[var(--stage-fg)]"
                    >
                      Simulate mic track end
                    </button>
                    <button
                      type="button"
                      onClick={handleSimulateCrash}
                      className="rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] px-3 py-1.5 text-left text-[var(--stage-fg)]"
                    >
                      Kill writer worker
                    </button>
                  </div>
                </div>
              )}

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

            <div className="space-y-2 border-t border-[var(--stage-line)] pt-4">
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
                      className="space-y-1.5 rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] p-2.5 text-xs"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-medium">{s.manifest.sessionId}</span>
                        <span className="text-[var(--stage-muted)]">{s.manifest.status}</span>
                      </div>
                      <p className="text-[var(--stage-muted)]">
                        {formatClock(s.manifest.durationMs)} · {formatBytes(s.fileSizeBytes)} ·{" "}
                        {s.manifest.framing ? s.manifest.framing.aspectRatio : "native"}
                        {s.manifest.framing && s.manifest.framing.rotationDeg !== 0
                          ? ` · ${s.manifest.framing.rotationDeg}°`
                          : ""}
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
        )}
      </div>
    </main>
  );
}
