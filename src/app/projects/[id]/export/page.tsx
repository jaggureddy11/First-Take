"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { StudioHeader } from "@/components/studio-header";
import {
  computeCropBox,
  EXPORT_TARGETS,
  getUpscaleWarning,
  RATIO_OPTIONS,
  type AspectRatio,
} from "@/lib/framing";
import type { Project } from "@/lib/schemas/project";
import { formatBytes } from "@/lib/sync";

interface JobStatus {
  id: string;
  status: "running" | "done" | "error" | "cancelled";
  percent: number;
  stage: string;
  error: string | null;
}

export default function ExportPage() {
  const { id } = useParams<{ id: string }>();
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const [project, setProject] = useState<Project | null>(null);
  const [loading, setLoading] = useState(true);
  const [ratios, setRatios] = useState<AspectRatio[]>(["9:16"]);
  const [burnCaptions, setBurnCaptions] = useState(true);
  const [normalizeLoudness, setNormalizeLoudness] = useState(true);
  const [cropOffsetX, setCropOffsetX] = useState(0.5);
  const [cropOffsetY, setCropOffsetY] = useState(0.5);
  const [thumbnailTimeSec, setThumbnailTimeSec] = useState(0.5);
  const [thumbnailTitle, setThumbnailTitle] = useState("");
  const [job, setJob] = useState<JobStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (pollTimerRef.current !== null) window.clearInterval(pollTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const v = previewVideoRef.current;
    if (!v || !Number.isFinite(thumbnailTimeSec)) return;
    if (v.readyState >= 1) {
      v.currentTime = Math.max(0.01, thumbnailTimeSec);
    }
  }, [thumbnailTimeSec]);

  const load = useCallback(async (preserveSelection = false) => {
    if (!preserveSelection) setLoading(true);
    try {
      const res = await fetch(`/api/projects/${id}`, { cache: "no-store" });
      if (!res.ok) throw new Error("Project not found");
      const data = (await res.json()) as { project: Project; edl?: { burnCaptions?: boolean } | null };
      setProject(data.project);
      if (!preserveSelection) {
        setRatios([data.project.framing.aspectRatio]);
        setCropOffsetX(data.project.framing.cropOffsetX);
        setCropOffsetY(data.project.framing.cropOffsetY);
        if (typeof data.edl?.burnCaptions === "boolean") {
          setBurnCaptions(data.edl.burnCaptions);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load project");
    } finally {
      if (!preserveSelection) setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleRatio = (r: AspectRatio) => {
    setRatios((prev) =>
      prev.includes(r) ? (prev.length > 1 ? prev.filter((x) => x !== r) : prev) : [...prev, r],
    );
  };

  const startExport = async () => {
    setError(null);
    const res = await fetch(`/api/projects/${id}/export`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ratios,
        burnCaptions,
        normalizeLoudness,
        cropOffsetX,
        cropOffsetY,
        thumbnailTimeSec,
        thumbnailTitle: thumbnailTitle.trim() || null,
      }),
    });
    const body = (await res.json().catch(() => ({}))) as { jobId?: string; error?: string };
    if (!res.ok || !body.jobId) {
      setError(body.error || "Could not start export.");
      return;
    }
    const jobId = body.jobId;
    setJob({ id: jobId, status: "running", percent: 1, stage: "Starting…", error: null });

    if (pollTimerRef.current !== null) window.clearInterval(pollTimerRef.current);
    const poll = window.setInterval(async () => {
      try {
        const jr = await fetch(`/api/jobs/${jobId}`, { cache: "no-store" });
        const jd = (await jr.json()) as { job: JobStatus };
        setJob(jd.job);
        if (jd.job.status === "done") {
          window.clearInterval(poll);
          pollTimerRef.current = null;
          await load(true);
        } else if (jd.job.status === "error" || jd.job.status === "cancelled") {
          window.clearInterval(poll);
          pollTimerRef.current = null;
        }
      } catch {
        window.clearInterval(poll);
        pollTimerRef.current = null;
      }
    }, 600);
    pollTimerRef.current = poll;
  };

  const cancelExport = async () => {
    if (!job) return;
    await fetch(`/api/jobs/${job.id}`, { method: "DELETE" });
  };

  if (loading || !project) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg-light)] text-sm text-[var(--muted-light)]">
        {error || "Loading export screen…"}
      </div>
    );
  }

  if (!project.sourceMedia) {
    return (
      <div className="flex min-h-screen flex-col bg-[var(--bg-light)] text-[var(--text-light)]">
        <StudioHeader projectId={id} projectTitle={project.title} activeStep="export" theme="light" />
        <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
          <h1 className="text-lg font-medium">Nothing to export yet</h1>
          <Link href={`/projects/${id}/record`} className="rounded bg-[var(--text-light)] px-4 py-2 text-sm text-[var(--surface-light)]">
            Record a video
          </Link>
        </div>
      </div>
    );
  }

  const primaryRatio = ratios[0] ?? project.framing.aspectRatio;
  const target = EXPORT_TARGETS[primaryRatio];
  const crop = computeCropBox(
    project.sourceMedia.width,
    project.sourceMedia.height,
    project.framing.rotationDeg,
    primaryRatio,
    cropOffsetX,
    cropOffsetY,
  );
  const needsHorizontalCrop = crop.effectiveWidth - crop.width > 4;
  const upscaleWarning = getUpscaleWarning(crop.width, crop.height, primaryRatio);
  const durSec = Math.max(0.5, project.sourceMedia.durationMs / 1000);
  const cropAspect = target.width / target.height;

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg-light)] text-[var(--text-light)]">
      <StudioHeader projectId={id} projectTitle={project.title} activeStep="export" theme="light" />

      <main className="mx-auto grid w-full max-w-5xl items-start gap-6 px-6 py-6 lg:grid-cols-[1fr_340px]">
        <section className="space-y-5 rounded border border-[var(--line-light)] bg-[var(--surface-light)] p-6">
          <div>
            <h1 className="text-xl font-semibold">Export MP4</h1>
            <p className="mt-1 text-xs text-[var(--muted-light)]">
              Creates an MP4 ready to post on YouTube, Instagram Reels, or Shorts.
            </p>
          </div>

          <div className="space-y-2">
            <span className="text-xs font-medium text-[var(--muted-light)]">Output shapes (pick one or more)</span>
            <div className="flex flex-wrap gap-2">
              {RATIO_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={ratios.includes(opt.id)}
                  onClick={() => toggleRatio(opt.id)}
                  className={`rounded border px-3 py-2 text-xs font-medium ${
                    ratios.includes(opt.id)
                      ? "border-[var(--text-light)] bg-[var(--text-light)] text-[var(--surface-light)]"
                      : "border-[var(--line-light)] bg-[var(--bg-light)]"
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            {upscaleWarning && (
              <p className="rounded border border-[var(--line-light)] bg-[var(--bg-light)] px-3 py-2 text-xs text-[var(--muted-light)]">
                {upscaleWarning.replace("Cropped area", needsHorizontalCrop ? "Cropped area" : "Source video")}
              </p>
            )}
          </div>

          {/* Live cover/crop preview */}
          <div className="flex flex-col gap-4 border-t border-[var(--line-light)] pt-4 sm:flex-row sm:items-start">
            <div
              style={{
                aspectRatio: `${cropAspect}`,
                width: cropAspect < 1 ? "140px" : "240px",
              }}
              className="relative shrink-0 overflow-hidden rounded border border-[var(--line-light)] bg-black"
            >
              <video
                ref={previewVideoRef}
                src={`/api/projects/${id}/media`}
                muted
                playsInline
                preload="auto"
                onLoadedMetadata={(e) => {
                  e.currentTarget.currentTime = Math.max(0.01, thumbnailTimeSec);
                }}
                style={{
                  objectPosition: `${Math.round(cropOffsetX * 100)}% ${Math.round(cropOffsetY * 100)}%`,
                }}
                className="h-full w-full object-cover"
              />
              {thumbnailTitle.trim() && (
                <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/40 to-transparent px-2.5 pb-2 pt-6">
                  <p className="line-clamp-2 text-xs font-bold leading-tight text-white">
                    {thumbnailTitle}
                  </p>
                </div>
              )}
            </div>

            <div className="flex-1 space-y-3 text-xs">
              {needsHorizontalCrop && (
                <label className="block space-y-1">
                  <span className="text-[var(--muted-light)]">
                    Framing left / right ({Math.round(cropOffsetX * 100)}%)
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={cropOffsetX}
                    onChange={(e) => setCropOffsetX(Number(e.target.value))}
                    className="w-full accent-[var(--text-light)]"
                  />
                </label>
              )}
              <label className="block space-y-1">
                <span className="text-[var(--muted-light)]">
                  Cover image frame ({thumbnailTimeSec.toFixed(1)}s)
                </span>
                <input
                  type="range"
                  min={0}
                  max={durSec}
                  step={0.1}
                  value={thumbnailTimeSec}
                  onChange={(e) => setThumbnailTimeSec(Number(e.target.value))}
                  className="w-full accent-[var(--text-light)]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[var(--muted-light)]">Cover image title (optional)</span>
                <input
                  type="text"
                  value={thumbnailTitle}
                  onChange={(e) => setThumbnailTitle(e.target.value)}
                  placeholder="Short title shown on cover image"
                  className="w-full rounded border border-[var(--line-light)] bg-[var(--bg-light)] px-3 py-1.5 text-sm"
                />
              </label>
            </div>
          </div>

          <div className="flex flex-wrap gap-6 border-t border-[var(--line-light)] pt-4 text-sm">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={burnCaptions}
                onChange={(e) => setBurnCaptions(e.target.checked)}
                className="accent-[var(--text-light)]"
              />
              Include captions in the video
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={normalizeLoudness}
                onChange={(e) => setNormalizeLoudness(e.target.checked)}
                className="accent-[var(--text-light)]"
              />
              Balance volume for YouTube &amp; Reels
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              disabled={job?.status === "running"}
              onClick={() => void startExport()}
              className="rounded bg-[var(--text-light)] px-5 py-2.5 text-sm font-medium text-[var(--surface-light)] disabled:opacity-50"
            >
              {job?.status === "running"
                ? `Exporting (${job.percent}%)…`
                : ratios.length > 1
                  ? `Export ${ratios.length} MP4s`
                  : "Export MP4"}
            </button>
            <span className="text-xs text-[var(--muted-light)] tabular-nums">
              {primaryRatio} · {target.height}p · {Math.round(durSec)}s · {burnCaptions ? "with captions" : "no captions"}
            </span>
            {job?.status === "running" && (
              <button
                type="button"
                onClick={() => void cancelExport()}
                className="rounded border border-[var(--line-light)] px-4 py-2 text-xs font-medium"
              >
                Cancel
              </button>
            )}
            {(job?.status === "error" || job?.status === "cancelled") && (
              <button
                type="button"
                onClick={() => void startExport()}
                className="rounded border border-[var(--line-light)] px-4 py-2 text-xs font-medium"
              >
                Retry
              </button>
            )}
          </div>

          {job && (
            <div className="space-y-1.5 rounded border border-[var(--line-light)] bg-[var(--bg-light)] p-3 text-xs">
              <div className="flex justify-between">
                <span>{job.stage}</span>
                <span className="tabular-nums">{job.percent}%</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded bg-[var(--line-light)]">
                <div
                  className="h-full bg-[var(--text-light)] transition-all"
                  style={{ width: `${job.percent}%` }}
                />
              </div>
              {job.error && <p className="text-[var(--text-light)]">{job.error}</p>}
            </div>
          )}

          {error && <p className="text-xs">{error}</p>}
        </section>

        {/* Finished exports list */}
        <aside className="space-y-3 rounded border border-[var(--line-light)] bg-[var(--surface-light)] p-5">
          <h2 className="text-sm font-semibold">Exports ({project.exports.length})</h2>
          {project.exports.length === 0 ? (
            <p className="text-xs text-[var(--muted-light)]">
              Finished MP4, subtitle file, and cover image will appear here.
            </p>
          ) : (
            <ul className="space-y-3">
              {project.exports.map((ex) => (
                <li key={ex.id} className="space-y-2 rounded border border-[var(--line-light)] bg-[var(--bg-light)] p-3 text-xs">
                  <div className="flex justify-between font-medium">
                    <span>{ex.ratio} ({ex.width}×{ex.height})</span>
                    <span>{formatBytes(ex.bytes)}</span>
                  </div>
                  <p className="text-[var(--muted-light)] tabular-nums">
                    {ex.filename} · {(ex.durationMs / 1000).toFixed(1)}s video · exported in {(ex.elapsedExportMs / 1000).toFixed(1)}s
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <a
                      href={`/api/projects/${id}/exports/${ex.filename}?download=1`}
                      className="rounded bg-[var(--text-light)] px-2.5 py-1 font-medium text-[var(--surface-light)]"
                    >
                      Download MP4
                    </a>
                    {ex.srtFilename && (
                      <a
                        href={`/api/projects/${id}/exports/${ex.srtFilename}?download=1`}
                        className="rounded border border-[var(--line-light)] bg-[var(--surface-light)] px-2 py-1"
                      >
                        Subtitles (SRT)
                      </a>
                    )}
                    {ex.thumbnailFilename && (
                      <a
                        href={`/api/projects/${id}/exports/${ex.thumbnailFilename}?download=1`}
                        className="rounded border border-[var(--line-light)] bg-[var(--surface-light)] px-2 py-1"
                      >
                        Cover image
                      </a>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </aside>
      </main>
    </div>
  );
}
