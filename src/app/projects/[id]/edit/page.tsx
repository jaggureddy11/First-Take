"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CompositionOverlay } from "@/components/composition-overlay";
import { CapCutTimeline, type TimelineSelection } from "@/components/capcut-timeline";
import { playPreviewSfx } from "@/lib/audio/preview-sfx";
import { StudioHeader } from "@/components/studio-header";
import { ViewportGuard } from "@/components/viewport-guard";
import {
  CAPTION_STYLE_PRESETS,
  CTA_LABELS,
  getCaptionFontStack,
  TEMPLATE_LABELS,
} from "@/lib/composition/templates";
import {
  buildCaptionCues,
  buildSegmentsFromEdits,
  createDefaultEdl,
  mapOutputTimeToSource,
  resolveEdlEvents,
} from "@/lib/edl";
import { getSafeZoneInsets } from "@/lib/config/safe-zones";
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

export default function EditPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const musicAudioRef = useRef<HTMLAudioElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const lastSavedRef = useRef<{ transcript: Transcript | null; edl: Edl } | null>(null);
  const dragSnapshotRef = useRef<{ transcript: Transcript | null; edl: Edl } | null>(null);
  const latestEdlRef = useRef<Edl | null>(null);
  const prevOutTimeRef = useRef<number>(0);

  const [project, setProject] = useState<Project | null>(null);
  const [transcript, setTranscript] = useState<Transcript | null>(null);
  const [edl, setEdl] = useState<Edl | null>(null);
  const [history, setHistory] = useState<Array<{ transcript: Transcript | null; edl: Edl }>>([]);
  const [timelineSelection, setTimelineSelection] = useState<TimelineSelection>(null);
  const [waveformPeaks, setWaveformPeaks] = useState<number[]>([]);
  const [dictionary, setDictionary] = useState<Record<string, string>>({});
  const [playbackRate, setPlaybackRate] = useState(1);
  const [muted, setMuted] = useState(false);
  const [showSafeZones, setShowSafeZones] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [cloudConsent, setCloudConsent] = useState<boolean>(false);
  const [pendingCloudAction, setPendingCloudAction] = useState<(() => void) | null>(null);
  const [transcriptQuery, setTranscriptQuery] = useState("");
  const [future, setFuture] = useState<Array<{ transcript: Transcript | null; edl: Edl }>>([]);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [rightTab, setRightTab] = useState<"ai" | "overlays">("ai");

  // Captioning controls
  const [language, setLanguage] = useState<CaptionLanguage>("auto");
  const [customWordsRaw, setCustomWordsRaw] = useState("");
  const [applyDictionary, setApplyDictionary] = useState(false);
  const [accuracyConsent, setAccuracyConsent] = useState(false);
  const [transcribeJob, setTranscribeJob] = useState<JobStatus | null>(null);
  const [editingWordId, setEditingWordId] = useState<string | null>(null);
  const [editingWordText, setEditingWordText] = useState("");

  // AI Edit Director controls
  const [intensity, setIntensity] = useState<EdlIntensity>("clean");
  const [chatInput, setChatInput] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const [aiMessage, setAiMessage] = useState<string | null>(null);

  // One-button Auto edit state (remembers language + style; supports cancel, retry, per-change undo & undo all)
  type AutoEditChange =
    | { id: string; label: string; kind: "pauses" }
    | { id: string; label: string; kind: "fillers" }
    | { id: string; label: string; kind: "style"; prevStyle: CaptionStyleId }
    | { id: string; label: string; kind: "event"; eventId: string };
  const [autoEditRunning, setAutoEditRunning] = useState(false);
  const [autoEditStep, setAutoEditStep] = useState(0); // 0=idle, 1=captions, 2=pauses/fillers, 3=style+edits, 4=done
  const [autoEditStatus, setAutoEditStatus] = useState("");
  const [autoEditError, setAutoEditError] = useState<{ step: number; message: string } | null>(null);
  const [autoEditBefore, setAutoEditBefore] = useState<{ transcript: Transcript | null; edl: Edl } | null>(null);
  const [autoEditChanges, setAutoEditChanges] = useState<AutoEditChange[]>([]);
  const [autoEditUndoneIds, setAutoEditUndoneIds] = useState<Set<string>>(new Set());
  const autoTranscribeFiredRef = useRef(false);
  const autoEditAbortRef = useRef<boolean>(false);
  const autoEditJobIdRef = useRef<string | null>(null);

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
      // Land playhead on the first spoken word so caption style changes show immediately on preview.
      if (data.transcript && data.transcript.words.length > 0) {
        const firstWord = data.transcript.words.find((w) => !w.deleted);
        if (firstWord && firstWord.startSec > 0) {
          prevOutTimeRef.current = firstWord.startSec;
          setOutputTime(firstWord.startSec);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load project");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    try {
      if (window.localStorage.getItem("firsttake:cloud-speech-consent:v1") === "accepted") {
        setCloudConsent(true);
      }
      const savedPrefs = window.localStorage.getItem("firsttake:auto-edit-prefs:v1");
      if (savedPrefs) {
        const parsed = JSON.parse(savedPrefs) as { language?: CaptionLanguage; intensity?: EdlIntensity };
        if (parsed.language && LANGUAGE_OPTIONS.some((l) => l.id === parsed.language)) {
          setLanguage(parsed.language);
        }
        if (parsed.intensity === "clean" || parsed.intensity === "lively" || parsed.intensity === "punchy") {
          setIntensity(parsed.intensity);
        }
      }
    } catch {
      // Ignore storage errors.
    }
    void loadAll();
  }, [loadAll]);

  const saveAutoEditPrefs = (nextLang: CaptionLanguage, nextStyle: EdlIntensity) => {
    try {
      window.localStorage.setItem(
        "firsttake:auto-edit-prefs:v1",
        JSON.stringify({ language: nextLang, intensity: nextStyle }),
      );
    } catch {
      // Ignore storage errors.
    }
  };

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
    void fetch(`/api/projects/${id}/waveform`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { peaks?: number[] } | null) => {
        if (d?.peaks && Array.isArray(d.peaks)) setWaveformPeaks(d.peaks);
      })
      .catch(() => {});
    void fetch("/api/dictionary")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { dictionary?: Record<string, string> } | null) => {
        if (d?.dictionary) setDictionary(d.dictionary);
      })
      .catch(() => {});
    void fetch("/api/accuracy", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { consent?: boolean } | null) => {
        if (typeof d?.consent === "boolean") setAccuracyConsent(d.consent);
      })
      .catch(() => {});
  }, [id]);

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

  const beginDrag = useCallback(() => {
    if (edl && !dragSnapshotRef.current) {
      dragSnapshotRef.current = { transcript, edl };
      latestEdlRef.current = edl;
    }
  }, [edl, transcript]);

  const updateLive = useCallback((nextEdl: Edl) => {
    latestEdlRef.current = nextEdl;
    setEdl(nextEdl);
  }, []);

  const endDrag = useCallback(() => {
    const snap = dragSnapshotRef.current;
    const finalEdl = latestEdlRef.current;
    dragSnapshotRef.current = null;
    latestEdlRef.current = null;
    if (snap && finalEdl) {
      setHistory((h) => [...h.slice(-39), snap]);
      setFuture([]);
      scheduleSave(transcript, finalEdl);
    }
  }, [scheduleSave, transcript]);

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
    return buildCaptionCues(resolved.mappedWords, edl.ratio, project?.brand.captionWordsPerLine);
  }, [edl, resolved.mappedWords, project?.brand.captionWordsPerLine]);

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
          musicAudioRef.current?.pause();
          setPlaying(false);
          setOutputTime(resolved.totalDurationSec);
          return;
        }
        spanIdxRef.current = nextIdx;
        const nextSpan = resolved.spans[nextIdx]!;
        v.currentTime = nextSpan.segment.from;
        setOutputTime(nextSpan.outStartSec);
      } else {
        const nextOut = curSpan.outStartSec + Math.max(0, srcT - curSpan.segment.from);
        const prevOut = prevOutTimeRef.current;
        if (nextOut > prevOut && !muted) {
          for (const r of resolved.resolvedEvents) {
            if (
              r.event.enabled &&
              r.event.type === "sound_effect" &&
              prevOut < r.outStartSec &&
              nextOut >= r.outStartSec
            ) {
              playPreviewSfx(r.event.sound, r.event.volume);
            }
          }
        }
        prevOutTimeRef.current = nextOut;
        setOutputTime(nextOut);
        // Live preview music ducking matching FFmpeg sidechaincompress during active speech words.
        const m = musicAudioRef.current;
        if (m && edl && project) {
          const musicEv = edl.events.find((e) => e.type === "music" && e.enabled);
          const baseVol =
            musicEv && musicEv.type === "music" ? musicEv.volume : project.brand.musicVolume;
          const duckEnabled = musicEv && musicEv.type === "music" ? musicEv.duckUnderSpeech !== false : true;
          const speakingNow =
            duckEnabled &&
            resolved.mappedWords.some(
              (mw) =>
                !mw.word.deleted &&
                nextOut >= mw.outStartSec - 0.18 &&
                nextOut <= mw.outEndSec + 0.18,
            );
          const targetVol = Math.max(0, Math.min(1, speakingNow ? baseVol * 0.28 : baseVol));
          m.volume = m.volume + (targetVol - m.volume) * 0.35;
        }
      }
    };
    const timer = window.setInterval(tick, 40);
    return () => window.clearInterval(timer);
  }, [playing, muted, edl, project, resolved.spans, resolved.mappedWords, resolved.resolvedEvents, resolved.totalDurationSec]);

  const requireCloudConsent = (action: () => void) => {
    if (cloudConsent) {
      action();
      return;
    }
    setPendingCloudAction(() => action);
  };

  const acceptCloudConsent = () => {
    setCloudConsent(true);
    try {
      window.localStorage.setItem("firsttake:cloud-speech-consent:v1", "accepted");
    } catch {
      // Ignore storage errors.
    }
    const fn = pendingCloudAction;
    setPendingCloudAction(null);
    fn?.();
  };

  const seekOutput = (outSec: number) => {
    const clamped = Math.max(0, Math.min(totalWithTail, outSec));
    prevOutTimeRef.current = clamped;
    setOutputTime(clamped);
    const mapped = mapOutputTimeToSource(clamped, resolved.spans);
    const v = videoRef.current;
    if (mapped && v) {
      const idx = resolved.spans.findIndex((s) => s.segment.id === mapped.segment.id);
      if (idx >= 0) spanIdxRef.current = idx;
      v.currentTime = mapped.sourceTimeSec;
    }
    const m = musicAudioRef.current;
    if (m && Number.isFinite(m.duration) && m.duration > 0) {
      m.currentTime = clamped % m.duration;
    }
  };

  // Automatically start captions once after recording or importing (?autoTranscribe=1).
  useEffect(() => {
    if (loading || !project?.sourceMedia || autoTranscribeFiredRef.current) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get("autoTranscribe") !== "1") return;
    autoTranscribeFiredRef.current = true;
    params.delete("autoTranscribe");
    const qs = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${qs ? `?${qs}` : ""}`);
    if (!transcript && project.sourceMedia.audioCodec) {
      void runTranscribe();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading, project, transcript]);

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v || resolved.spans.length === 0) return;
    if (playing) {
      v.pause();
      musicAudioRef.current?.pause();
      setPlaying(false);
    } else {
      v.playbackRate = playbackRate;
      if (outputTime >= resolved.totalDurationSec - 0.1) seekOutput(0);
      else seekOutput(outputTime);
      void v.play().catch(() => {});
      const m = musicAudioRef.current;
      if (m) {
        m.playbackRate = playbackRate;
        void m.play().catch(() => {});
      }
      setPlaying(true);
    }
  };

  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = playbackRate;
    if (musicAudioRef.current) musicAudioRef.current.playbackRate = playbackRate;
  }, [playbackRate]);

  useEffect(() => {
    if (videoRef.current) videoRef.current.muted = muted;
    if (musicAudioRef.current) musicAudioRef.current.muted = muted;
  }, [muted]);

  // Keep music preview synchronized with play state and edited music volume.
  useEffect(() => {
    const m = musicAudioRef.current;
    if (!m || !edl || !project) return;
    const musicEvents = edl.events.filter((e) => e.type === "music");
    const enabledMusic = musicEvents.find((e) => e.enabled);
    const shouldPlayMusic = musicEvents.length === 0 || Boolean(enabledMusic);
    const vol =
      enabledMusic && enabledMusic.type === "music"
        ? enabledMusic.volume
        : project.brand.musicVolume;
    m.volume = Math.max(0, Math.min(1, vol));
    m.muted = muted || !shouldPlayMusic;
    if (!playing || !shouldPlayMusic) {
      m.pause();
    }
  }, [edl, project, muted, playing]);

  // Keep playhead clamped within the edited output timeline whenever cuts shorten it.
  useEffect(() => {
    if (outputTime > totalWithTail) {
      const clamped = Math.max(0, totalWithTail);
      prevOutTimeRef.current = clamped;
      setOutputTime(clamped);
      const mapped = mapOutputTimeToSource(clamped, resolved.spans);
      const v = videoRef.current;
      if (mapped && v) {
        const idx = resolved.spans.findIndex((s) => s.segment.id === mapped.segment.id);
        if (idx >= 0) spanIdxRef.current = idx;
        v.currentTime = mapped.sourceTimeSec;
      }
    }
  }, [outputTime, totalWithTail, resolved.spans]);

  const runTranscribe = async (bypassConsent = false) => {
    if (!bypassConsent && !cloudConsent) {
      requireCloudConsent(() => void runTranscribe(true));
      return;
    }
    setError(null);
    const customWords = customWordsRaw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const res = await fetch(`/api/projects/${id}/transcribe`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ language, tier: "accurate", customWords, applyDictionary }),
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

  const cancelAutoEdit = async () => {
    autoEditAbortRef.current = true;
    const jid = autoEditJobIdRef.current;
    if (jid) {
      await fetch(`/api/jobs/${jid}`, { method: "DELETE" }).catch(() => {});
    }
    setAutoEditRunning(false);
    setAutoEditStatus("Cancelled. Earlier finished steps were kept.");
  };

  const runAutoEdit = async (startStep = 1, bypassConsent = false) => {
    if (!project?.sourceMedia || !edl) return;
    const needsCaptions = !transcript || transcript.words.length === 0;
    if (startStep <= 1 && needsCaptions && !bypassConsent && !cloudConsent) {
      requireCloudConsent(() => void runAutoEdit(startStep, true));
      return;
    }

    saveAutoEditPrefs(language, intensity);
    autoEditAbortRef.current = false;
    setAutoEditError(null);
    setAutoEditRunning(true);
    setRightTab("ai");

    if (startStep <= 1 && !autoEditBefore) {
      setAutoEditBefore({ transcript, edl });
      setAutoEditChanges([]);
      setAutoEditUndoneIds(new Set());
    }

    let curTranscript: Transcript | null = transcript;
    let curEdl: Edl = edl;
    let activeStep = startStep;
    const recorded: AutoEditChange[] = startStep <= 1 ? [] : [...autoEditChanges];
    const maxSec = Math.max(0.5, project.sourceMedia.durationMs / 1000);

    try {
      // Step 1: Captions (skip if already generated).
      if (startStep <= 1 && (!curTranscript || curTranscript.words.length === 0)) {
        activeStep = 1;
        setAutoEditStep(1);
        setAutoEditStatus("Step 1 of 3 — Creating captions…");
        const customWords = customWordsRaw
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean);
        const res = await fetch(`/api/projects/${id}/transcribe`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ language, tier: "accurate", customWords, applyDictionary }),
        });
        const body = (await res.json().catch(() => ({}))) as { jobId?: string; error?: string };
        if (!res.ok || !body.jobId) {
          throw new Error(body.error || "Could not create captions. Check your connection and retry.");
        }
        autoEditJobIdRef.current = body.jobId;
        setTranscribeJob({ id: body.jobId, status: "running", percent: 5, stage: "Creating captions…", error: null });

        while (true) {
          if (autoEditAbortRef.current) return;
          await new Promise((r) => setTimeout(r, 700));
          const jr = await fetch(`/api/jobs/${body.jobId}`, { cache: "no-store" });
          const jd = (await jr.json()) as { job: JobStatus };
          setTranscribeJob(jd.job);
          setAutoEditStatus(`Step 1 of 3 — ${jd.job.stage || "Creating captions…"} (${jd.job.percent}%)`);
          if (jd.job.status === "done") break;
          if (jd.job.status === "cancelled") {
            autoEditAbortRef.current = true;
            setAutoEditStatus("Cancelled. Earlier finished steps were kept.");
            return;
          }
          if (jd.job.status === "error") {
            throw new Error(jd.job.error || "Captioning failed.");
          }
        }
        autoEditJobIdRef.current = null;
        const freshRes = await fetch(`/api/projects/${id}`, { cache: "no-store" });
        const fresh = (await freshRes.json()) as { transcript: Transcript | null; edl: Edl | null };
        curTranscript = fresh.transcript;
        if (fresh.edl) curEdl = fresh.edl;
        setTranscript(curTranscript);
        setEdl(curEdl);
      }

      if (autoEditAbortRef.current) return;

      // Step 2: Remove long pauses & filler words cleanly (saved immediately so later errors keep this).
      if (startStep <= 2 && curTranscript && curTranscript.words.length > 0) {
        activeStep = 2;
        setAutoEditStep(2);
        setAutoEditStatus("Step 2 of 3 — Removing long pauses and filler words…");
        const pauseCount = curTranscript.pauses.length;
        const pauseCuts = curTranscript.pauses.map((p) => ({
          from: p.startSec,
          to: p.endSec,
          reason: `Pause (${p.durationSec.toFixed(1)}s)`,
          kind: "pause" as const,
        }));
        const fillerCount = curTranscript.words.filter((w) => w.kind === "filler" && !w.deleted).length;
        const nextWords = curTranscript.words.map((w) =>
          w.kind === "filler" ? { ...w, deleted: true } : w,
        );
        const nextSegs = buildSegmentsFromEdits(maxSec, nextWords, pauseCuts);
        curTranscript = { ...curTranscript, words: nextWords };
        curEdl = { ...curEdl, segments: nextSegs };

        if (pauseCount > 0) {
          recorded.push({
            id: "ae-pauses",
            kind: "pauses",
            label: `Removed ${pauseCount} long pause${pauseCount === 1 ? "" : "s"}`,
          });
        }
        if (fillerCount > 0) {
          recorded.push({
            id: "ae-fillers",
            kind: "fillers",
            label: `Removed ${fillerCount} filler word${fillerCount === 1 ? "" : "s"}`,
          });
        }
        setTranscript(curTranscript);
        setEdl(curEdl);
        lastSavedRef.current = { transcript: curTranscript, edl: curEdl };
        await flushSaveAsync();
      }

      if (autoEditAbortRef.current) return;

      // Step 3: Caption style + word-anchored zooms, keyword callout, and end CTA (rules-first, never invents words).
      if (startStep <= 3) {
        activeStep = 3;
        setAutoEditStep(3);
        setAutoEditStatus("Step 3 of 3 — Picking caption style, zooms, callouts, and CTA…");
        const styleByIntensity: Record<EdlIntensity, CaptionStyleId> = {
          clean: "clean",
          lively: "bold_pop",
          punchy: "yellow_punch",
        };
        const prevStyle = curEdl.captionStyle;
        const nextStyle = styleByIntensity[intensity];
        if (nextStyle !== prevStyle) {
          recorded.push({
            id: "ae-style",
            kind: "style",
            prevStyle,
            label: `Caption style → ${CAPTION_STYLE_PRESETS.find((p) => p.id === nextStyle)?.label ?? nextStyle}`,
          });
          curEdl = { ...curEdl, captionStyle: nextStyle, burnCaptions: true, intensity };
        } else {
          curEdl = { ...curEdl, intensity };
        }
        lastSavedRef.current = { transcript: curTranscript, edl: curEdl };
        await flushSaveAsync();

        if (curTranscript && curTranscript.words.length > 0) {
          const dirRes = await fetch(`/api/projects/${id}/director`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ intensity, mode: "rules" }),
          });
          const dirData = (await dirRes.json().catch(() => ({}))) as { edl?: Edl; error?: string };
          if (!dirRes.ok || !dirData.edl) {
            throw new Error(dirData.error || "Could not apply zooms and callouts.");
          }
          const prevIds = new Set(curEdl.events.map((e) => e.id));
          curEdl = dirData.edl;
          for (const ev of curEdl.events) {
            if (!prevIds.has(ev.id) && ev.enabled) {
              const name =
                ev.type === "cta"
                  ? `${CTA_LABELS[ev.ctaKind]} CTA`
                  : ev.type === "graphic"
                    ? TEMPLATE_LABELS[ev.template]
                    : ev.type.replace("_", " ");
              recorded.push({ id: `ae-ev-${ev.id}`, kind: "event", eventId: ev.id, label: `${name}: ${ev.reason}` });
            }
          }
        }
        setEdl(curEdl);
      }

      setAutoEditChanges(recorded);
      setAutoEditUndoneIds(new Set());
      setAutoEditStep(4);
      setAutoEditStatus(
        recorded.length > 0
          ? `Done! Applied ${recorded.length} change${recorded.length === 1 ? "" : "s"}. Review below or press Play.`
          : "Done! No extra cuts or callouts were needed for this clip.",
      );
      seekOutput(0);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Auto edit stopped unexpectedly.";
      setAutoEditError({ step: activeStep, message: msg });
      setAutoEditChanges(recorded);
      setAutoEditStatus("Earlier finished steps were saved. Fix the issue and retry.");
    } finally {
      autoEditJobIdRef.current = null;
      setAutoEditRunning(false);
    }
  };

  const undoAutoEditChange = (change: AutoEditChange) => {
    if (!edl || !project?.sourceMedia) return;
    const maxSec = Math.max(0.5, project.sourceMedia.durationMs / 1000);
    if (change.kind === "pauses") {
      const nextSegs = buildSegmentsFromEdits(maxSec, transcript?.words ?? [], []);
      commitChange(transcript, { ...edl, segments: nextSegs });
    } else if (change.kind === "fillers" && transcript) {
      const nextWords = transcript.words.map((w) => (w.kind === "filler" ? { ...w, deleted: false } : w));
      const nextSegs = buildSegmentsFromEdits(maxSec, nextWords, preservedPauseCuts(edl));
      commitChange({ ...transcript, words: nextWords }, { ...edl, segments: nextSegs });
    } else if (change.kind === "style") {
      commitChange(transcript, { ...edl, captionStyle: change.prevStyle });
    } else if (change.kind === "event") {
      removeEvent(change.eventId);
    }
    setAutoEditUndoneIds((prev) => new Set([...prev, change.id]));
  };

  const undoAutoEditAll = () => {
    if (!autoEditBefore) return;
    commitChange(autoEditBefore.transcript, autoEditBefore.edl);
    setAutoEditChanges([]);
    setAutoEditUndoneIds(new Set());
    setAutoEditBefore(null);
    setAutoEditStep(0);
    setAutoEditStatus("All Auto edit changes undone.");
  };

  // Reset playback span cursor whenever active segments change.
  useEffect(() => {
    if (spanIdxRef.current >= resolved.spans.length) {
      spanIdxRef.current = 0;
    }
  }, [resolved.spans.length]);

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
    if (accuracyConsent && trimmed !== word.text) {
      void fetch("/api/accuracy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "record",
          language: transcript.language,
          original: word.text,
          corrected: trimmed,
        }),
      }).catch(() => {});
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

  const hasCuts = useMemo(() => {
    if (!edl) return false;
    const deletedWord = transcript?.words.some((w) => w.deleted) ?? false;
    const disabledSeg = edl.segments.some((s) => !s.enabled);
    return deletedWord || disabledSeg;
  }, [edl, transcript]);

  const resetAllCuts = () => {
    if (!edl || !project?.sourceMedia) return;
    const fullDur = Math.max(0.5, project.sourceMedia.durationMs / 1000);
    const restoredTranscript = transcript
      ? { ...transcript, words: transcript.words.map((w) => ({ ...w, deleted: false })) }
      : null;
    const fullSegment = {
      id: `seg-full-${Date.now()}`,
      sourceId: edl.segments[0]?.sourceId ?? ("cam" as const),
      from: 0,
      to: Number(fullDur.toFixed(3)),
      enabled: true,
      kind: "speech" as const,
      reason: "Full recording",
    };
    commitChange(restoredTranscript, { ...edl, segments: [fullSegment] });
  };

  const flushSaveAsync = useCallback(async (): Promise<void> => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const pending = lastSavedRef.current;
    if (!pending) return;
    lastSavedRef.current = null;
    const tasks: Array<Promise<unknown>> = [
      fetch(`/api/projects/${id}/edl`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(pending.edl),
      }).catch(() => {}),
    ];
    if (pending.transcript) {
      tasks.push(
        fetch(`/api/projects/${id}/transcript`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(pending.transcript),
        }).catch(() => {}),
      );
    }
    await Promise.all(tasks);
  }, [id]);

  const runDirector = async (command?: string, mode: "rules" | "auto" = "rules", bypassConsent = false) => {
    if (mode === "auto" && !bypassConsent && !cloudConsent) {
      requireCloudConsent(() => void runDirector(command, mode, true));
      return;
    }
    setAiBusy(true);
    setAiMessage(null);
    try {
      // Flush any debounced caption/style/cut edits first so the server never reads stale EDL/transcript.
      await flushSaveAsync();
      const res = await fetch(`/api/projects/${id}/director`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ intensity, mode, ...(command ? { command } : {}) }),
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
      setAiMessage(err instanceof Error ? err.message : "Could not generate AI suggestions.");
    } finally {
      setAiBusy(false);
    }
  };

  const updateEvent = (eventId: string, updater: (ev: EdlEvent) => EdlEvent) => {
    if (!edl) return;
    commitChange(transcript, {
      ...edl,
      events: edl.events.map((ev) => (ev.id === eventId ? updater(ev) : ev)),
    });
  };

  const shiftAllTimings = (deltaSec: number) => {
    if (!transcript || !edl || !project?.sourceMedia) return;
    const maxSec = Math.max(0.5, project.sourceMedia.durationMs / 1000);
    const nextWords = transcript.words.map((w) => ({
      ...w,
      startSec: Number(Math.max(0, Math.min(maxSec, w.startSec + deltaSec)).toFixed(2)),
      endSec: Number(Math.max(0.04, Math.min(maxSec, w.endSec + deltaSec)).toFixed(2)),
    }));
    const nextSegs = buildSegmentsFromEdits(maxSec, nextWords, preservedPauseCuts(edl));
    commitChange({ ...transcript, words: nextWords }, { ...edl, segments: nextSegs });
  };

  const mergeWithNext = (wordId: string) => {
    if (!transcript || !edl || !project?.sourceMedia) return;
    const idx = transcript.words.findIndex((w) => w.id === wordId);
    if (idx < 0 || idx >= transcript.words.length - 1) return;
    const cur = transcript.words[idx]!;
    const nxt = transcript.words[idx + 1]!;
    const merged: TranscriptWord = {
      ...cur,
      text: `${cur.text} ${nxt.text}`.trim(),
      endSec: Math.max(cur.endSec, nxt.endSec),
      edited: true,
    };
    const nextWords = [
      ...transcript.words.slice(0, idx),
      merged,
      ...transcript.words.slice(idx + 2),
    ];
    const nextSegs = buildSegmentsFromEdits(
      Math.max(0.5, project.sourceMedia.durationMs / 1000),
      nextWords,
      preservedPauseCuts(edl),
    );
    commitChange({ ...transcript, words: nextWords }, { ...edl, segments: nextSegs });
    setEditingWordId(null);
  };

  const splitWord = (wordId: string) => {
    if (!transcript || !edl || !project?.sourceMedia) return;
    const idx = transcript.words.findIndex((w) => w.id === wordId);
    if (idx < 0) return;
    const cur = transcript.words[idx]!;
    const parts = cur.text.trim().split(/\s+/);
    const leftText = parts.length > 1 ? parts[0]! : cur.text.slice(0, Math.max(1, Math.floor(cur.text.length / 2)));
    const rightText = parts.length > 1 ? parts.slice(1).join(" ") : cur.text.slice(Math.max(1, Math.floor(cur.text.length / 2)));
    if (!rightText) return;
    const mid = Number(((cur.startSec + cur.endSec) / 2).toFixed(2));
    const w1: TranscriptWord = { ...cur, text: leftText, endSec: Math.max(cur.startSec + 0.04, mid), edited: true };
    const w2: TranscriptWord = { ...cur, id: `${cur.id}-b-${Date.now()}`, text: rightText, startSec: mid, endSec: Math.max(mid + 0.04, cur.endSec), edited: true };
    const nextWords = [...transcript.words.slice(0, idx), w1, w2, ...transcript.words.slice(idx + 1)];
    const nextSegs = buildSegmentsFromEdits(
      Math.max(0.5, project.sourceMedia.durationMs / 1000),
      nextWords,
      preservedPauseCuts(edl),
    );
    commitChange({ ...transcript, words: nextWords }, { ...edl, segments: nextSegs });
    setEditingWordId(null);
  };

  const saveWordToDictionary = async (fromText: string, toText: string) => {
    const from = fromText.trim();
    const to = toText.trim();
    if (!from) return;
    if (to && from.toLowerCase() === to.toLowerCase()) return;
    try {
      const res = await fetch("/api/dictionary", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ from, to }),
      });
      if (res.ok) {
        const data = (await res.json()) as { dictionary?: Record<string, string> };
        if (data.dictionary) setDictionary(data.dictionary);
      }
    } catch {
      // Ignore network error
    }
  };

  const replaceAllMatching = (fromText: string, toText: string) => {
    if (!transcript || !edl || !project?.sourceMedia) return;
    const needle = fromText.trim().toLowerCase();
    const repl = toText.trim();
    if (!needle || !repl) return;
    const nextWords = transcript.words.map((w) =>
      w.text.toLowerCase() === needle ? { ...w, text: repl, edited: true } : w,
    );
    const nextSegs = buildSegmentsFromEdits(
      Math.max(0.5, project.sourceMedia.durationMs / 1000),
      nextWords,
      preservedPauseCuts(edl),
    );
    commitChange({ ...transcript, words: nextWords }, { ...edl, segments: nextSegs });
    void saveWordToDictionary(fromText, toText);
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

  const updateBrandField = <K extends keyof Project["brand"]>(key: K, value: Project["brand"][K]) => {
    if (!project) return;
    const nextBrand = { ...project.brand, [key]: value };
    setProject({ ...project, brand: nextBrand });
    void fetch(`/api/projects/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ brand: nextBrand }),
    });
  };

  const applyCaptionStyle = (nextStyle: CaptionStyleId) => {
    if (!edl) return;
    const preset = CAPTION_STYLE_PRESETS.find((p) => p.id === nextStyle);
    commitChange(transcript, { ...edl, captionStyle: nextStyle });
    if (preset && project) {
      const nextBrand = { ...project.brand, captionFont: preset.recommendedFont };
      setProject({ ...project, brand: nextBrand });
      void fetch(`/api/projects/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ brand: nextBrand }),
      });
    }
  };

  const handleCtaPointerDrag = (eventId: string, e: React.PointerEvent<HTMLDivElement>) => {
    const container = e.currentTarget.parentElement;
    if (!container || !edl) return;
    const rect = container.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    beginDrag();
    const baseEdl = edl;

    const onMove = (me: PointerEvent) => {
      const x = Math.max(0.12, Math.min(0.88, (me.clientX - rect.left) / rect.width));
      const y = Math.max(0.12, Math.min(0.88, (me.clientY - rect.top) / rect.height));
      const current = latestEdlRef.current ?? baseEdl;
      updateLive({
        ...current,
        events: current.events.map((cur) =>
          cur.id === eventId && cur.type === "cta"
            ? { ...cur, positionX: Number(x.toFixed(3)), positionY: Number(y.toFixed(3)) }
            : cur,
        ),
      });
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      endDrag();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const splitAtPlayhead = () => {
    if (!edl) return;
    const mapped = mapOutputTimeToSource(outputTime, resolved.spans);
    if (!mapped) return;
    const { segment, sourceTimeSec } = mapped;
    if (sourceTimeSec <= segment.from + 0.2 || sourceTimeSec >= segment.to - 0.2) return;
    const cutAt = Number(sourceTimeSec.toFixed(2));
    const idx = edl.segments.findIndex((s) => s.id === segment.id);
    if (idx < 0) return;
    const left = { ...segment, to: cutAt };
    const right = { ...segment, id: `${segment.id}-s-${Date.now()}`, from: cutAt };
    const nextSegs = [...edl.segments.slice(0, idx), left, right, ...edl.segments.slice(idx + 1)];
    commitChange(transcript, { ...edl, segments: nextSegs });
    setTimelineSelection({ kind: "segment", id: right.id });
  };

  const toggleSegmentEnabled = (segId: string) => {
    if (!edl) return;
    const nextSegs = edl.segments.map((s) => (s.id === segId ? { ...s, enabled: !s.enabled } : s));
    commitChange(transcript, { ...edl, segments: nextSegs });
  };

  const trimSegment = (segId: string, nextFrom: number, nextTo: number, live = false) => {
    if (!edl) return;
    const nextSegs = edl.segments.map((s) =>
      s.id === segId ? { ...s, from: nextFrom, to: nextTo } : s,
    );
    const nextEdl = { ...edl, segments: nextSegs };
    if (live) updateLive(nextEdl);
    else commitChange(transcript, nextEdl);
  };

  const moveSegment = (segId: string, dir: -1 | 1) => {
    if (!edl) return;
    const idx = edl.segments.findIndex((s) => s.id === segId);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= edl.segments.length) return;
    const next = [...edl.segments];
    const [item] = next.splice(idx, 1);
    next.splice(target, 0, item!);
    commitChange(transcript, { ...edl, segments: next });
  };

  const updateEventSpan = (eventId: string, nextFrom: number, nextTo: number, live = false) => {
    if (!edl) return;
    const nextEdl = {
      ...edl,
      events: edl.events.map((cur) =>
        cur.id === eventId &&
        cur.type !== "zoom" &&
        cur.type !== "reframe" &&
        cur.anchor.kind === "program_span"
          ? { ...cur, anchor: { kind: "program_span" as const, from: nextFrom, to: nextTo } }
          : cur,
      ),
    };
    if (live) updateLive(nextEdl);
    else commitChange(transcript, nextEdl);
  };

  const duplicateEvent = (eventId: string) => {
    if (!edl) return;
    const orig = edl.events.find((ev) => ev.id === eventId);
    if (!orig) return;
    const cloned: EdlEvent =
      orig.type !== "zoom" && orig.type !== "reframe" && orig.anchor.kind === "program_span"
        ? {
            ...orig,
            id: `${orig.id}-copy-${Date.now()}`,
            anchor: {
              kind: "program_span",
              from: Number(Math.min(Math.max(0, totalWithTail - 0.5), orig.anchor.to + 0.2).toFixed(2)),
              to: Number(Math.min(totalWithTail, orig.anchor.to + 0.2 + Math.max(0.5, orig.anchor.to - orig.anchor.from)).toFixed(2)),
            },
            source: "manual",
          }
        : {
            ...orig,
            id: `${orig.id}-copy-${Date.now()}`,
            source: "manual",
          };
    commitChange(transcript, { ...edl, events: [...edl.events, cloned] });
    setTimelineSelection({ kind: "event", id: cloned.id });
  };

  // CapCut-style keyboard shortcuts (ignored while typing in inputs/textareas/selects)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === "Escape") {
        if (showShortcuts) {
          e.preventDefault();
          setShowShortcuts(false);
        } else if (timelineSelection) {
          setTimelineSelection(null);
        }
      } else if ((e.key === "m" || e.key === "M") && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        setMuted((v) => !v);
      } else if (e.code === "Space" || e.key === "k" || e.key === "K") {
        e.preventDefault();
        togglePlay();
      } else if (e.key === "j" || e.key === "J") {
        e.preventDefault();
        seekOutput(outputTime - 1);
      } else if (e.key === "l" || e.key === "L") {
        e.preventDefault();
        seekOutput(outputTime + 1);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        seekOutput(outputTime - (e.shiftKey ? 1 : 0.1));
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        seekOutput(outputTime + (e.shiftKey ? 1 : 0.1));
      } else if (e.key === "Home") {
        e.preventDefault();
        seekOutput(0);
      } else if (e.key === "End") {
        e.preventDefault();
        seekOutput(totalWithTail);
      } else if ((e.key === "s" || e.key === "S") && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        splitAtPlayhead();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        splitAtPlayhead();
      } else if (e.key === "Delete" || e.key === "Backspace") {
        if (timelineSelection?.kind === "segment") {
          e.preventDefault();
          toggleSegmentEnabled(timelineSelection.id);
        } else if (timelineSelection?.kind === "event") {
          e.preventDefault();
          removeEvent(timelineSelection.id);
          setTimelineSelection(null);
        }
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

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

  // Match export exactly: apply active zoom & reframe events at the current playhead time.
  const activeZoomEvent = resolved.resolvedEvents.find(
    (r) =>
      r.event.enabled &&
      r.event.type === "zoom" &&
      outputTime >= r.outStartSec &&
      outputTime < r.outEndSec,
  );
  const activeReframeEvent = resolved.resolvedEvents.find(
    (r) =>
      r.event.enabled &&
      r.event.type === "reframe" &&
      outputTime >= r.outStartSec &&
      outputTime < r.outEndSec,
  );
  const activeZoomScale = activeZoomEvent?.event.type === "zoom" ? activeZoomEvent.event.scale : 1;
  const activeCropX =
    activeReframeEvent?.event.type === "reframe"
      ? activeReframeEvent.event.cropOffsetX
      : project.framing.cropOffsetX;
  const activeCropY =
    activeReframeEvent?.event.type === "reframe"
      ? activeReframeEvent.event.cropOffsetY
      : project.framing.cropOffsetY;

  const crop = computeCropBox(srcW, srcH, previewRot, edl.ratio, activeCropX, activeCropY);
  const safeZone = getSafeZoneInsets(edl.ratio);
  const scale = frameW > 0 && crop.width > 0 ? frameW / crop.width : 1;
  const cx = crop.x + crop.width / 2 - crop.effectiveWidth / 2;
  const cy = crop.y + crop.height / 2 - crop.effectiveHeight / 2;

  const inEndScreen = edl.youtubeEndScreenSec > 0 && outputTime >= resolved.totalDurationSec;

  return (
    <ViewportGuard theme="dark">
      <div className="flex h-screen flex-col overflow-hidden bg-[var(--stage-bg)] text-[var(--stage-fg)]">
        {pendingCloudAction && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Cloud speech service consent"
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
          >
            <div className="max-w-md space-y-4 rounded border border-[var(--stage-line)] bg-[var(--stage-surface)] p-5 text-sm text-[var(--stage-fg)]">
              <h2 className="text-base font-semibold">Allow cloud speech processing?</h2>
              <p className="text-xs leading-relaxed text-[var(--stage-muted)]">
                To generate captions and smart edit suggestions, your audio track and transcript are sent to a cloud speech service for processing. Your video stays stored on this server and is never published.
              </p>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPendingCloudAction(null)}
                  className="rounded border border-[var(--stage-line)] px-3 py-1.5 text-xs"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={acceptCloudConsent}
                  className="rounded bg-[var(--stage-fg)] px-3.5 py-1.5 text-xs font-semibold text-[var(--stage-bg)]"
                >
                  Agree &amp; continue
                </button>
              </div>
            </div>
          </div>
        )}
        <StudioHeader
          projectId={id}
          projectTitle={project.title}
          activeStep="edit"
          theme="dark"
          rightSlot={
            <div className="relative flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowShortcuts((v) => !v)}
                aria-expanded={showShortcuts}
                title="Keyboard shortcuts"
                className="rounded border border-[var(--stage-line)] px-2 py-1 text-xs text-[var(--stage-muted)] hover:text-[var(--stage-fg)]"
              >
                ?
              </button>
              {showShortcuts && (
                <div
                  role="dialog"
                  aria-label="Keyboard shortcuts"
                  className="absolute right-0 top-9 z-40 w-64 rounded border border-[var(--stage-line)] bg-[var(--stage-surface)] p-3 text-xs text-[var(--stage-fg)] shadow-lg"
                >
                  <div className="mb-2 flex items-center justify-between">
                    <span className="font-medium">Keyboard shortcuts</span>
                    <button
                      type="button"
                      onClick={() => setShowShortcuts(false)}
                      className="text-[10px] text-[var(--stage-muted)] hover:text-[var(--stage-fg)]"
                    >
                      Close
                    </button>
                  </div>
                  <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[11px]">
                    <dt className="font-mono text-[var(--stage-muted)]">Space / K</dt><dd>Play or pause</dd>
                    <dt className="font-mono text-[var(--stage-muted)]">J / L</dt><dd>Jump −1s / +1s</dd>
                    <dt className="font-mono text-[var(--stage-muted)]">← / →</dt><dd>Step −0.1s / +0.1s</dd>
                    <dt className="font-mono text-[var(--stage-muted)]">Shift+←/→</dt><dd>Step −1s / +1s</dd>
                    <dt className="font-mono text-[var(--stage-muted)]">Home / End</dt><dd>Start / End</dd>
                    <dt className="font-mono text-[var(--stage-muted)]">S / ⌘B</dt><dd>Split clip at playhead</dd>
                    <dt className="font-mono text-[var(--stage-muted)]">Delete</dt><dd>Cut or delete selected</dd>
                    <dt className="font-mono text-[var(--stage-muted)]">M</dt><dd>Mute or unmute</dd>
                    <dt className="font-mono text-[var(--stage-muted)]">⌘Z / ⌘⇧Z</dt><dd>Undo / Redo</dd>
                    <dt className="font-mono text-[var(--stage-muted)]">Shift+click</dt><dd>Jump to transcript word</dd>
                  </dl>
                </div>
              )}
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
                    Download SRT
                  </a>
                )}
              </div>

              <details className="text-[11px] text-[var(--stage-muted)]">
                <summary className="cursor-pointer select-none hover:text-[var(--stage-fg)]">
                  More caption tools
                </summary>
                <div className="mt-2 space-y-2 rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] p-2">
                  <label className="block space-y-0.5 text-[10px]">
                    <span className="text-[var(--stage-muted)]">Spoken language</span>
                    <select
                      aria-label="Caption language"
                      value={language}
                      onChange={(e) => {
                        const next = e.target.value as CaptionLanguage;
                        setLanguage(next);
                        saveAutoEditPrefs(next, intensity);
                      }}
                      className="w-full rounded border border-[var(--stage-line)] bg-[var(--stage-surface)] px-2 py-1 text-xs text-[var(--stage-fg)]"
                    >
                      {LANGUAGE_OPTIONS.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <input
                    type="text"
                    value={customWordsRaw}
                    onChange={(e) => setCustomWordsRaw(e.target.value)}
                    placeholder="Custom words (comma separated)"
                    className="w-full rounded border border-[var(--stage-line)] bg-[var(--stage-surface)] px-2 py-1 text-xs"
                  />
                  <div className="flex items-center justify-between gap-2 pt-0.5 text-[10px]">
                    <span className="text-[var(--stage-muted)]">Caption timing shift</span>
                    <div className="flex gap-1">
                      <button
                        type="button"
                        onClick={() => shiftAllTimings(-0.05)}
                        title="Shift all caption timings 50ms earlier"
                        className="rounded border border-[var(--stage-line)] bg-[var(--stage-surface)] px-1.5 py-0.5 text-[var(--stage-fg)]"
                      >
                        −50ms
                      </button>
                      <button
                        type="button"
                        onClick={() => shiftAllTimings(0.05)}
                        title="Shift all caption timings 50ms later"
                        className="rounded border border-[var(--stage-line)] bg-[var(--stage-surface)] px-1.5 py-0.5 text-[var(--stage-fg)]"
                      >
                        +50ms
                      </button>
                    </div>
                  </div>
                  <div className="max-h-28 space-y-1 overflow-y-auto border-t border-[var(--stage-line)] pt-1.5">
                    <p className="text-[10px] font-medium text-[var(--stage-fg)]">
                      Saved replacements ({Object.keys(dictionary).length})
                    </p>
                    {Object.keys(dictionary).length > 0 && (
                      <label className="flex items-center gap-1.5 pb-1 text-[10px] text-[var(--stage-fg)]">
                        <input
                          type="checkbox"
                          checked={applyDictionary}
                          onChange={(e) => setApplyDictionary(e.target.checked)}
                          className="accent-[var(--stage-fg)]"
                        />
                        Apply automatically on next caption run
                      </label>
                    )}
                    <label className="flex items-center gap-1.5 pb-1 text-[10px] text-[var(--stage-muted)]">
                      <input
                        type="checkbox"
                        checked={accuracyConsent}
                        onChange={(e) => {
                          const next = e.target.checked;
                          setAccuracyConsent(next);
                          void fetch("/api/accuracy", {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({ action: "consent", consent: next }),
                          }).catch(() => {});
                        }}
                        className="accent-[var(--stage-fg)]"
                      />
                      <span>
                        Measure accuracy from my fixes (
                        <Link href="/accuracy" className="underline hover:text-[var(--stage-fg)]">
                          report
                        </Link>
                        )
                      </span>
                    </label>
                    {Object.keys(dictionary).length === 0 ? (
                      <p className="text-[10px]">Double-click any word and Save to remember fixes here.</p>
                    ) : (
                      Object.entries(dictionary).map(([k, v]) => (
                        <div key={k} className="flex items-center justify-between gap-2 text-[10px]">
                          <span className="truncate">
                            <span className="text-[var(--stage-muted)]">{k}</span> →{" "}
                            <span className="text-[var(--stage-fg)]">{v}</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => void saveWordToDictionary(k, "")}
                            className="shrink-0 underline hover:text-[var(--stage-fg)]"
                          >
                            Remove
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </details>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={transcribeJob?.status === "running"}
                  onClick={() => void runTranscribe()}
                  className={`flex-1 rounded px-3 py-1.5 text-xs font-medium disabled:opacity-50 ${
                    transcript
                      ? "border border-[var(--stage-line)] bg-[var(--stage-bg)] text-[var(--stage-fg)] hover:border-[var(--stage-fg)]"
                      : "bg-[var(--stage-fg)] text-[var(--stage-bg)]"
                  }`}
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

              {transcribeJob && transcribeJob.status === "running" && (
                <div className="space-y-1">
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--stage-bg)]">
                    <div
                      className="h-full rounded-full bg-[var(--stage-fg)] transition-all duration-300 ease-out"
                      style={{ width: `${Math.max(6, Math.min(100, transcribeJob.percent))}%` }}
                    />
                  </div>
                  <p className="flex items-center justify-between text-[11px] text-[var(--stage-muted)] tabular-nums">
                    <span className="flex items-center gap-1.5">
                      <span className="inline-block h-1.5 w-1.5 animate-pulse rounded-full bg-[var(--stage-fg)]" />
                      {transcribeJob.stage || "Generating captions…"}
                    </span>
                    <span>{transcribeJob.percent}%</span>
                  </p>
                </div>
              )}
              {transcribeJob && transcribeJob.status === "error" && (
                <p className="text-[11px] text-[var(--stage-fg)]">{transcribeJob.error}</p>
              )}
              {error && <p className="text-[11px] text-[var(--stage-fg)]">{error}</p>}
              {transcript && transcribeJob?.status !== "running" && (
                <div className="space-y-1">
                  <p className="text-[11px] text-[var(--stage-muted)] tabular-nums">
                    {transcript.words.length} words · created in {(transcript.elapsedMs / 1000).toFixed(1)}s
                  </p>
                  {transcript.notice && (
                    <p className="rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] px-2 py-1 text-[11px] text-[var(--stage-fg)]">
                      {transcript.notice}
                    </p>
                  )}
                  {transcript.appliedDictionary && transcript.appliedDictionary.length > 0 && (
                    <p className="text-[10px] text-[var(--stage-muted)]">
                      Saved replacements applied:{" "}
                      {transcript.appliedDictionary.map((e) => `${e.from}→${e.to} (${e.count})`).join(", ")}
                    </p>
                  )}
                </div>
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
                  Remove fillers ({transcript.words.filter((w) => w.kind === "filler" && !w.deleted).length})
                </button>
                <button
                  type="button"
                  onClick={resetAllCuts}
                  disabled={!hasCuts}
                  title="Restore all cut words and clips (undoable with ⌘Z)"
                  className="rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] px-2 py-1 disabled:opacity-40"
                >
                  Reset cuts
                </button>
              </div>
            )}

            <div
              className={`flex-1 overflow-y-auto p-3 text-sm leading-relaxed transition-opacity ${
                transcribeJob?.status === "running" ? "pointer-events-none opacity-35" : ""
              }`}
            >
              {!transcript && (
                <p className="text-xs text-[var(--stage-muted)]">
                  Click Generate captions to create accurate subtitles automatically. Click any word afterward to edit text or cut it from the video.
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
                    <div className="mb-2 space-y-1.5">
                      <input
                        type="search"
                        value={transcriptQuery}
                        onChange={(e) => setTranscriptQuery(e.target.value)}
                        placeholder="Search words…"
                        className="w-full rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] px-2 py-1 text-[11px]"
                      />
                      <p className="text-[11px] text-[var(--stage-muted)]">
                        Click to cut/restore, Shift+click to jump, double-click to edit. Dashed = filler.
                      </p>
                    </div>
                  )}
                  <div className="flex flex-wrap gap-x-1 gap-y-1.5">
                  {transcript.words.map((w) => {
                    if (editingWordId === w.id) {
                      return (
                        <form
                          key={w.id}
                          onSubmit={(e) => {
                            e.preventDefault();
                            void saveWordToDictionary(w.text, editingWordText);
                            saveWordEdit(w);
                          }}
                          className="inline-flex flex-wrap items-center gap-1 rounded border border-[var(--stage-fg)] bg-[var(--stage-bg)] p-1"
                        >
                          <input
                            type="text"
                            autoFocus
                            value={editingWordText}
                            onChange={(e) => setEditingWordText(e.target.value)}
                            className="w-24 rounded bg-transparent px-1 text-xs outline-none"
                          />
                          <button
                            type="submit"
                            className="rounded bg-[var(--stage-fg)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--stage-bg)]"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            title="Replace all matching words and remember in dictionary"
                            onClick={() => {
                              replaceAllMatching(w.text, editingWordText);
                              setEditingWordId(null);
                            }}
                            className="rounded border border-[var(--stage-line)] px-1 py-0.5 text-[10px]"
                          >
                            All
                          </button>
                          <button
                            type="button"
                            title="Merge with next word"
                            onClick={() => mergeWithNext(w.id)}
                            className="rounded border border-[var(--stage-line)] px-1 py-0.5 text-[10px]"
                          >
                            Merge
                          </button>
                          <button
                            type="button"
                            title="Split into two words"
                            onClick={() => splitWord(w.id)}
                            className="rounded border border-[var(--stage-line)] px-1 py-0.5 text-[10px]"
                          >
                            Split
                          </button>
                        </form>
                      );
                    }
                    const mappedTiming = mappedWordTimes.get(w.id);
                    const isActive =
                      Boolean(mappedTiming) &&
                      outputTime >= mappedTiming!.outStartSec &&
                      outputTime <= mappedTiming!.outEndSec &&
                      !w.deleted;
                    const isMatch =
                      transcriptQuery.trim().length > 0 &&
                      w.text.toLowerCase().includes(transcriptQuery.trim().toLowerCase());
                    return (
                      <button
                        key={w.id}
                        type="button"
                        title={`${w.startSec.toFixed(2)}s — Click to cut/restore, Shift+click to jump, double-click to edit text`}
                        onClick={(e) => {
                          if ((e.shiftKey || isMatch) && mappedTiming && !w.deleted && !e.altKey) {
                            seekOutput(mappedTiming.outStartSec);
                            return;
                          }
                          toggleWordDeleted(w.id);
                        }}
                        onDoubleClick={() => {
                          setEditingWordId(w.id);
                          setEditingWordText(w.text);
                        }}
                        className={`rounded px-1 py-0.5 text-left transition-colors ${
                          w.deleted
                            ? "line-through text-[var(--stage-muted)]/55 bg-transparent"
                            : isActive
                              ? "bg-[var(--stage-fg)] text-[var(--stage-bg)] font-medium"
                              : isMatch
                                ? "bg-[var(--stage-fg)]/25 ring-1 ring-[var(--stage-fg)] text-[var(--stage-fg)]"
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
            <div ref={stageRef} className="flex min-h-0 flex-1 items-center justify-center p-2.5">
              <div
                style={
                  frameW > 0 && frameH > 0
                    ? { width: `${frameW}px`, height: `${frameH}px` }
                    : { aspectRatio: `${targetAspect}`, maxHeight: "100%", maxWidth: "100%" }
                }
                className={`relative overflow-hidden rounded border border-[var(--stage-line)] ${
                  inEndScreen ? "bg-[var(--stage-bg)]" : "bg-black"
                }`}
              >
                {project.brand.musicTrack && (
                  <audio
                    ref={musicAudioRef}
                    src={`/api/projects/${id}/assets/${project.brand.musicTrack.filename}`}
                    loop
                    preload="auto"
                  />
                )}
                <video
                  ref={videoRef}
                  src={`/api/projects/${id}/media`}
                  preload="auto"
                  playsInline
                  muted={muted}
                  onLoadedMetadata={(e) => {
                    // Ensure Chromium paints frame 0 instead of staying black before first seek.
                    if (e.currentTarget.currentTime === 0) {
                      e.currentTarget.currentTime = 0.01;
                    }
                  }}
                  style={{
                    position: "absolute",
                    left: "50%",
                    top: "50%",
                    width: `${srcW * scale}px`,
                    height: `${srcH * scale}px`,
                    maxWidth: "none",
                    maxHeight: "none",
                    opacity: inEndScreen ? 0 : 1,
                    transform: `translate(-50%, -50%) translate(${-cx * scale}px, ${-cy * scale}px) scale(${activeZoomScale}) rotate(${previewRot}deg)`,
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
                {/* Preview-only safe-zone overlay (never exported) */}
                {showSafeZones && (
                  <div
                    aria-label={safeZone.label}
                    className="pointer-events-none absolute inset-0 z-20"
                  >
                    <div
                      style={{ height: `${safeZone.top * 100}%` }}
                      className="absolute left-0 right-0 top-0 border-b border-dashed border-white/55 bg-black/30"
                    />
                    <div
                      style={{ height: `${safeZone.bottom * 100}%` }}
                      className="absolute bottom-0 left-0 right-0 border-t border-dashed border-white/55 bg-black/30"
                    />
                    <div
                      style={{
                        top: `${safeZone.top * 100}%`,
                        bottom: `${safeZone.bottom * 100}%`,
                        width: `${safeZone.left * 100}%`,
                      }}
                      className="absolute left-0 border-r border-dashed border-white/45 bg-black/20"
                    />
                    <div
                      style={{
                        top: `${safeZone.top * 100}%`,
                        bottom: `${safeZone.bottom * 100}%`,
                        width: `${safeZone.right * 100}%`,
                      }}
                      className="absolute right-0 border-l border-dashed border-white/45 bg-black/20"
                    />
                    <span
                      style={{ top: `${Math.max(2, safeZone.top * 100 - 5)}%` }}
                      className="absolute left-1/2 -translate-x-1/2 rounded bg-black/65 px-1.5 py-0.5 text-[9px] text-white/90"
                    >
                      {safeZone.label} (preview only)
                    </span>
                  </div>
                )}
                {/* Interactive drag-to-position handles for active CTAs */}
                {resolved.resolvedEvents
                  .filter(
                    (res) =>
                      res.event.type === "cta" &&
                      res.event.enabled &&
                      outputTime >= res.outStartSec &&
                      outputTime <= res.outEndSec,
                  )
                  .map((res) => {
                    const ev = res.event;
                    if (ev.type !== "cta") return null;
                    return (
                      <div
                        key={`drag-${ev.id}`}
                        role="button"
                        tabIndex={0}
                        aria-label={`Drag ${CTA_LABELS[ev.ctaKind]} button to reposition`}
                        title="Drag to move CTA button"
                        onPointerDown={(e) => handleCtaPointerDrag(ev.id, e)}
                        style={{
                          position: "absolute",
                          left: `${ev.positionX * 100}%`,
                          top: `${ev.positionY * 100}%`,
                          width: `${Math.round(140 * (ev.scale ?? 1))}px`,
                          height: `${Math.round(44 * (ev.scale ?? 1))}px`,
                          transform: "translate(-50%, -50%)",
                        }}
                        className="cursor-grab rounded-full border border-transparent hover:border-white/70 active:cursor-grabbing"
                      />
                    );
                  })}
              </div>
            </div>

            {/* Live visual caption-style strip (all 11 styles, real OFL fonts) */}
            <div className="relative flex shrink-0 items-center border-t border-[var(--stage-line)] bg-[var(--stage-bg)]">
              <div className="flex items-center gap-1.5 overflow-x-auto px-4 py-1.5 pr-10">
              <span className="shrink-0 pr-1 text-[10px] font-medium uppercase tracking-wide text-[var(--stage-muted)]">
                Style
              </span>
              {CAPTION_STYLE_PRESETS.map((preset) => {
                const selected = edl.captionStyle === preset.id;
                const fontFamily = getCaptionFontStack(preset.recommendedFont);
                return (
                  <button
                    key={preset.id}
                    type="button"
                    title={preset.description}
                    onClick={() => applyCaptionStyle(preset.id)}
                    className={`flex shrink-0 flex-col items-center gap-0.5 rounded border px-2.5 py-1 transition-colors ${
                      selected
                        ? "border-[var(--stage-fg)] bg-[var(--stage-surface)]"
                        : "border-[var(--stage-line)] bg-[var(--stage-surface)]/45 hover:border-[var(--stage-muted)]"
                    }`}
                  >
                    <span
                      style={{
                        fontFamily,
                        fontSize: "11px",
                        lineHeight: 1.15,
                        color:
                          preset.id === "pill" || preset.id === "tiktok_box"
                            ? "#17181A"
                            : preset.id === "yellow_punch"
                              ? "#FFD400"
                              : preset.id === "comic_stroke"
                                ? "#FFF8DC"
                                : "#FFFFFF",
                        background:
                          preset.id === "pill"
                            ? "#EDEDEF"
                            : preset.id === "tiktok_box"
                              ? "#FFFFFF"
                              : preset.id === "boxed"
                                ? "rgba(27,28,30,0.9)"
                                : preset.id === "red_editorial"
                                  ? "#E5322D"
                                  : "transparent",
                        padding:
                          preset.id === "pill" ||
                          preset.id === "tiktok_box" ||
                          preset.id === "boxed" ||
                          preset.id === "red_editorial"
                            ? "1px 5px"
                            : "1px 2px",
                        borderRadius: "3px",
                        textTransform:
                          preset.id === "bold_pop" ||
                          preset.id === "yellow_punch" ||
                          preset.id === "red_editorial" ||
                          preset.id === "bold"
                            ? "uppercase"
                            : "none",
                        opacity: preset.id === "lyric_fade" ? 0.8 : 1,
                      }}
                    >
                      Aa
                    </span>
                    <span className="text-[10px] text-[var(--stage-muted)]">{preset.label}</span>
                  </button>
                );
              })}
              </div>
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-y-0 right-0 flex w-10 items-center justify-end bg-gradient-to-l from-[var(--stage-bg)] via-[var(--stage-bg)]/80 to-transparent pr-1.5 text-xs text-[var(--stage-muted)]"
              >
                ›
              </div>
            </div>

            {/* Compact caption tweaks bar (size, color, outline, Y position, words/line) */}
            <details className="shrink-0 border-t border-[var(--stage-line)] bg-[var(--stage-bg)] px-4 py-1 text-[11px] text-[var(--stage-muted)]">
              <summary className="cursor-pointer select-none py-0.5 hover:text-[var(--stage-fg)]">
                Caption tweaks (size, color, outline, position, words/line)
              </summary>
              <div className="grid grid-cols-5 gap-3 py-2">
                <label className="flex flex-col gap-0.5">
                  <span>Size {Math.round((project.brand.captionSizeScale ?? 1) * 100)}%</span>
                  <input
                    type="range"
                    min={0.65}
                    max={1.6}
                    step={0.05}
                    value={project.brand.captionSizeScale ?? 1}
                    onChange={(e) => updateBrandField("captionSizeScale", Number(e.target.value))}
                  />
                </label>
                <label className="flex flex-col gap-0.5">
                  <span>Outline {project.brand.captionOutlinePx ?? 2}px</span>
                  <input
                    type="range"
                    min={0}
                    max={6}
                    step={1}
                    value={project.brand.captionOutlinePx ?? 2}
                    onChange={(e) => updateBrandField("captionOutlinePx", Number(e.target.value))}
                  />
                </label>
                <label className="flex flex-col gap-0.5">
                  <span>Height {Math.round((project.brand.captionPositionY ?? 0.82) * 100)}%</span>
                  <input
                    type="range"
                    min={0.2}
                    max={0.92}
                    step={0.02}
                    value={project.brand.captionPositionY ?? 0.82}
                    onChange={(e) => updateBrandField("captionPositionY", Number(e.target.value))}
                  />
                </label>
                <label className="flex flex-col gap-0.5">
                  <span>Words/line {project.brand.captionWordsPerLine ?? 5}</span>
                  <input
                    type="range"
                    min={1}
                    max={10}
                    step={1}
                    value={project.brand.captionWordsPerLine ?? 5}
                    onChange={(e) => updateBrandField("captionWordsPerLine", Number(e.target.value))}
                  />
                </label>
                <label className="flex flex-col gap-0.5">
                  <span>Text color</span>
                  <input
                    type="color"
                    value={project.brand.captionTextColor ?? "#FFFFFF"}
                    onChange={(e) => updateBrandField("captionTextColor", e.target.value)}
                    className="h-5 w-12 cursor-pointer rounded border border-[var(--stage-line)] bg-transparent"
                  />
                </label>
              </div>
            </details>

            {/* CapCut-style multitrack timeline */}
            <CapCutTimeline
              edl={edl}
              spans={resolved.spans}
              cues={cues}
              resolvedEvents={resolved.resolvedEvents}
              waveformPeaks={waveformPeaks}
              sourceDurationSec={Math.max(0.5, project.sourceMedia!.durationMs / 1000)}
              totalDurationSec={resolved.totalDurationSec}
              outputTime={outputTime}
              playing={playing}
              muted={muted}
              onToggleMute={() => setMuted((v) => !v)}
              showSafeZones={showSafeZones}
              onToggleSafeZones={() => setShowSafeZones((v) => !v)}
              playbackRate={playbackRate}
              onChangePlaybackRate={setPlaybackRate}
              selection={timelineSelection}
              onSelect={setTimelineSelection}
              onTogglePlay={togglePlay}
              onSeekOutput={seekOutput}
              onSplitAtPlayhead={splitAtPlayhead}
              onToggleSegment={toggleSegmentEnabled}
              onTrimSegment={trimSegment}
              onMoveSegment={moveSegment}
              onDeleteEvent={removeEvent}
              onDuplicateEvent={duplicateEvent}
              onUpdateEventSpan={updateEventSpan}
              onDragStart={beginDrag}
              onDragEnd={endDrag}
              onSetRatio={setRatio}
            />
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
                Graphics &amp; buttons
              </button>
            </div>

            {rightTab === "ai" ? (
              <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-3 text-xs">
                {/* One-button Auto edit card */}
                <div className="space-y-2 rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] p-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[var(--stage-fg)]">Auto edit</span>
                    <span className="text-[10px] text-[var(--stage-muted)]">Never invents words</span>
                  </div>
                  <div className="grid grid-cols-1 gap-1.5">
                    <label className="block space-y-0.5 text-[10px] text-[var(--stage-muted)]">
                      <span>Spoken language</span>
                      <select
                        aria-label="Auto edit language"
                        value={language}
                        onChange={(e) => {
                          const next = e.target.value as CaptionLanguage;
                          setLanguage(next);
                          saveAutoEditPrefs(next, intensity);
                        }}
                        className="w-full rounded border border-[var(--stage-line)] bg-[var(--stage-surface)] px-2 py-1 text-[11px] text-[var(--stage-fg)]"
                      >
                        {LANGUAGE_OPTIONS.map((l) => (
                          <option key={l.id} value={l.id}>
                            {l.label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="flex rounded border border-[var(--stage-line)] bg-[var(--stage-surface)] p-0.5">
                      {(["clean", "lively", "punchy"] as const).map((lvl) => (
                        <button
                          key={lvl}
                          type="button"
                          onClick={() => {
                            setIntensity(lvl);
                            saveAutoEditPrefs(language, lvl);
                          }}
                          className={`flex-1 rounded py-1 capitalize ${
                            intensity === lvl
                              ? "border border-[var(--stage-fg)]/60 bg-[var(--stage-fg)]/15 text-[var(--stage-fg)] font-medium"
                              : "border border-transparent text-[var(--stage-muted)]"
                          }`}
                        >
                          {lvl}
                        </button>
                      ))}
                    </div>
                    <p className="text-[10px] text-[var(--stage-muted)]">
                      {intensity === "clean"
                        ? "Clean: gentle zoom & clean captions."
                        : intensity === "lively"
                          ? "Lively: balanced zooms, callout & progress bar."
                          : "Punchy: faster zooms, bold yellow captions & progress bar."}
                    </p>
                  </div>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      disabled={autoEditRunning || aiBusy}
                      onClick={() => void runAutoEdit(1)}
                      className="flex-1 rounded bg-[var(--stage-fg)] px-3 py-2 font-semibold text-[var(--stage-bg)] disabled:opacity-40"
                    >
                      {autoEditRunning ? "Auto editing…" : "Auto edit"}
                    </button>
                    {autoEditRunning && (
                      <button
                        type="button"
                        onClick={() => void cancelAutoEdit()}
                        className="rounded border border-[var(--stage-line)] px-2.5 py-2 text-[11px]"
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                  {autoEditStatus && (
                    <p className="text-[11px] leading-snug text-[var(--stage-muted)]">{autoEditStatus}</p>
                  )}
                  {autoEditError && (
                    <div className="space-y-1.5 rounded border border-[var(--stage-line)] bg-[var(--stage-surface)] p-2">
                      <p className="text-[11px] text-[var(--stage-fg)]">{autoEditError.message}</p>
                      <button
                        type="button"
                        onClick={() => void runAutoEdit(autoEditError.step, true)}
                        className="rounded bg-[var(--stage-fg)] px-2.5 py-1 text-[10px] font-medium text-[var(--stage-bg)]"
                      >
                        Retry step {autoEditError.step}
                      </button>
                    </div>
                  )}
                  {autoEditChanges.length > 0 && (
                    <div className="space-y-1.5 border-t border-[var(--stage-line)] pt-2">
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-[var(--stage-fg)]">
                          Changes ({autoEditChanges.length})
                        </span>
                        {autoEditBefore && (
                          <button
                            type="button"
                            onClick={undoAutoEditAll}
                            className="text-[10px] underline text-[var(--stage-muted)] hover:text-[var(--stage-fg)]"
                          >
                            Undo all
                          </button>
                        )}
                      </div>
                      <ul className="max-h-36 space-y-1 overflow-y-auto">
                        {autoEditChanges.map((ch) => {
                          const undone = autoEditUndoneIds.has(ch.id);
                          return (
                            <li key={ch.id} className="flex items-start justify-between gap-2 text-[10px]">
                              <span className={undone ? "line-through text-[var(--stage-muted)]/60" : "text-[var(--stage-muted)]"}>
                                {ch.label}
                              </span>
                              {!undone && (
                                <button
                                  type="button"
                                  onClick={() => undoAutoEditChange(ch)}
                                  className="shrink-0 underline text-[var(--stage-fg)]"
                                >
                                  Undo
                                </button>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  )}
                </div>

                {/* Fine-grained controls tucked under More */}
                <details className="rounded border border-[var(--stage-line)] bg-[var(--stage-bg)]/50 p-2">
                  <summary className="cursor-pointer select-none font-medium text-[var(--stage-muted)] hover:text-[var(--stage-fg)]">
                    More controls
                  </summary>
                  <div className="mt-2 space-y-2">
                    <div className="flex gap-1.5">
                      <button
                        type="button"
                        disabled={aiBusy || !transcript}
                        onClick={() => void runDirector(undefined, "rules")}
                        className="flex-1 rounded border border-[var(--stage-line)] bg-[var(--stage-surface)] px-2.5 py-1.5 text-[11px] disabled:opacity-40"
                      >
                        {aiBusy ? "Working…" : "Suggest edits"}
                      </button>
                      <button
                        type="button"
                        disabled={aiBusy || !transcript}
                        title="Refine hook and key highlights automatically"
                        onClick={() => void runDirector(undefined, "auto")}
                        className="rounded border border-[var(--stage-line)] bg-[var(--stage-surface)] px-2.5 py-1.5 text-[11px] hover:border-[var(--stage-fg)] disabled:opacity-40"
                      >
                        Smart edit
                      </button>
                    </div>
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
                  </div>
                </details>

                <div className="space-y-2 border-t border-[var(--stage-line)] pt-3">
                  <p className="font-medium text-[var(--stage-muted)]">
                    Applied edits ({edl.events.length})
                  </p>
                  {edl.events.length === 0 ? (
                    <p className="text-[var(--stage-muted)]">
                      No edits yet. You decide — every AI change can be toggled off here.
                    </p>
                  ) : (
                    edl.events.map((ev) => {
                      const resolvedEv = resolved.resolvedEvents.find((r) => r.event.id === ev.id);
                      const isSel = timelineSelection?.kind === "event" && timelineSelection.id === ev.id;
                      return (
                      <div
                        key={ev.id}
                        onClick={() => {
                          setTimelineSelection({ kind: "event", id: ev.id });
                          if (resolvedEv) seekOutput(resolvedEv.outStartSec);
                        }}
                        className={`cursor-pointer space-y-1 rounded border bg-[var(--stage-bg)] p-2 ${
                          isSel ? "border-[var(--stage-fg)]" : "border-[var(--stage-line)]"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <label
                            onClick={(e) => e.stopPropagation()}
                            className="flex items-center gap-1.5 font-medium"
                          >
                            <input
                              type="checkbox"
                              checked={ev.enabled}
                              onChange={() => toggleEventEnabled(ev.id)}
                              className="accent-[var(--stage-fg)]"
                            />
                            <span className="capitalize">
                              {ev.type === "cta"
                                ? `${CTA_LABELS[ev.ctaKind]} button`
                                : ev.type === "graphic"
                                  ? TEMPLATE_LABELS[ev.template]
                                  : ev.type.replace("_", " ")}
                            </span>
                          </label>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              removeEvent(ev.id);
                            }}
                            className="text-[var(--stage-muted)] hover:text-[var(--stage-fg)]"
                          >
                            Remove
                          </button>
                        </div>
                        <p className="text-[11px] text-[var(--stage-muted)]">{ev.reason}</p>
                        {ev.anchor.kind === "program_span" && (
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className="grid grid-cols-2 gap-1.5 pt-1 text-[10px] text-[var(--stage-muted)]"
                          >
                            <label className="flex items-center gap-1">
                              <span>Start</span>
                              <input
                                type="number"
                                min={0}
                                max={Math.max(0.5, totalWithTail - 0.5)}
                                step={0.1}
                                value={Number(ev.anchor.from.toFixed(1))}
                                onChange={(e) => {
                                  const nextFrom = Math.max(0, Number(e.target.value));
                                  updateEvent(ev.id, (cur) =>
                                    cur.type !== "zoom" &&
                                    cur.type !== "reframe" &&
                                    cur.anchor.kind === "program_span"
                                      ? {
                                          ...cur,
                                          anchor: {
                                            kind: "program_span",
                                            from: nextFrom,
                                            to: Math.max(nextFrom + 0.5, cur.anchor.to),
                                          },
                                        }
                                      : cur,
                                  );
                                }}
                                className="w-14 rounded border border-[var(--stage-line)] bg-[var(--stage-surface)] px-1 py-0.5 tabular-nums text-[var(--stage-fg)]"
                              />
                              <span>s</span>
                            </label>
                            <label className="flex items-center gap-1">
                              <span>End</span>
                              <input
                                type="number"
                                min={0.5}
                                max={Math.max(1, totalWithTail)}
                                step={0.1}
                                value={Number(ev.anchor.to.toFixed(1))}
                                onChange={(e) => {
                                  const nextTo = Math.max(0.5, Number(e.target.value));
                                  updateEvent(ev.id, (cur) =>
                                    cur.type !== "zoom" &&
                                    cur.type !== "reframe" &&
                                    cur.anchor.kind === "program_span"
                                      ? {
                                          ...cur,
                                          anchor: {
                                            kind: "program_span",
                                            from: Math.min(cur.anchor.from, Math.max(0, nextTo - 0.5)),
                                            to: nextTo,
                                          },
                                        }
                                      : cur,
                                  );
                                }}
                                className="w-14 rounded border border-[var(--stage-line)] bg-[var(--stage-surface)] px-1 py-0.5 tabular-nums text-[var(--stage-fg)]"
                              />
                              <span>s</span>
                            </label>
                          </div>
                        )}
                        {ev.type === "cta" && (
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className="grid grid-cols-3 gap-1 pt-1 text-[10px] text-[var(--stage-muted)]"
                          >
                            <label className="flex flex-col gap-0.5">
                              <span>X {Math.round(ev.positionX * 100)}%</span>
                              <input
                                type="range"
                                min={0.12}
                                max={0.88}
                                step={0.02}
                                value={ev.positionX}
                                onChange={(e) =>
                                  updateEvent(ev.id, (cur) =>
                                    cur.type === "cta" ? { ...cur, positionX: Number(e.target.value) } : cur,
                                  )
                                }
                              />
                            </label>
                            <label className="flex flex-col gap-0.5">
                              <span>Y {Math.round(ev.positionY * 100)}%</span>
                              <input
                                type="range"
                                min={0.12}
                                max={0.88}
                                step={0.02}
                                value={ev.positionY}
                                onChange={(e) =>
                                  updateEvent(ev.id, (cur) =>
                                    cur.type === "cta" ? { ...cur, positionY: Number(e.target.value) } : cur,
                                  )
                                }
                              />
                            </label>
                            <label className="flex flex-col gap-0.5">
                              <span>Size {Math.round((ev.scale ?? 1) * 100)}%</span>
                              <input
                                type="range"
                                min={0.6}
                                max={1.6}
                                step={0.05}
                                value={ev.scale ?? 1}
                                onChange={(e) =>
                                  updateEvent(ev.id, (cur) =>
                                    cur.type === "cta" ? { ...cur, scale: Number(e.target.value) } : cur,
                                  )
                                }
                              />
                            </label>
                          </div>
                        )}
                        {ev.type === "graphic" && (ev.template === "keyword" || ev.template === "title" || ev.template === "lower_third" || ev.template === "quote" || ev.template === "chapter" || ev.template === "stat" || ev.template === "screen_callout") && (
                          <input
                            type="text"
                            onClick={(e) => e.stopPropagation()}
                            value={ev.props.text ?? ev.props.title ?? ""}
                            onChange={(e) => {
                              const val = e.target.value;
                              updateEvent(ev.id, (cur) =>
                                cur.type === "graphic"
                                  ? { ...cur, props: { ...cur.props, text: val, title: val } }
                                  : cur,
                              );
                            }}
                            placeholder="Overlay text"
                            className="mt-1 w-full rounded border border-[var(--stage-line)] bg-[var(--stage-surface)] px-1.5 py-0.5 text-[11px]"
                          />
                        )}
                      </div>
                      );
                    })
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

                <div className="space-y-2 border-t border-[var(--stage-line)] pt-3">
                  <p className="font-medium">Add sound effect at {outputTime.toFixed(1)}s</p>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(["pop", "click", "chime", "whoosh"] as const).map((sound) => (
                      <button
                        key={sound}
                        type="button"
                        onClick={() => {
                          if (!muted) playPreviewSfx(sound, 0.45);
                          const start = Math.max(0, Math.min(Math.max(0, totalWithTail - 0.3), outputTime));
                          const newEv: EdlEvent = {
                            id: `sfx-${Date.now()}-${sound}`,
                            type: "sound_effect",
                            sound,
                            volume: 0.45,
                            anchor: { kind: "program_span", from: Number(start.toFixed(2)), to: Number((start + 0.35).toFixed(2)) },
                            reason: `Added ${sound} sound effect`,
                            enabled: true,
                            source: "manual",
                          };
                          commitChange(transcript, { ...edl, events: [...edl.events, newEv] });
                        }}
                        className="rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] py-1 capitalize hover:border-[var(--stage-fg)]"
                      >
                        {sound}
                      </button>
                    ))}
                  </div>
                  <p className="text-[10px] text-[var(--stage-muted)]">
                    Synthesized locally by FFmpeg on export (license-free).
                  </p>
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
