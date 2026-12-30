"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CompositionOverlay } from "@/components/composition-overlay";
import { StudioHeader } from "@/components/studio-header";
import { ViewportGuard } from "@/components/viewport-guard";
import { CTA_LABELS, TEMPLATE_LABELS } from "@/lib/composition/templates";
import {
  buildCaptionCues,
  buildSegmentsFromEdits,
  createDefaultEdl,
  mapOutputTimeToSource,
  resolveEdlEvents,
} from "@/lib/edl";
import { computeCropBox, EXPORT_TARGETS, RATIO_OPTIONS, type AspectRatio } from "@/lib/framing";
import type { CtaKind } from "@/lib/schemas/brand";
import type {
  CaptionStyleId,
  Edl,
  EdlEvent,
  EdlIntensity,
  GraphicTemplateId,
} from "@/lib/schemas/edl";
import type { Project } from "@/lib/schemas/project";
import {
  LANGUAGE_OPTIONS,
  type CaptionLanguage,
  type Transcript,
  type TranscriptWord,
} from "@/lib/schemas/transcript";

interface JobStatus {
  id: string;
  status: "running" | "done" | "error" | "cancelled";
  percent: number;
  stage: string;
  error: string | null;
}

const CAPTION_STYLES: ReadonlyArray<{ id: CaptionStyleId; label: string }> = [
  { id: "clean", label: "Clean" },
  { id: "bold", label: "Bold" },
  { id: "boxed", label: "Boxed" },
  { id: "minimal", label: "Minimal" },
];

