"use client";

import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CropPreview } from "@/components/crop-preview";
import { ScriptNotepad } from "@/components/script-notepad";
import { StudioHeader } from "@/components/studio-header";
import { ViewportGuard } from "@/components/viewport-guard";
import { uploadRecordingChunked } from "@/lib/upload/chunked-upload";
import { startMediaRecorderCapture } from "@/lib/capture/media-recorder-pipeline";
import {
  detectCaptureCapabilities,
  type CaptureSessionHandle,
} from "@/lib/capture/types";
import { startWebCodecsCapture } from "@/lib/capture/webcodecs-pipeline";
import {
  computeCropBox,
  DEFAULT_FRAMING,
  getUpscaleWarning,
  RATIO_OPTIONS,
  type Framing,
  type RotationDeg,
} from "@/lib/framing";
import { opfsStorage } from "@/lib/opfs-storage";
import type { Project, SectionMarker } from "@/lib/schemas/project";
import type { RecordingSessionManifest } from "@/lib/schemas/recording";
import { formatBytes, formatRealResolution } from "@/lib/sync";
import { useNotesStore } from "@/stores/notes-store";

type CaptureSourceMode = "camera" | "screen" | "camera-screen";

function formatClock(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(totalSec / 60)).padStart(2, "0")}:${String(totalSec % 60).padStart(2, "0")}`;
}

function nextRotation(deg: RotationDeg): RotationDeg {
  if (deg === 0) return 90;
  if (deg === 90) return 180;
  if (deg === 180) return 270;
  return 0;
}

export default function ProjectRecordPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const notesPosition = useNotesStore((s) => s.position);

  const previewRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const sessionRef = useRef<CaptureSessionHandle | null>(null);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);

  const [project, setProject] = useState<Project | null>(null);
  const [framing, setFraming] = useState<Framing>(DEFAULT_FRAMING);
  const [showSafeZones, setShowSafeZones] = useState(true);
  const [mirrorPreview, setMirrorPreview] = useState(true);
  const [sourceMode, setSourceMode] = useState<CaptureSourceMode>("camera");
  const [countdownSetting, setCountdownSetting] = useState<0 | 3>(3);
  const [countdownLeft, setCountdownLeft] = useState(0);
  const [teleprompterOn, setTeleprompterOn] = useState(false);
  const [teleprompterSpeed, setTeleprompterSpeed] = useState(32);

  const [phase, setPhase] = useState<"loading" | "ready" | "recording" | "uploading" | "permission-denied" | "error">("loading");
  const [statusMsg, setStatusMsg] = useState("Opening camera and microphone…");
  const [actualSettings, setActualSettings] = useState({ w: 0, h: 0, fps: 0 });
  const [elapsedMs, setElapsedMs] = useState(0);
  const [flushedBytes, setFlushedBytes] = useState(0);
  const [droppedFrames, setDroppedFrames] = useState(0);
  const [markers, setMarkers] = useState<SectionMarker[]>([]);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("firsttake:mirror-preview:v1");
      if (saved === "0") setMirrorPreview(false);
    } catch {
      // Ignore storage errors.
    }
  }, []);

  const stopStreams = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  const openCaptureStream = useCallback(
    async (mode: CaptureSourceMode) => {
      stopStreams();
      setPhase("loading");
      setStatusMsg(mode === "camera" ? "Opening camera and microphone…" : "Choose a screen or window to share…");
      try {
        let stream: MediaStream;
        if (mode === "camera") {
          stream = await navigator.mediaDevices.getUserMedia({
            video: { width: { ideal: 3840 }, height: { ideal: 2160 }, frameRate: { ideal: 60 } },
            audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
          });
        } else if (mode === "screen") {
          const disp = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
          const mic = await navigator.mediaDevices
            .getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } })
            .catch(() => null);
          const tracks = [...disp.getVideoTracks(), ...(mic ? mic.getAudioTracks() : disp.getAudioTracks())];
          stream = new MediaStream(tracks);
        } else {
          // Camera + Screen composite via offscreen canvas picture-in-picture so it records smoothly through our locked WebCodecs pipeline.
          const disp = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
          const cam = await navigator.mediaDevices.getUserMedia({
            video: { width: { ideal: 1280 }, height: { ideal: 720 } },
            audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
          });
          const screenVid = document.createElement("video");
          screenVid.srcObject = disp;
          screenVid.muted = true;
          await screenVid.play();
          const camVid = document.createElement("video");
          camVid.srcObject = cam;
          camVid.muted = true;
          await camVid.play();
          const canvas = document.createElement("canvas");
          canvas.width = 1280;
          canvas.height = 720;
          const ctx = canvas.getContext("2d")!;
          let running = true;
          const draw = () => {
            if (!running) return;
            ctx.drawImage(screenVid, 0, 0, 1280, 720);
            ctx.drawImage(camVid, 1280 - 300, 720 - 190, 276, 166);
            requestAnimationFrame(draw);
          };
          draw();
          const compStream = canvas.captureStream(30);
          disp.getVideoTracks()[0]?.addEventListener("ended", () => {
            running = false;
            compStream.getVideoTracks().forEach((t) => t.stop());
          });
          stream = new MediaStream([...compStream.getVideoTracks(), ...cam.getAudioTracks()]);
        }

        streamRef.current = stream;
        const vt = stream.getVideoTracks()[0];
        if (vt) {
          const vs = vt.getSettings();
          setActualSettings({
            w: vs.width ?? 1280,
            h: vs.height ?? 720,
            fps: vs.frameRate ? Math.round(vs.frameRate) : 30,
          });
        }
        if (previewRef.current) {
          previewRef.current.srcObject = stream;
          await previewRef.current.play().catch(() => {});
        }
        setPhase("ready");
        setStatusMsg("Ready to record.");
      } catch (err) {
        const e = err as { name?: string; message?: string };
        if (e.name === "NotAllowedError" || e.name === "PermissionDeniedError") {
          setPhase("permission-denied");
          setStatusMsg("Camera, screen, or microphone permission was denied. Allow access and click Retry.");
        } else {
          setPhase("error");
          setStatusMsg(e.message || "Could not open capture device.");
        }
      }
    },
    [stopStreams],
  );

  // Load project and hydrate notes store from project.plan so planned key points appear beside the camera.
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const res = await fetch(`/api/projects/${id}`, { cache: "no-store" });
        if (!res.ok) throw new Error("Project not found");
        const data = (await res.json()) as { project: Project };
        if (!active) return;
        setProject(data.project);
        setFraming(data.project.framing);
        // Always reset notesStore to this project's plan so notes never leak across projects.
        useNotesStore.setState({
          keyPoints: data.project.plan.keyPoints,
          scriptText: data.project.plan.scriptText,
          activeTab:
            data.project.plan.keyPoints.length > 0
              ? "key-points"
              : data.project.plan.scriptText.trim()
                ? "script"
                : "key-points",
        });
        await openCaptureStream("camera");
      } catch (err) {
        if (active) {
          setPhase("error");
          setStatusMsg(err instanceof Error ? err.message : "Could not load project.");
        }
      }
    })();
    return () => {
      active = false;
      stopStreams();
      void wakeLockRef.current?.release().catch(() => {});
    };
  }, [id, openCaptureStream, stopStreams]);

  const persistFraming = useCallback(
    async (next: Framing) => {
      setFraming(next);
      await fetch(`/api/projects/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ framing: next }),
      }).catch(() => {});
    },
    [id],
  );

  const uploadFinalizedTake = useCallback(
    async (manifest: RecordingSessionManifest) => {
      setPhase("uploading");
      setStatusMsg("Saving take to project workspace…");
      try {
        const { blob } = await opfsStorage.readSessionFile(manifest.sessionId);
        await uploadRecordingChunked({
          projectId: id,
          blob,
          uploadId: manifest.sessionId,
          mimeType: blob.type || "video/mp4",
          durationMs: manifest.durationMs,
          captureMode: sourceMode,
          framingJson: JSON.stringify(framing),
          markersJson: JSON.stringify(markers),
          onProgress: (_pct, msg) => setStatusMsg(msg),
        });
        setSavedNotice(
          manifest.endReason === "track_ended_unexpectedly"
            ? `Your ${manifest.endedTrackKind ?? "device"} stopped unexpectedly — your take (${formatClock(manifest.durationMs)}) was saved cleanly.`
            : `Saved take (${formatClock(manifest.durationMs)}).`,
        );
        setPhase("ready");
        setStatusMsg("Saved to project. Open Edit to caption and cut your take.");
      } catch (err) {
        setPhase("error");
        setStatusMsg(err instanceof Error ? err.message : "Could not save recording to project.");
      }
    },
    [framing, id, markers, sourceMode],
  );

  const beginCapture = useCallback(async () => {
    const stream = streamRef.current;
    if (!stream) return;
    setSavedNotice(null);
    setElapsedMs(0);
    setFlushedBytes(0);
    setDroppedFrames(0);
    setMarkers([]);
    try {
      const caps = await detectCaptureCapabilities();
      if ("wakeLock" in navigator) {
        wakeLockRef.current = await navigator.wakeLock.request("screen").catch(() => null);
      }
      const sessionId = `take-${new Date().toISOString().replace(/[:.]/g, "-")}`;
      const callbacks = {
        onTelemetry: (t: { elapsedMs: number; flushedBytes: number; droppedFrames: number }) => {
          setElapsedMs(t.elapsedMs);
          setFlushedBytes(t.flushedBytes);
          setDroppedFrames(t.droppedFrames);
        },
        onFinalized: (manifest: RecordingSessionManifest) => {
          sessionRef.current = null;
          void wakeLockRef.current?.release().catch(() => {});
          void uploadFinalizedTake(manifest);
        },
        onError: (msg: string) => {
          setPhase("error");
          setStatusMsg(msg);
        },
      };
      setPhase("recording");
      setStatusMsg("Recording…");
      const handle =
        caps.recommendedPipeline === "webcodecs-mediabunny"
          ? await startWebCodecsCapture({
              sessionId,
              stream,
              capabilities: caps,
              avcProfile: "high",
              framing,
              callbacks,
            })
          : await startMediaRecorderCapture({
              sessionId,
              stream,
              capabilities: caps,
              framing,
              callbacks,
            });
      sessionRef.current = handle;
    } catch (err) {
      setPhase("error");
      setStatusMsg(err instanceof Error ? err.message : "Failed to start recording.");
    }
  }, [framing, uploadFinalizedTake]);

  const handleStartClick = useCallback(() => {
    if (phase !== "ready") return;
    if (countdownSetting === 0) {
      void beginCapture();
      return;
    }
    setCountdownLeft(countdownSetting);
    let left = countdownSetting;
    const timer = window.setInterval(() => {
      left -= 1;
      setCountdownLeft(left);
      if (left <= 0) {
        window.clearInterval(timer);
        void beginCapture();
      }
    }, 1000);
  }, [beginCapture, countdownSetting, phase]);

  const handleStop = useCallback(async () => {
    const active = sessionRef.current;
    if (!active) return;
    sessionRef.current = null;
    await active.stop("user_stopped");
  }, []);

  const addMarker = (label: string) => {
    setMarkers((prev) => [
      ...prev,
      { id: `mk-${Date.now()}`, timeSec: Number((elapsedMs / 1000).toFixed(2)), label },
    ]);
  };

  // Global keyboard shortcuts (never fire while typing in notes or crop slider).
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest("[data-notes-panel='true']")) return;
      if (t?.closest("[data-crop-viewport='true']")) return;
      if (t && ["INPUT", "TEXTAREA", "SELECT", "BUTTON"].includes(t.tagName)) return;
      if (e.code === "Space" || e.key.toLowerCase() === "r") {
        e.preventDefault();
        if (phase === "ready") handleStartClick();
        else if (phase === "recording") void handleStop();
      } else if (e.key.toLowerCase() === "m" && phase === "recording") {
        addMarker("Section marker");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  const crop = useMemo(() => {
    if (actualSettings.w <= 0 || actualSettings.h <= 0) return null;
    return computeCropBox(
      actualSettings.w,
      actualSettings.h,
      framing.rotationDeg,
      framing.aspectRatio,
      framing.cropOffsetX,
      framing.cropOffsetY,
    );
  }, [actualSettings.h, actualSettings.w, framing]);

  const upscaleWarning = crop ? getUpscaleWarning(crop.width, crop.height, framing.aspectRatio) : null;
  const locked = phase === "recording" || phase === "uploading";

  return (
    <ViewportGuard theme="dark">
      <main className="flex h-screen flex-col overflow-hidden bg-[var(--stage-bg)] text-[var(--stage-fg)]">
        <StudioHeader
          projectId={id}
          projectTitle={project?.title ?? "Recording"}
          activeStep="record"
          theme="dark"
          rightSlot={
            savedNotice ? (
              <button
                type="button"
                onClick={() => router.push(`/projects/${id}/edit?autoTranscribe=1`)}
                className="rounded bg-[var(--stage-fg)] px-3 py-1 text-xs font-semibold text-[var(--stage-bg)] whitespace-nowrap"
              >
                Edit &amp; caption →
              </button>
            ) : actualSettings.w > 0 ? (
              <span className="text-xs text-[var(--stage-muted)] whitespace-nowrap">
                {formatRealResolution(actualSettings.w, actualSettings.h)} @ {actualSettings.fps} fps
              </span>
            ) : null
          }
        />

        {savedNotice && (
          <div className="flex shrink-0 items-center justify-between border-b border-[var(--stage-line)] bg-[var(--stage-surface)] px-4 py-2 text-xs">
            <span>{savedNotice}</span>
            <button
              type="button"
              onClick={() => router.push(`/projects/${id}/edit?autoTranscribe=1`)}
              className="rounded bg-[var(--stage-fg)] px-3 py-1 font-medium text-[var(--stage-bg)]"
            >
              Continue to Edit
            </button>
          </div>
        )}

        <div
          className={`flex min-h-0 flex-1 gap-3 p-3 ${
            notesPosition === "top-center" || teleprompterOn ? "flex-col items-center" : "flex-row"
          }`}
        >
          {notesPosition === "left" && !teleprompterOn && <ScriptNotepad className="h-full shrink-0" />}
          {(notesPosition === "top-center" || teleprompterOn) && (
            <div className="flex w-full max-w-[680px] shrink-0 flex-col gap-1">
              <ScriptNotepad className="w-full" />
              {teleprompterOn && (
                <div className="flex items-center justify-between px-1 text-[11px] text-[var(--stage-muted)]">
                  <span>Fixed-speed teleprompter active (keeps eyes near lens; voice-follow off to avoid drops).</span>
                  <label className="flex items-center gap-1.5">
                    Speed
                    <input
                      type="range"
                      min={12}
                      max={80}
                      value={teleprompterSpeed}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setTeleprompterSpeed(val);
                        useNotesStore.setState({ autoScrollEnabled: true, autoScrollPxPerSec: val });
                      }}
                    />
                  </label>
                </div>
              )}
            </div>
          )}

          <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 w-full">
            <div className="relative min-h-0 flex-1">
              <CropPreview
                key="project-record-live"
                videoRef={previewRef}
                sourceWidth={actualSettings.w}
                sourceHeight={actualSettings.h}
                framing={framing}
                bakedRotationDeg={0}
                locked={locked}
                mirror={sourceMode === "camera" && mirrorPreview}
                showSafeZones={showSafeZones}
                muted
                autoPlay
                onFramingChange={(patch) => void persistFraming({ ...framing, ...patch })}
              >
                {phase === "recording" && (
                  <div className="pointer-events-none absolute left-3 top-3 flex items-center gap-2 rounded bg-[var(--stage-bg)] px-2.5 py-1 text-xs font-medium">
                    <span className="inline-block h-2.5 w-2.5 rounded-full bg-[var(--tally-red)]" />
                    <span>REC {formatClock(elapsedMs)}</span>
                  </div>
                )}

                {countdownLeft > 0 && (
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/45">
                    <span className="text-7xl font-semibold tabular-nums">{countdownLeft}</span>
                  </div>
                )}

                {(phase === "loading" || phase === "permission-denied" || phase === "error" || phase === "uploading") && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[var(--stage-bg)] p-6 text-center">
                    <h2 className="text-base font-medium">
                      {phase === "loading" && "Starting camera"}
                      {phase === "uploading" && "Saving recording"}
                      {phase === "permission-denied" && "Permission blocked"}
                      {phase === "error" && "Something went wrong"}
                    </h2>
                    <p className="max-w-md text-xs text-[var(--stage-muted)]">{statusMsg}</p>
                    {(phase === "permission-denied" || phase === "error") && (
                      <button
                        type="button"
                        onClick={() => void openCaptureStream(sourceMode)}
                        className="rounded bg-[var(--stage-fg)] px-4 py-1.5 text-xs font-medium text-[var(--stage-bg)]"
                      >
                        Retry
                      </button>
                    )}
                  </div>
                )}
              </CropPreview>
            </div>

            {/* Bottom control strip */}
            <div className="shrink-0 space-y-1.5 rounded border border-[var(--stage-line)] bg-[var(--stage-surface)] px-4 py-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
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
                      disabled={phase !== "ready" || countdownLeft > 0}
                      onClick={handleStartClick}
                      className="rounded-full bg-[var(--tally-red)] px-5 py-2 text-sm font-semibold text-white hover:bg-[var(--tally-red-hover)] disabled:opacity-40"
                    >
                      Start recording
                    </button>
                  )}

                  <div role="group" aria-label="Aspect ratio" className="flex rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] p-0.5 text-xs">
                    {RATIO_OPTIONS.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={locked}
                        aria-pressed={framing.aspectRatio === opt.id}
                        onClick={() => void persistFraming({ ...framing, aspectRatio: opt.id })}
                        className={`rounded px-2.5 py-1 disabled:opacity-50 ${
                          framing.aspectRatio === opt.id
                            ? "bg-[var(--stage-fg)] font-medium text-[var(--stage-bg)]"
                            : "text-[var(--stage-muted)]"
                        }`}
                      >
                        {opt.shortLabel}
                      </button>
                    ))}
                  </div>

                  <select
                    aria-label="Capture source"
                    disabled={locked}
                    value={sourceMode}
                    onChange={(e) => {
                      const next = e.target.value as CaptureSourceMode;
                      setSourceMode(next);
                      void openCaptureStream(next);
                    }}
                    className="rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] px-2 py-1 text-xs disabled:opacity-50"
                  >
                    <option value="camera">Camera</option>
                    <option value="screen">Screen + mic</option>
                    <option value="camera-screen">Camera + screen</option>
                  </select>

                  <button
                    type="button"
                    disabled={locked}
                    onClick={() => void persistFraming({ ...framing, rotationDeg: nextRotation(framing.rotationDeg) })}
                    className="rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] px-2 py-1 text-xs disabled:opacity-50"
                  >
                    Rotate 90° ({framing.rotationDeg}°)
                  </button>

                  {sourceMode === "camera" && (
                    <button
                      type="button"
                      aria-pressed={mirrorPreview}
                      title="Mirror live preview like a phone selfie camera (saved video stays un-mirrored so text is readable)"
                      onClick={() => {
                        const next = !mirrorPreview;
                        setMirrorPreview(next);
                        try {
                          window.localStorage.setItem("firsttake:mirror-preview:v1", next ? "1" : "0");
                        } catch {
                          // Ignore storage errors.
                        }
                      }}
                      className={`rounded border border-[var(--stage-line)] px-2 py-1 text-xs ${
                        mirrorPreview
                          ? "bg-[var(--stage-fg)]/15 text-[var(--stage-fg)] border-[var(--stage-fg)]/50"
                          : "bg-[var(--stage-bg)] text-[var(--stage-muted)]"
                      }`}
                    >
                      Mirror preview
                    </button>
                  )}

                  <button
                    type="button"
                    aria-pressed={showSafeZones}
                    onClick={() => setShowSafeZones((v) => !v)}
                    className={`rounded border border-[var(--stage-line)] px-2 py-1 text-xs ${
                      showSafeZones ? "bg-[var(--stage-fg)] text-[var(--stage-bg)]" : "bg-[var(--stage-bg)] text-[var(--stage-muted)]"
                    }`}
                  >
                    Safe zones
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      const next = !teleprompterOn;
                      setTeleprompterOn(next);
                      useNotesStore.setState({
                        position: next ? "top-center" : "right",
                        activeTab: "script",
                        autoScrollEnabled: next,
                        autoScrollPxPerSec: teleprompterSpeed,
                      });
                    }}
                    className={`rounded border border-[var(--stage-line)] px-2 py-1 text-xs ${
                      teleprompterOn ? "bg-[var(--stage-fg)] text-[var(--stage-bg)]" : "bg-[var(--stage-bg)] text-[var(--stage-muted)]"
                    }`}
                  >
                    Prompter
                  </button>

                  <button
                    type="button"
                    disabled={locked}
                    onClick={() => setCountdownSetting((v) => (v === 3 ? 0 : 3))}
                    className="rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] px-2 py-1 text-xs text-[var(--stage-muted)] disabled:opacity-50"
                  >
                    {countdownSetting === 3 ? "3s countdown" : "No countdown"}
                  </button>

                  {phase === "recording" && (
                    <>
                      <button
                        type="button"
                        onClick={() => addMarker("Redo last sentence")}
                        className="rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] px-2 py-1 text-xs"
                      >
                        Mark redo
                      </button>
                      <button
                        type="button"
                        onClick={() => addMarker("Section marker")}
                        className="rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] px-2 py-1 text-xs"
                      >
                        Add marker
                      </button>
                    </>
                  )}
                </div>

                <div className="text-xs text-[var(--stage-muted)] tabular-nums">
                  {crop ? `Crop: ${crop.width}×${crop.height}` : ""}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--stage-muted)]">
                <span>
                  {phase === "recording"
                    ? `Saved locally: ${formatBytes(flushedBytes)} · Dropped: ${droppedFrames}${markers.length > 0 ? ` · Markers: ${markers.length}` : ""}`
                    : statusMsg}
                </span>
                {upscaleWarning && <span className="text-[var(--stage-fg)]">{upscaleWarning}</span>}
              </div>
            </div>
          </div>

          {notesPosition === "right" && !teleprompterOn && <ScriptNotepad className="h-full shrink-0" />}
        </div>
      </main>
    </ViewportGuard>
  );
}
