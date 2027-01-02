"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { StudioHeader } from "@/components/studio-header";
import { ViewportGuard } from "@/components/viewport-guard";
import { opfsStorage } from "@/lib/opfs-storage";
import { FORMAT_GUIDANCE, type Project } from "@/lib/schemas/project";
import { formatBytes, formatRealResolution } from "@/lib/sync";

interface CoachCheck {
  id: string;
  label: string;
  status: "good" | "adjust" | "checking";
  detail: string;
  instruction: string | null;
}

export default function SetupPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const testRecorderRef = useRef<MediaRecorder | null>(null);
  const testChunksRef = useRef<Blob[]>([]);

  const [project, setProject] = useState<Project | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [loading, setLoading] = useState(true);
  const [fillLight, setFillLight] = useState(false);
  const [beginnerMode, setBeginnerMode] = useState(true);

  const [cameraDims, setCameraDims] = useState({ w: 0, h: 0, fps: 0 });
  const [luma, setLuma] = useState<number | null>(null);
  const [backlightRatio, setBacklightRatio] = useState<number | null>(null);
  const [headroomState, setHeadroomState] = useState<"good" | "too-high" | "too-low" | "no-face" | "unavailable">("unavailable");
  const [micDb, setMicDb] = useState<number>(-60);
  const [noiseFloorDb, setNoiseFloorDb] = useState<number>(-60);
  const [clipped, setClipped] = useState(false);
  const [storageInfo, setStorageInfo] = useState<{ quota: number; usage: number; persisted: boolean } | null>(null);

  const [testState, setTestState] = useState<"idle" | "recording" | "ready">("idle");
  const [testCountdown, setTestCountdown] = useState(10);
  const [testUrl, setTestUrl] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch(`/api/projects/${id}`, { cache: "no-store" });
        if (!res.ok) throw new Error("Project not found");
        const data = (await res.json()) as { project: Project };
        setProject(data.project);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not load project");
      } finally {
        setLoading(false);
      }
    })();
  }, [id]);

  const startDevices = useCallback(async () => {
    setError(null);
    setPermissionDenied(false);
    try {
      const est = await opfsStorage.estimateBudget();
      setStorageInfo({ quota: est.quotaBytes, usage: est.usageBytes, persisted: est.persisted });

      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 3840 }, height: { ideal: 2160 }, frameRate: { ideal: 30 } },
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      streamRef.current = stream;
      const vt = stream.getVideoTracks()[0];
      if (vt) {
        const s = vt.getSettings();
        setCameraDims({ w: s.width ?? 0, h: s.height ?? 0, fps: Math.round(s.frameRate ?? 0) });
      }
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }

      // Real WebAudio analyser for mic level, clipping, and background noise floor.
      const ctx = new AudioContext();
      audioCtxRef.current = ctx;
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      src.connect(analyser);
      const buf = new Float32Array(analyser.fftSize);
      const recentRms: number[] = [];

      let lastClipAt = 0;
      const audioTimer = window.setInterval(() => {
        analyser.getFloatTimeDomainData(buf);
        let sum = 0;
        let peak = 0;
        for (let i = 0; i < buf.length; i++) {
          const v = Math.abs(buf[i]!);
          sum += v * v;
          if (v > peak) peak = v;
        }
        const rms = Math.sqrt(sum / buf.length);
        const db = rms > 0.00001 ? 20 * Math.log10(rms) : -60;
        setMicDb(Math.max(-60, Math.min(0, db)));
        if (peak > 0.98) {
          lastClipAt = Date.now();
          setClipped(true);
        } else if (lastClipAt > 0 && Date.now() - lastClipAt > 2500) {
          setClipped(false);
        }
        recentRms.push(db);
        if (recentRms.length > 30) recentRms.shift();
        const sorted = [...recentRms].sort((a, b) => a - b);
        setNoiseFloorDb(sorted[Math.floor(sorted.length * 0.15)] ?? -60);
      }, 100);

      // Real frame brightness, backlight, and optional MediaPipe face headroom check.
      let faceLandmarker: {
        detectForVideo: (v: HTMLVideoElement, t: number) => { faceLandmarks?: Array<Array<{ x: number; y: number }>> };
      } | null = null;
      void (async () => {
        try {
          const headRes = await fetch("/api/tools", { cache: "no-store" });
          if (!headRes.ok) return;
          const vision = await import("@mediapipe/tasks-vision");
          const fileset = await vision.FilesetResolver.forVisionTasks("/mediapipe/wasm");
          faceLandmarker = await vision.FaceLandmarker.createFromOptions(fileset, {
            baseOptions: { modelAssetPath: "/api/models/face_landmarker.task" },
            runningMode: "VIDEO",
            numFaces: 1,
          });
        } catch {
          // Offline / WASM unavailable: keep brightness, resolution, mic, and storage checks active.
          setHeadroomState("unavailable");
        }
      })();

      const lightTimer = window.setInterval(() => {
        const v = videoRef.current;
        const c = canvasRef.current;
        if (!v || !c || v.readyState < 2 || v.videoWidth === 0) return;
        const w = 160;
        const h = 90;
        c.width = w;
        c.height = h;
        const g = c.getContext("2d", { willReadFrequently: true });
        if (!g) return;
        g.drawImage(v, 0, 0, w, h);
        const img = g.getImageData(0, 0, w, h).data;
        let centerSum = 0;
        let centerCount = 0;
        let edgeSum = 0;
        let edgeCount = 0;
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const idx = (y * w + x) * 4;
            const lum = 0.2126 * img[idx]! + 0.7152 * img[idx + 1]! + 0.0722 * img[idx + 2]!;
            const isCenter = x >= w * 0.25 && x <= w * 0.75 && y >= h * 0.2 && y <= h * 0.85;
            if (isCenter) {
              centerSum += lum;
              centerCount++;
            } else {
              edgeSum += lum;
              edgeCount++;
            }
          }
        }
        const cLum = centerSum / Math.max(1, centerCount);
        const eLum = edgeSum / Math.max(1, edgeCount);
        setLuma(Math.round(cLum));
        setBacklightRatio(cLum > 5 ? Number((eLum / cLum).toFixed(2)) : 1);

        if (faceLandmarker) {
          try {
            const res = faceLandmarker.detectForVideo(v, performance.now());
            const lm = res.faceLandmarks?.[0];
            if (!lm || lm.length === 0) {
              setHeadroomState("no-face");
            } else {
              const ys = lm.map((p) => p.y);
              const minY = Math.min(...ys);
              if (minY < 0.08) setHeadroomState("too-high");
              else if (minY > 0.35) setHeadroomState("too-low");
              else setHeadroomState("good");
            }
          } catch {
            // Skip frame if video timestamp repeats
          }
        }
      }, 500);

      return () => {
        window.clearInterval(audioTimer);
        window.clearInterval(lightTimer);
      };
    } catch (err) {
      const e = err as { name?: string; message?: string };
      if (e.name === "NotAllowedError" || e.name === "PermissionDeniedError") {
        setPermissionDenied(true);
      } else {
        setError(e.message || "Could not open camera or microphone.");
      }
      return undefined;
    }
  }, []);

  useEffect(() => {
    let cleanup: (() => void) | undefined;
    void startDevices().then((fn) => {
      cleanup = fn;
    });
    return () => {
      cleanup?.();
      streamRef.current?.getTracks().forEach((t) => t.stop());
      void audioCtxRef.current?.close().catch(() => {});
      if (testUrl) URL.revokeObjectURL(testUrl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const runTestTake = () => {
    const stream = streamRef.current;
    if (!stream || testState === "recording") return;
    if (testUrl) URL.revokeObjectURL(testUrl);
    setTestUrl(null);
    testChunksRef.current = [];
    setTestCountdown(10);
    setTestState("recording");

    const mime = MediaRecorder.isTypeSupported("video/webm;codecs=vp8,opus")
      ? "video/webm;codecs=vp8,opus"
      : undefined;
    const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    testRecorderRef.current = rec;
    rec.ondataavailable = (ev) => {
      if (ev.data.size > 0) testChunksRef.current.push(ev.data);
    };
    rec.onstop = () => {
      const blob = new Blob(testChunksRef.current, { type: rec.mimeType || "video/webm" });
      setTestUrl(URL.createObjectURL(blob));
      setTestState("ready");
    };
    rec.start(500);

    let left = 10;
    const tick = window.setInterval(() => {
      left -= 1;
      setTestCountdown(Math.max(0, left));
      if (left <= 0) {
        window.clearInterval(tick);
        if (rec.state !== "inactive") rec.stop();
      }
    }, 1000);
  };

  const checks: CoachCheck[] = [
    {
      id: "camera",
      label: "Camera resolution",
      status: cameraDims.w >= 1280 ? "good" : cameraDims.w > 0 ? "adjust" : "checking",
      detail: cameraDims.w > 0 ? `${formatRealResolution(cameraDims.w, cameraDims.h)} @ ${cameraDims.fps} fps` : "Opening camera…",
      instruction: cameraDims.w > 0 && cameraDims.w < 1280 ? "Your camera is below 720p; try better lighting or another webcam." : null,
    },
    {
      id: "light",
      label: "Front light",
      status: luma === null ? "checking" : luma >= 65 && luma <= 215 ? "good" : "adjust",
      detail: luma === null ? "Measuring…" : luma < 65 ? "Too dark" : luma > 215 ? "Too bright" : "Balanced",
      instruction: luma !== null && luma < 65 ? "Turn to face a window or switch on the screen fill light." : luma !== null && luma > 215 ? "Step back from the light or lower screen brightness." : null,
    },
    {
      id: "backlight",
      label: "Backlight",
      status: backlightRatio === null ? "checking" : backlightRatio <= 1.6 ? "good" : "adjust",
      detail: backlightRatio === null ? "Measuring…" : backlightRatio <= 1.6 ? "Clear face" : "Bright background",
      instruction: backlightRatio !== null && backlightRatio > 1.6 ? "Close the blinds behind you or turn so light hits your face." : null,
    },
    {
      id: "framing",
      label: "Headroom & framing",
      status:
        headroomState === "good"
          ? "good"
          : headroomState === "unavailable"
            ? "checking"
            : "adjust",
      detail:
        headroomState === "good"
          ? "Balanced headroom"
          : headroomState === "too-high"
            ? "Top of head clipped"
            : headroomState === "too-low"
              ? "Too much space above head"
              : headroomState === "no-face"
                ? "Face not detected"
                : "Manual eye-line guide (face model offline)",
      instruction:
        headroomState === "too-high"
          ? "Tilt your laptop screen slightly back so there is a small gap above your head."
          : headroomState === "too-low"
            ? "Sit closer or tilt the camera down slightly."
            : headroomState === "no-face"
              ? "Move into the centre of the frame facing the camera."
              : null,
    },
    {
      id: "mic",
      label: "Microphone level",
      status: clipped ? "adjust" : micDb > -28 ? "good" : "adjust",
      detail: clipped
        ? "Clipping detected"
        : micDb <= -28
          ? `${Math.round(micDb)} dB — too quiet (aim above −28 dB)`
          : `${Math.round(micDb)} dB (noise floor ${Math.round(noiseFloorDb)} dB)`,
      instruction: clipped
        ? "Move a little further from the microphone or lower input volume in System Settings."
        : noiseFloorDb > -35
          ? "Background noise is high — turn off fans or move closer to the mic."
          : micDb <= -28
            ? "Mic is too quiet for clear captions (aim above −28 dB). Move closer or raise your mic input volume."
            : null,
    },
    {
      id: "storage",
      label: "Browser storage",
      status: !storageInfo ? "checking" : storageInfo.quota - storageInfo.usage > 500 * 1024 * 1024 ? "good" : "adjust",
      detail: storageInfo ? `${formatBytes(Math.max(0, storageInfo.quota - storageInfo.usage))} available` : "Checking…",
      instruction:
        storageInfo && storageInfo.quota - storageInfo.usage <= 500 * 1024 * 1024
          ? "Low browser storage. Delete old takes before recording a long video."
          : null,
    },
  ];

  const nextInstruction = checks.find((c) => c.status === "adjust" && c.instruction)?.instruction ?? "Your setup looks ready. Record a quick 10-second test take or continue.";
  const guidance = project ? FORMAT_GUIDANCE[project.format] : null;

  if (loading || !project) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--stage-bg)] text-sm text-[var(--stage-muted)]">
        {error || "Loading setup coach…"}
      </div>
    );
  }

  return (
    <ViewportGuard theme="dark">
      <div
        className={`flex h-screen flex-col overflow-hidden ${
          fillLight ? "bg-[#f8f8f5] text-[var(--text-light)]" : "bg-[var(--stage-bg)] text-[var(--stage-fg)]"
        }`}
      >
        <StudioHeader
          projectId={id}
          projectTitle={project.title}
          activeStep="setup"
          theme={fillLight ? "light" : "dark"}
          rightSlot={
            <button
              type="button"
              onClick={() => router.push(`/projects/${id}/record`)}
              className={`rounded px-3 py-1 text-xs font-medium ${
                fillLight
                  ? "bg-[var(--text-light)] text-[var(--surface-light)]"
                  : "bg-[var(--stage-fg)] text-[var(--stage-bg)]"
              }`}
            >
              Go to Record
            </button>
          }
        />

        <main className="flex min-h-0 flex-1 gap-4 p-4">
          {/* Preview + single calm instruction */}
          <div className="flex min-w-0 flex-1 flex-col gap-3">
            <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded border border-[var(--stage-line)] bg-black">
              {testUrl ? (
                <video src={testUrl} controls playsInline className="h-full w-full object-contain" />
              ) : (
                <video
                  ref={videoRef}
                  muted
                  playsInline
                  autoPlay
                  style={{ transform: "scaleX(-1)" }}
                  className="h-full w-full object-contain"
                />
              )}
              <canvas ref={canvasRef} className="hidden" />
              {!testUrl && !permissionDenied && !error && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 top-[30%] border-t border-dashed border-[var(--stage-fg)]/45"
                >
                  <span className="ml-3 rounded bg-black/60 px-2 py-0.5 text-[10px] text-[var(--stage-fg)]">
                    Eye line
                  </span>
                </div>
              )}
              {(permissionDenied || error) && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[var(--stage-bg)] p-6 text-center text-[var(--stage-fg)]">
                  <h2 className="text-base font-medium">
                    {permissionDenied ? "Camera or mic blocked" : "Could not open devices"}
                  </h2>
                  <p className="max-w-md text-xs text-[var(--stage-muted)]">
                    {permissionDenied
                      ? "Allow camera and microphone access in Chrome site settings, then click Retry."
                      : error}
                  </p>
                  <button
                    type="button"
                    onClick={() => void startDevices()}
                    className="rounded bg-[var(--stage-fg)] px-4 py-2 text-xs font-medium text-[var(--stage-bg)]"
                  >
                    Retry
                  </button>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded border border-[var(--stage-line)] bg-[var(--stage-surface)] px-4 py-3 text-[var(--stage-fg)]">
              <div className="space-y-0.5">
                <p className="text-sm font-medium">{nextInstruction}</p>
                {beginnerMode && guidance && (
                  <p className="text-xs text-[var(--stage-muted)]">{guidance.setupTips[0]}</p>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-pressed={fillLight}
                  onClick={() => setFillLight((v) => !v)}
                  className="rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] px-3 py-1.5 text-xs"
                >
                  {fillLight ? "Fill light on" : "Screen fill light"}
                </button>
                {testUrl ? (
                  <button
                    type="button"
                    onClick={() => {
                      URL.revokeObjectURL(testUrl);
                      setTestUrl(null);
                      setTestState("idle");
                    }}
                    className="rounded border border-[var(--stage-line)] px-3 py-1.5 text-xs"
                  >
                    Back to live check
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={testState === "recording" || permissionDenied}
                    onClick={runTestTake}
                    className="rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] px-3 py-1.5 text-xs disabled:opacity-50"
                  >
                    {testState === "recording" ? `Recording test (${testCountdown}s)…` : "10 s test take"}
                  </button>
                )}
                <Link
                  href={`/projects/${id}/record`}
                  className="rounded bg-[var(--stage-fg)] px-4 py-1.5 text-xs font-semibold text-[var(--stage-bg)]"
                >
                  Go to Record
                </Link>
              </div>
            </div>
          </div>

          {/* Right: measured checks */}
          <aside className="flex w-80 shrink-0 flex-col gap-3 rounded border border-[var(--stage-line)] bg-[var(--stage-surface)] p-4 text-[var(--stage-fg)] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold">Live checks</h2>
              <label className="flex items-center gap-1.5 text-xs text-[var(--stage-muted)]">
                <input
                  type="checkbox"
                  checked={beginnerMode}
                  onChange={(e) => setBeginnerMode(e.target.checked)}
                  className="accent-[var(--stage-fg)]"
                />
                Tips
              </label>
            </div>

            <div className="space-y-1">
              <div className="flex justify-between text-xs text-[var(--stage-muted)]">
                <span>Mic meter</span>
                <span className="tabular-nums">{Math.round(micDb)} dB</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded bg-[var(--stage-bg)]">
                <div
                  className="h-full bg-[var(--stage-fg)] transition-all duration-100"
                  style={{ width: `${Math.max(0, Math.min(100, ((micDb + 60) / 60) * 100))}%` }}
                />
              </div>
            </div>

            <ul className="space-y-2 border-t border-[var(--stage-line)] pt-3">
              {checks.map((c) => (
                <li key={c.id} className="space-y-0.5 border-b border-[var(--stage-line)] pb-2 last:border-b-0">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium">{c.label}</span>
                    <span className={c.status === "good" ? "text-[var(--stage-fg)]" : "text-[var(--stage-muted)]"}>
                      {c.status === "good" ? "Measured OK" : c.status === "checking" ? "Checking" : "Adjust"}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--stage-muted)]">{c.detail}</p>
                </li>
              ))}
            </ul>

            {beginnerMode && guidance && (
              <div className="space-y-1.5 border-t border-[var(--stage-line)] pt-3 text-xs text-[var(--stage-muted)]">
                <p className="font-medium text-[var(--stage-fg)]">{guidance.title} tips</p>
                {guidance.setupTips.map((t, i) => (
                  <p key={i}>• {t}</p>
                ))}
              </div>
            )}
          </aside>
        </main>
      </div>
    </ViewportGuard>
  );
}