export default function EditPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const lastSavedRef = useRef<{ transcript: Transcript | null; edl: Edl } | null>(null);

  const [project, setProject] = useState<Project | null>(null);
  const [transcript, setTranscript] = useState<Transcript | null>(null);
  const [edl, setEdl] = useState<Edl | null>(null);
  const [history, setHistory] = useState<Array<{ transcript: Transcript | null; edl: Edl }>>([]);
  const [future, setFuture] = useState<Array<{ transcript: Transcript | null; edl: Edl }>>([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [rightTab, setRightTab] = useState<"ai" | "overlays">("ai");

  // Captioning controls
  const [language, setLanguage] = useState<CaptionLanguage>("en");
  const [tier, setTier] = useState<"draft" | "accurate">("draft");
  const [customWordsRaw, setCustomWordsRaw] = useState("");
  const [transcribeJob, setTranscribeJob] = useState<JobStatus | null>(null);
  const [editingWordId, setEditingWordId] = useState<string | null>(null);
  const [editingWordText, setEditingWordText] = useState("");

  // AI Edit Director controls
  const [intensity, setIntensity] = useState<EdlIntensity>("clean");
  const [chatInput, setChatInput] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const [aiMessage, setAiMessage] = useState<string | null>(null);

  // Manual overlay adder
  const [newTemplate, setNewTemplate] = useState<GraphicTemplateId>("keyword");
  const [newOverlayText, setNewOverlayText] = useState("");
  const [newCtaKind, setNewCtaKind] = useState<CtaKind>("subscribe");

  // Playback state (output timeline seconds)
  const [playing, setPlaying] = useState(false);
  const [outputTime, setOutputTime] = useState(0);
  const [stageBox, setStageBox] = useState({ w: 0, h: 0 });
  const spanIdxRef = useRef(0);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/projects/${id}`, { cache: "no-store" });
      if (!res.ok) throw new Error("Project not found");
      const data = (await res.json()) as {
        project: Project;
        transcript: Transcript | null;
        edl: Edl | null;
      };
      setProject(data.project);
      setTranscript(data.transcript);
      const durSec = Math.max(0.5, (data.project.sourceMedia?.durationMs ?? 1000) / 1000);
      const initialEdl =
        data.edl ?? createDefaultEdl(data.project.framing.aspectRatio, durSec);
      setEdl(initialEdl);
      setIntensity(initialEdl.intensity);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load project");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      setStageBox({ w: r.width, h: r.height });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [loading]);

  const saveTimerRef = useRef<number | null>(null);

  const flushSave = useCallback(
    (keepalive = false) => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      const pending = lastSavedRef.current;
      if (!pending) return;
      lastSavedRef.current = null;
      void fetch(`/api/projects/${id}/edl`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(pending.edl),
        keepalive,
      }).catch(() => {});
      if (pending.transcript) {
        void fetch(`/api/projects/${id}/transcript`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(pending.transcript),
          keepalive,
        }).catch(() => {});
      }
    },
    [id],
  );

  const scheduleSave = useCallback(
    (nextTranscript: Transcript | null, nextEdl: Edl) => {
      lastSavedRef.current = { transcript: nextTranscript, edl: nextEdl };
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => flushSave(false), 300);
    },
    [flushSave],
  );

  useEffect(() => {
    return () => {
      flushSave(true);
      if (pollTimerRef.current !== null) window.clearInterval(pollTimerRef.current);
    };
  }, [flushSave]);

  const commitChange = useCallback(
    (nextTranscript: Transcript | null, nextEdl: Edl) => {
      if (edl) {
        setHistory((h) => [...h.slice(-39), { transcript, edl }]);
        setFuture([]);
      }
      setTranscript(nextTranscript);
      setEdl(nextEdl);
      scheduleSave(nextTranscript, nextEdl);
    },
    [edl, scheduleSave, transcript],
  );

  const handleUndo = () => {
    if (history.length === 0 || !edl) return;
    const prev = history[history.length - 1]!;
    setHistory((h) => h.slice(0, -1));
    setFuture((f) => [{ transcript, edl }, ...f.slice(0, 39)]);
    setTranscript(prev.transcript);
    setEdl(prev.edl);
    scheduleSave(prev.transcript, prev.edl);
  };

  const handleRedo = () => {
    if (future.length === 0 || !edl) return;
    const next = future[0]!;
    setFuture((f) => f.slice(1));
    setHistory((h) => [...h, { transcript, edl }]);
    setTranscript(next.transcript);
    setEdl(next.edl);
    scheduleSave(next.transcript, next.edl);
  };

  const resolved = useMemo(() => {
    if (!edl) return { spans: [], totalDurationSec: 0, mappedWords: [], resolvedEvents: [] };
    return resolveEdlEvents(edl, transcript?.words ?? []);
  }, [edl, transcript]);

  const cues = useMemo(() => {
    if (!edl) return [];
    return buildCaptionCues(resolved.mappedWords, edl.ratio);
  }, [edl, resolved.mappedWords]);

  const totalWithTail = resolved.totalDurationSec + (edl?.youtubeEndScreenSec ?? 0);

  // Sync HTML5 video playback cleanly across cuts & reordered segments!
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !playing || resolved.spans.length === 0) return;
    const tick = () => {
      if (!v || v.paused) return;
      const curSpan = resolved.spans[spanIdxRef.current];
      if (!curSpan) {
        v.pause();
        setPlaying(false);
        return;
      }
      const srcT = v.currentTime;
      if (srcT >= curSpan.segment.to - 0.03) {
        const nextIdx = spanIdxRef.current + 1;
        if (nextIdx >= resolved.spans.length) {
          v.pause();
          setPlaying(false);
          setOutputTime(resolved.totalDurationSec);
          return;
        }
        spanIdxRef.current = nextIdx;
        const nextSpan = resolved.spans[nextIdx]!;
        v.currentTime = nextSpan.segment.from;
        setOutputTime(nextSpan.outStartSec);
      } else {
        setOutputTime(curSpan.outStartSec + Math.max(0, srcT - curSpan.segment.from));
      }
    };
    const timer = window.setInterval(tick, 40);
    return () => window.clearInterval(timer);
  }, [playing, resolved.spans, resolved.totalDurationSec]);

  const seekOutput = (outSec: number) => {
    const clamped = Math.max(0, Math.min(totalWithTail, outSec));
    setOutputTime(clamped);
    const mapped = mapOutputTimeToSource(clamped, resolved.spans);
    const v = videoRef.current;
    if (mapped && v) {
      const idx = resolved.spans.findIndex((s) => s.segment.id === mapped.segment.id);
      if (idx >= 0) spanIdxRef.current = idx;
      v.currentTime = mapped.sourceTimeSec;
    }
  };

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v || resolved.spans.length === 0) return;
    if (playing) {
      v.pause();
      setPlaying(false);
    } else {
      if (outputTime >= resolved.totalDurationSec - 0.1) seekOutput(0);
      else seekOutput(outputTime);
      void v.play().catch(() => {});
      setPlaying(true);
    }
  };

  const runTranscribe = async () => {
    setError(null);
    const customWords = customWordsRaw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const res = await fetch(`/api/projects/${id}/transcribe`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ language, tier, customWords }),
    });
    const body = (await res.json().catch(() => ({}))) as { jobId?: string; error?: string };
    if (!res.ok || !body.jobId) {
      setError(body.error || "Could not start captioning.");
      return;
    }
    const jobId = body.jobId;
    setTranscribeJob({ id: jobId, status: "running", percent: 2, stage: "Starting…", error: null });

    if (pollTimerRef.current !== null) window.clearInterval(pollTimerRef.current);
    const poll = window.setInterval(async () => {
      try {
        const jr = await fetch(`/api/jobs/${jobId}`, { cache: "no-store" });
        const jd = (await jr.json()) as { job: JobStatus };
        setTranscribeJob(jd.job);
        if (jd.job.status === "done") {
          window.clearInterval(poll);
          pollTimerRef.current = null;
          setHistory([]);
          setFuture([]);
          await loadAll();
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

  const cancelTranscribe = async () => {
    if (!transcribeJob) return;
    await fetch(`/api/jobs/${transcribeJob.id}`, { method: "DELETE" });
  };

  // Reset playback span cursor whenever active segments change.
  useEffect(() => {
    if (spanIdxRef.current >= resolved.spans.length) {
      spanIdxRef.current = 0;
    }
  }, [resolved.spans.length]);

  // Keyboard shortcuts for Undo / Redo.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t && ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName)) return;
      if (e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const mappedWordTimes = useMemo(() => {
    const map = new Map<string, { outStartSec: number; outEndSec: number }>();
    for (const mw of resolved.mappedWords) {
      map.set(mw.word.id, { outStartSec: mw.outStartSec, outEndSec: mw.outEndSec });
    }
    return map;
  }, [resolved.mappedWords]);

  const preservedPauseCuts = (currentEdl: Edl) =>
    currentEdl.segments
      .filter((s) => !s.enabled && s.kind === "pause")
      .map((s) => ({ from: s.from, to: s.to, reason: s.reason || "Long pause", kind: "pause" as const }));

  const toggleWordDeleted = (wordId: string) => {
    if (!transcript || !edl || !project?.sourceMedia) return;
    const nextWords = transcript.words.map((w) =>
      w.id === wordId ? { ...w, deleted: !w.deleted } : w,
    );
    const nextTranscript = { ...transcript, words: nextWords };
    const nextSegs = buildSegmentsFromEdits(
      Math.max(0.5, project.sourceMedia.durationMs / 1000),
      nextWords,
      preservedPauseCuts(edl),
    );
    commitChange(nextTranscript, { ...edl, segments: nextSegs });
  };

  const saveWordEdit = (word: TranscriptWord) => {
    if (!transcript || !edl) return;
    const trimmed = editingWordText.trim();
    if (!trimmed) {
      setEditingWordId(null);
      return;
    }
    const nextWords = transcript.words.map((w) =>
      w.id === word.id ? { ...w, text: trimmed, edited: true } : w,
    );
    commitChange({ ...transcript, words: nextWords }, edl);
    setEditingWordId(null);
  };

  const removePauses = () => {
    if (!transcript || !edl || !project?.sourceMedia) return;
    if (transcript.pauses.length === 0) return;
    const pauseCuts = transcript.pauses.map((p) => ({
      from: p.startSec,
      to: p.endSec,
      reason: `Pause (${p.durationSec.toFixed(1)}s)`,
      kind: "pause" as const,
    }));
    const nextSegs = buildSegmentsFromEdits(
      Math.max(0.5, project.sourceMedia.durationMs / 1000),
      transcript.words,
      pauseCuts,
    );
    commitChange(transcript, { ...edl, segments: nextSegs });
  };

  const removeFillers = () => {
    if (!transcript || !edl || !project?.sourceMedia) return;
    const nextWords = transcript.words.map((w) =>
      w.kind === "filler" ? { ...w, deleted: true } : w,
    );
    const nextSegs = buildSegmentsFromEdits(
      Math.max(0.5, project.sourceMedia.durationMs / 1000),
      nextWords,
      preservedPauseCuts(edl),
    );
    commitChange({ ...transcript, words: nextWords }, { ...edl, segments: nextSegs });
  };

  const removeRepeatWords = (wordIds: string[]) => {
    if (!transcript || !edl || !project?.sourceMedia) return;
    const set = new Set(wordIds);
    const nextWords = transcript.words.map((w) => (set.has(w.id) ? { ...w, deleted: true } : w));
    const nextSegs = buildSegmentsFromEdits(
      Math.max(0.5, project.sourceMedia.durationMs / 1000),
      nextWords,
      preservedPauseCuts(edl),
    );
    commitChange({ ...transcript, words: nextWords }, { ...edl, segments: nextSegs });
  };

  const runDirector = async (command?: string) => {
    setAiBusy(true);
    setAiMessage(null);
    try {
      const res = await fetch(`/api/projects/${id}/director`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ intensity, ...(command ? { command } : {}) }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        edl?: Edl;
        summary?: string;
        rejectedCount?: number;
        error?: string;
      };
      if (!res.ok || !data.edl) {
        throw new Error(data.error || "AI Edit Director unavailable.");
      }
      commitChange(transcript, data.edl);
      setAiMessage(
        `${data.summary || "Proposal ready."}${data.rejectedCount ? ` (${data.rejectedCount} ungrounded edit${data.rejectedCount > 1 ? "s" : ""} rejected.)` : ""}`,
      );
      if (command) setChatInput("");
    } catch (err) {
      setAiMessage(err instanceof Error ? err.message : "Could not reach local Ollama model.");
    } finally {
      setAiBusy(false);
    }
  };

  const toggleEventEnabled = (eventId: string) => {
    if (!edl) return;
    const nextEvents = edl.events.map((ev) =>
      ev.id === eventId ? { ...ev, enabled: !ev.enabled } : ev,
    );
    commitChange(transcript, { ...edl, events: nextEvents });
  };

  const removeEvent = (eventId: string) => {
    if (!edl) return;
    commitChange(transcript, { ...edl, events: edl.events.filter((e) => e.id !== eventId) });
  };

  const addManualGraphic = () => {
    if (!edl) return;
    const start = Math.max(0, Math.min(Math.max(0, totalWithTail - 1), outputTime));
    const end = Math.min(Math.max(start + 1, totalWithTail), start + 3);
    const label = newOverlayText.trim() || TEMPLATE_LABELS[newTemplate];
    const newEv: EdlEvent = {
      id: `g-${Date.now()}`,
      type: "graphic",
      template: newTemplate,
      anchor: { kind: "program_span", from: start, to: end },
      props: {
        title: label,
        text: label,
        value: newTemplate === "stat" ? label : undefined,
        items:
          newTemplate === "numbered_list"
            ? label.split(",").map((s) => s.trim()).filter(Boolean)
            : undefined,
      },
      reason: `Added ${TEMPLATE_LABELS[newTemplate]}`,
      enabled: true,
      source: "manual",
    };
    commitChange(transcript, { ...edl, events: [...edl.events, newEv] });
    setNewOverlayText("");
  };

  const addManualCta = () => {
    if (!edl || !project) return;
    const start = Math.max(0, Math.min(Math.max(0, totalWithTail - 1), outputTime));
    const end = Math.min(Math.max(start + 1, totalWithTail), start + 3.5);
    const newEv: EdlEvent = {
      id: `cta-${Date.now()}`,
      type: "cta",
      ctaKind: newCtaKind,
      label: newCtaKind === "custom" ? project.brand.customCtaLabel || "Follow" : undefined,
      anchor: { kind: "program_span", from: start, to: end },
      positionX: project.brand.ctaPositionX,
      positionY: project.brand.ctaPositionY,
      reason: `Added ${CTA_LABELS[newCtaKind]} button`,
      enabled: true,
      source: "manual",
    };
    commitChange(transcript, { ...edl, events: [...edl.events, newEv] });
  };

  const setRatio = (ratio: AspectRatio) => {
    if (!edl || !project) return;
    commitChange(transcript, { ...edl, ratio });
    void fetch(`/api/projects/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ framing: { ...project.framing, aspectRatio: ratio } }),
    });
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--stage-bg)] text-sm text-[var(--stage-muted)]">
        Loading editor…
      </div>
    );
  }

  if (!project || !edl) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-[var(--stage-bg)] text-[var(--stage-fg)]">
        <p className="text-sm">{error || "Project not found"}</p>
        <Link href="/" className="text-xs underline">
          Back to projects
        </Link>
      </div>
    );
  }

  if (!project.sourceMedia) {
    return (
      <div className="flex min-h-screen flex-col bg-[var(--stage-bg)] text-[var(--stage-fg)]">
        <StudioHeader projectId={id} projectTitle={project.title} activeStep="edit" theme="dark" />
        <div className="flex flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
          <h1 className="text-lg font-medium">No recording yet</h1>
          <p className="max-w-sm text-sm text-[var(--stage-muted)]">
            Record a take first, then come back here to generate captions, delete words to cut, and add overlays.
          </p>
          <Link
            href={`/projects/${id}/record`}
            className="rounded bg-[var(--stage-fg)] px-4 py-2 text-sm font-medium text-[var(--stage-bg)]"
          >
            Go to Record
          </Link>
        </div>
      </div>
    );
  }

  const targetDims = EXPORT_TARGETS[edl.ratio];
  const targetAspect = targetDims.width / targetDims.height;
  let frameW = 0;
  let frameH = 0;
  if (stageBox.w > 0 && stageBox.h > 0) {
    if (stageBox.w / stageBox.h > targetAspect) {
      frameH = Math.floor(stageBox.h);
      frameW = Math.floor(frameH * targetAspect);
    } else {
      frameW = Math.floor(stageBox.w);
      frameH = Math.floor(frameW / targetAspect);
    }
  }

  const srcW = project.sourceMedia.width;
  const srcH = project.sourceMedia.height;
  const previewRot = project.framing.rotationDeg;
  const crop = computeCropBox(
    srcW,
    srcH,
    previewRot,
    edl.ratio,
    project.framing.cropOffsetX,
    project.framing.cropOffsetY,
  );
  const scale = frameW > 0 && crop.width > 0 ? frameW / crop.width : 1;
  const cx = crop.x + crop.width / 2 - crop.effectiveWidth / 2;
  const cy = crop.y + crop.height / 2 - crop.effectiveHeight / 2;
  const selectedLangMeta = LANGUAGE_OPTIONS.find((l) => l.id === language);

  return (
    <ViewportGuard theme="dark">
      <div className="flex h-screen flex-col overflow-hidden bg-[var(--stage-bg)] text-[var(--stage-fg)]">
        <StudioHeader
          projectId={id}
          projectTitle={project.title}
          activeStep="edit"
          theme="dark"
          rightSlot={
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={history.length === 0}
                onClick={handleUndo}
                className="rounded border border-[var(--stage-line)] px-2 py-1 text-xs disabled:opacity-40"
              >
                Undo
              </button>
              <button
                type="button"
                disabled={future.length === 0}
                onClick={handleRedo}
                className="rounded border border-[var(--stage-line)] px-2 py-1 text-xs disabled:opacity-40"
              >
                Redo
              </button>
              <button
                type="button"
                onClick={() => {
                  flushSave(true);
                  router.push(`/projects/${id}/export`);
                }}
                className="rounded bg-[var(--stage-fg)] px-3 py-1 text-xs font-semibold text-[var(--stage-bg)]"
              >
                Export
              </button>
            </div>
          }
        />

        {/* 3-pane editor workspace */}
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* LEFT: Captions & Edit by text */}
          <aside className="flex w-80 shrink-0 flex-col border-r border-[var(--stage-line)] bg-[var(--stage-surface)]">
            <div className="space-y-2 border-b border-[var(--stage-line)] p-3">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold uppercase tracking-wide text-[var(--stage-muted)]">
                  Transcript &amp; captions
                </h2>
                {transcript && (
                  <a
                    href={`/api/projects/${id}/srt`}
                    className="text-xs text-[var(--stage-muted)] underline hover:text-[var(--stage-fg)]"
                  >
                    SRT
                  </a>
                )}
              </div>

              <div className="grid grid-cols-2 gap-1.5 text-xs">
                <select
                  aria-label="Caption language"
                  value={language}
                  onChange={(e) => setLanguage(e.target.value as CaptionLanguage)}
                  className="rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] px-2 py-1"
                >
                  {LANGUAGE_OPTIONS.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.label}{l.testedOnRealClips ? "" : " (untested)"}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Model quality"
                  value={tier}
                  onChange={(e) => setTier(e.target.value as "draft" | "accurate")}
                  className="rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] px-2 py-1"
                >
                  <option value="draft">Fast draft (base)</option>
                  <option value="accurate">Accurate (turbo)</option>
                </select>
              </div>

              {selectedLangMeta && !selectedLangMeta.testedOnRealClips && (
                <p className="text-[11px] text-[var(--stage-muted)]">{selectedLangMeta.note}</p>
              )}

              <input
                type="text"
                value={customWordsRaw}
                onChange={(e) => setCustomWordsRaw(e.target.value)}
                placeholder="Custom words (comma separated)"
                className="w-full rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] px-2 py-1 text-xs"
              />

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={transcribeJob?.status === "running"}
                  onClick={() => void runTranscribe()}
                  className="flex-1 rounded bg-[var(--stage-fg)] px-3 py-1.5 text-xs font-medium text-[var(--stage-bg)] disabled:opacity-50"
                >
                  {transcribeJob?.status === "running"
                    ? `${transcribeJob.percent}%`
                    : transcript
                      ? "Re-run captions"
                      : "Generate captions"}
                </button>
                {transcribeJob?.status === "running" && (
                  <button
                    type="button"
                    onClick={() => void cancelTranscribe()}
                    className="rounded border border-[var(--stage-line)] px-2 py-1.5 text-xs"
                  >
                    Cancel
                  </button>
                )}
              </div>

              {transcribeJob && transcribeJob.status !== "done" && (
                <p className="text-[11px] text-[var(--stage-muted)]">
                  {transcribeJob.status === "error" ? transcribeJob.error : transcribeJob.stage}
                </p>
              )}
              {error && <p className="text-[11px] text-[var(--stage-fg)]">{error}</p>}
              {transcript && (
                <p className="text-[11px] text-[var(--stage-muted)] tabular-nums">
                  {transcript.modelId} · {(transcript.elapsedMs / 1000).toFixed(1)}s on CPU · {transcript.words.length} words
                </p>
              )}
            </div>

            {transcript && (
              <div className="flex flex-wrap gap-1.5 border-b border-[var(--stage-line)] px-3 py-2 text-[11px]">
                <button
                  type="button"
                  onClick={removePauses}
                  disabled={transcript.pauses.length === 0}
                  className="rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] px-2 py-1 disabled:opacity-40"
                >
                  Remove pauses ({transcript.pauses.length})
                </button>
                <button
                  type="button"
                  onClick={removeFillers}
                  disabled={!transcript.words.some((w) => w.kind === "filler" && !w.deleted)}
                  className="rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] px-2 py-1 disabled:opacity-40"
                >
                  Remove fillers
                </button>
                <select
                  aria-label="Caption style"
                  value={edl.captionStyle}
                  onChange={(e) =>
                    commitChange(transcript, { ...edl, captionStyle: e.target.value as CaptionStyleId })
                  }
                  className="rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] px-2 py-1"
                >
                  {CAPTION_STYLES.map((s) => (
                    <option key={s.id} value={s.id}>
                      Style: {s.label}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-3 text-sm leading-relaxed">
              {!transcript && (
                <p className="text-xs text-[var(--stage-muted)]">
                  Click Generate captions to run local whisper.cpp on this recording. Click any word afterward to edit text or cut it from the video.
                </p>
              )}

              {transcript && transcript.words.length === 0 && (
                <p className="text-xs text-[var(--stage-muted)]">
                  No speech was detected in this recording. Check your mic input and try again.
                </p>
              )}

              {transcript && transcript.repeats.length > 0 && (
                <div className="mb-3 space-y-1 rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] p-2 text-xs">
                  <p className="font-medium">Possible repeated takes</p>
                  {transcript.repeats.map((r) => (
                    <div key={r.id} className="flex items-center justify-between gap-2 text-[var(--stage-muted)]">
                      <span className="truncate">{r.reason}</span>
                      <button
                        type="button"
                        onClick={() => removeRepeatWords(r.wordIds)}
                        className="shrink-0 underline text-[var(--stage-fg)]"
                      >
                        Cut
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {transcript && (
                <>
                  {transcript.words.length > 0 && (
                    <p className="mb-2 text-[11px] text-[var(--stage-muted)]">
                      Click a word to cut or restore. Double-click to edit text. Dashed = filler.
                    </p>
                  )}
                  <div className="flex flex-wrap gap-x-1 gap-y-1.5">
                  {transcript.words.map((w) => {
                    if (editingWordId === w.id) {
                      return (
                        <form
                          key={w.id}
                          onSubmit={(e) => {
                            e.preventDefault();
                            saveWordEdit(w);
                          }}
                          className="inline-flex"
                        >
                          <input
                            type="text"
                            autoFocus
                            value={editingWordText}
                            onChange={(e) => setEditingWordText(e.target.value)}
                            onBlur={() => saveWordEdit(w)}
                            className="w-24 rounded border border-[var(--stage-fg)] bg-[var(--stage-bg)] px-1 text-xs"
                          />
                        </form>
                      );
                    }
                    const mappedTiming = mappedWordTimes.get(w.id);
                    const isActive =
                      Boolean(mappedTiming) &&
                      outputTime >= mappedTiming!.outStartSec &&
                      outputTime <= mappedTiming!.outEndSec &&
                      !w.deleted;
                    return (
                      <button
                        key={w.id}
                        type="button"
                        title={`${w.startSec.toFixed(2)}s — Click to cut/restore, double-click to edit text`}
                        onClick={() => toggleWordDeleted(w.id)}
                        onDoubleClick={() => {
                          setEditingWordId(w.id);
                          setEditingWordText(w.text);
                        }}
                        className={`rounded px-1 py-0.5 text-left transition-colors ${
                          w.deleted
                            ? "line-through text-[var(--stage-muted)]/55 bg-transparent"
                            : isActive
                              ? "bg-[var(--stage-fg)] text-[var(--stage-bg)] font-medium"
                              : w.kind === "filler"
                                ? "border-b border-dashed border-[var(--stage-muted)] text-[var(--stage-fg)]"
                                : "hover:bg-[var(--stage-bg)]"
                        }`}
                      >
                        {w.text}
                      </button>
                    );
                  })}
                </div>
                </>
              )}
            </div>
          </aside>

          {/* CENTER: Range-capable preview + shared HTML/CSS CompositionOverlay */}
          <main className="flex min-w-0 flex-1 flex-col bg-[var(--stage-bg)]">
            <div ref={stageRef} className="flex min-h-0 flex-1 items-center justify-center p-4">
              <div
                style={
                  frameW > 0 && frameH > 0
                    ? { width: `${frameW}px`, height: `${frameH}px` }
                    : { aspectRatio: `${targetAspect}`, maxHeight: "100%", maxWidth: "100%" }
                }
                className="relative overflow-hidden rounded border border-[var(--stage-line)] bg-black"
              >
                <video
                  ref={videoRef}
                  src={`/api/projects/${id}/media`}
                  preload="metadata"
                  playsInline
                  style={{
                    position: "absolute",
                    left: "50%",
                    top: "50%",
                    width: `${srcW * scale}px`,
                    height: `${srcH * scale}px`,
                    maxWidth: "none",
                    maxHeight: "none",
                    transform: `translate(-50%, -50%) translate(${-cx * scale}px, ${-cy * scale}px) rotate(${previewRot}deg)`,
                  }}
                  className="pointer-events-none"
                />
                <CompositionOverlay
                  displayWidth={frameW}
                  displayHeight={frameH}
                  timeSec={outputTime}
                  totalDurationSec={totalWithTail}
                  width={targetDims.width}
                  height={targetDims.height}
                  ratio={edl.ratio}
                  brand={project.brand}
                  captionStyle={edl.captionStyle}
                  burnCaptions={edl.burnCaptions}
                  cues={cues}
                  resolvedEvents={resolved.resolvedEvents}
                  youtubeEndScreenSec={edl.youtubeEndScreenSec}
                  assetBaseUrl={`/api/projects/${id}/assets`}
                />
              </div>
            </div>

            {/* Playback & simple timeline */}
            <div className="shrink-0 space-y-2 border-t border-[var(--stage-line)] bg-[var(--stage-surface)] px-4 py-2.5">
              <div className="flex items-center gap-3 text-xs">
                <button
                  type="button"
                  onClick={togglePlay}
                  className="rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] px-3 py-1 font-medium"
                >
                  {playing ? "Pause" : "Play"}
                </button>
                <input
                  type="range"
                  aria-label="Timeline position"
                  min={0}
                  max={Math.max(0.1, totalWithTail)}
                  step={0.05}
                  value={Math.min(outputTime, totalWithTail)}
                  onChange={(e) => seekOutput(Number(e.target.value))}
                  className="flex-1 accent-[var(--stage-fg)]"
                />
                <span className="tabular-nums text-[var(--stage-muted)]">
                  {outputTime.toFixed(1)}s / {totalWithTail.toFixed(1)}s
                </span>
                <div className="flex rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] p-0.5">
                  {RATIO_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setRatio(opt.id)}
                      className={`rounded px-2 py-0.5 ${
                        edl.ratio === opt.id ? "bg-[var(--stage-fg)] text-[var(--stage-bg)] font-medium" : "text-[var(--stage-muted)]"
                      }`}
                    >
                      {opt.shortLabel}
                    </button>
                  ))}
                </div>
              </div>

              {/* Segment strip showing active vs cut ranges */}
                <div className="relative flex h-6 w-full overflow-hidden rounded border border-[var(--stage-line)] bg-[var(--stage-bg)]">
                {edl.segments.map((seg) => {
                  const sourceTotal = Math.max(0.1, project.sourceMedia!.durationMs / 1000);
                  const pct = ((seg.to - seg.from) / sourceTotal) * 100;
                  return (
                    <button
                      key={seg.id}
                      type="button"
                      title={
                        seg.enabled
                          ? `Active ${seg.from.toFixed(1)}s–${seg.to.toFixed(1)}s`
                          : `Cut (${seg.reason || "removed"}) — click to restore`
                      }
                      onClick={() => {
                        const nextSegs = edl.segments.map((s) =>
                          s.id === seg.id ? { ...s, enabled: !s.enabled } : s,
                        );
                        commitChange(transcript, { ...edl, segments: nextSegs });
                      }}
                      style={{ width: `${Math.max(0.3, pct)}%` }}
                      className={`h-full border-r border-[var(--stage-bg)] text-[9px] truncate ${
                        seg.enabled
                          ? "bg-[var(--stage-fg)]/20 hover:bg-[var(--stage-fg)]/30"
                          : "bg-[var(--stage-line)]/40 opacity-45 hover:opacity-70"
                      }`}
                    />
                  );
                })}
                {resolved.spans.length === 0 && (
                  <div className="absolute inset-0 flex items-center justify-center text-[11px] text-[var(--stage-fg)]">
                    All segments cut — restore a word or segment before exporting
                  </div>
                )}
                </div>
            </div>
          </main>

          {/* RIGHT: AI Edit Director & Manual Overlays */}
          <aside className="flex w-80 shrink-0 flex-col border-l border-[var(--stage-line)] bg-[var(--stage-surface)]">
            <div className="flex border-b border-[var(--stage-line)] text-xs">
              <button
                type="button"
                onClick={() => setRightTab("ai")}
                className={`flex-1 py-2.5 font-medium ${
                  rightTab === "ai" ? "border-b-2 border-[var(--stage-fg)] text-[var(--stage-fg)]" : "text-[var(--stage-muted)]"
                }`}
              >
                AI suggestions
              </button>
              <button
                type="button"
                onClick={() => setRightTab("overlays")}
                className={`flex-1 py-2.5 font-medium ${
                  rightTab === "overlays" ? "border-b-2 border-[var(--stage-fg)] text-[var(--stage-fg)]" : "text-[var(--stage-muted)]"
                }`}
              >
                Graphics &amp; CTA
              </button>
            </div>

            {rightTab === "ai" ? (
              <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-3 text-xs">
                <div className="flex rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] p-0.5">
                  {(["clean", "lively", "punchy"] as const).map((lvl) => (
                    <button
                      key={lvl}
                      type="button"
                      onClick={() => setIntensity(lvl)}
                      className={`flex-1 rounded py-1 capitalize ${
                        intensity === lvl ? "bg-[var(--stage-fg)] text-[var(--stage-bg)] font-medium" : "text-[var(--stage-muted)]"
                      }`}
                    >
                      {lvl}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  disabled={aiBusy || !transcript}
                  onClick={() => void runDirector()}
                  className="rounded bg-[var(--stage-fg)] px-3 py-2 font-medium text-[var(--stage-bg)] disabled:opacity-40"
                >
                  {aiBusy ? "Thinking…" : "Suggest edits"}
                </button>

                {aiMessage && (
                  <p className="rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] p-2 text-[var(--stage-muted)]">
                    {aiMessage}
                  </p>
                )}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (chatInput.trim()) void runDirector(chatInput.trim());
                  }}
                  className="flex gap-1.5"
                >
                  <input
                    type="text"
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    placeholder='e.g. "less zooming"'
                    className="flex-1 rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] px-2 py-1.5"
                  />
                  <button
                    type="submit"
                    disabled={aiBusy || !transcript}
                    className="rounded border border-[var(--stage-line)] px-2.5 py-1.5 disabled:opacity-40"
                  >
                    Send
                  </button>
                </form>

                <div className="space-y-2 border-t border-[var(--stage-line)] pt-3">
                  <p className="font-medium text-[var(--stage-muted)]">
                    Events ({edl.events.length})
                  </p>
                  {edl.events.length === 0 ? (
                    <p className="text-[var(--stage-muted)]">
                      No edits yet. You decide — every AI change can be toggled off here.
                    </p>
                  ) : (
                    edl.events.map((ev) => (
                      <div
                        key={ev.id}
                        className="space-y-1 rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] p-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <label className="flex items-center gap-1.5 font-medium">
                            <input
                              type="checkbox"
                              checked={ev.enabled}
                              onChange={() => toggleEventEnabled(ev.id)}
                              className="accent-[var(--stage-fg)]"
                            />
                            <span>
                              {ev.type === "cta"
                                ? `${CTA_LABELS[ev.ctaKind]} button`
                                : ev.type === "graphic"
                                  ? TEMPLATE_LABELS[ev.template]
                                  : ev.type.replace("_", " ")}
                            </span>
                          </label>
                          <button
                            type="button"
                            onClick={() => removeEvent(ev.id)}
                            className="text-[var(--stage-muted)] hover:text-[var(--stage-fg)]"
                          >
                            Remove
                          </button>
                        </div>
                        <p className="text-[11px] text-[var(--stage-muted)]">{ev.reason}</p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            ) : (
              <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-3 text-xs">
                <div className="space-y-2">
                  <p className="font-medium">Add graphic at {outputTime.toFixed(1)}s</p>
                  <select
                    value={newTemplate}
                    onChange={(e) => setNewTemplate(e.target.value as GraphicTemplateId)}
                    className="w-full rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] px-2 py-1.5"
                  >
                    {(Object.keys(TEMPLATE_LABELS) as GraphicTemplateId[]).map((tpl) => (
                      <option key={tpl} value={tpl}>
                        {TEMPLATE_LABELS[tpl]}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    value={newOverlayText}
                    onChange={(e) => setNewOverlayText(e.target.value)}
                    placeholder={
                      newTemplate === "numbered_list"
                        ? "Item 1, Item 2, Item 3"
                        : "Text to display"
                    }
                    className="w-full rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] px-2 py-1.5"
                  />
                  <button
                    type="button"
                    onClick={addManualGraphic}
                    className="w-full rounded bg-[var(--stage-fg)] py-1.5 font-medium text-[var(--stage-bg)]"
                  >
                    Add graphic
                  </button>
                </div>

                <div className="space-y-2 border-t border-[var(--stage-line)] pt-3">
                  <p className="font-medium">Add call-to-action button</p>
                  <select
                    value={newCtaKind}
                    onChange={(e) => setNewCtaKind(e.target.value as CtaKind)}
                    className="w-full rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] px-2 py-1.5"
                  >
                    {(Object.keys(CTA_LABELS) as CtaKind[]).map((ck) => (
                      <option key={ck} value={ck}>
                        {CTA_LABELS[ck]}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={addManualCta}
                    className="w-full rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] py-1.5 font-medium hover:border-[var(--stage-fg)]"
                  >
                    Add {CTA_LABELS[newCtaKind]} animation
                  </button>
                </div>

                <label className="flex items-center gap-2 border-t border-[var(--stage-line)] pt-3">
                  <input
                    type="checkbox"
                    checked={edl.burnCaptions}
                    onChange={(e) =>
                      commitChange(transcript, { ...edl, burnCaptions: e.target.checked })
                    }
                    className="accent-[var(--stage-fg)]"
                  />
                  Show &amp; burn captions
                </label>
              </div>
            )}
          </aside>
        </div>
      </div>
    </ViewportGuard>
  );
}
