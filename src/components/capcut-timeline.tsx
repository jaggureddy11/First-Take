"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { CTA_LABELS, TEMPLATE_LABELS } from "@/lib/composition/templates";
import type { CaptionCue, OutputSegmentSpan, ResolvedEvent } from "@/lib/edl";
import { RATIO_OPTIONS, type AspectRatio } from "@/lib/framing";
import type { Edl, EdlEvent, EdlSegment } from "@/lib/schemas/edl";

export type TimelineSelection =
  | { kind: "segment"; id: string }
  | { kind: "event"; id: string }
  | null;

export interface CapCutTimelineProps {
  edl: Edl;
  spans: readonly OutputSegmentSpan[];
  cues: readonly CaptionCue[];
  resolvedEvents: readonly ResolvedEvent[];
  waveformPeaks?: readonly number[];
  sourceDurationSec: number;
  totalDurationSec: number;
  outputTime: number;
  playing: boolean;
  muted: boolean;
  onToggleMute: () => void;
  showSafeZones: boolean;
  onToggleSafeZones: () => void;
  playbackRate: number;
  onChangePlaybackRate: (rate: number) => void;
  selection: TimelineSelection;
  onSelect: (sel: TimelineSelection) => void;
  onTogglePlay: () => void;
  onSeekOutput: (sec: number) => void;
  onSplitAtPlayhead: () => void;
  onToggleSegment: (segId: string) => void;
  onTrimSegment: (segId: string, nextFrom: number, nextTo: number, live?: boolean) => void;
  onMoveSegment: (segId: string, dir: -1 | 1) => void;
  onDeleteEvent: (eventId: string) => void;
  onDuplicateEvent?: (eventId: string) => void;
  onUpdateEventSpan: (eventId: string, nextFrom: number, nextTo: number, live?: boolean) => void;
  onDragStart?: () => void;
  onDragEnd?: () => void;
  onSetRatio: (ratio: AspectRatio) => void;
}

function fmtTime(sec: number): string {
  const s = Math.max(0, sec);
  const mins = Math.floor(s / 60);
  const rem = s - mins * 60;
  return `${String(mins).padStart(2, "0")}:${rem.toFixed(1).padStart(4, "0")}`;
}

function eventLabel(ev: EdlEvent): string {
  if (ev.type === "cta") return `${CTA_LABELS[ev.ctaKind]}`;
  if (ev.type === "graphic") return ev.props.text || ev.props.title || TEMPLATE_LABELS[ev.template];
  if (ev.type === "zoom") return `Zoom ${ev.scale.toFixed(2)}×`;
  if (ev.type === "reframe") return "Reframe";
  if (ev.type === "music") return "Music";
  if (ev.type === "sound_effect") return `SFX: ${ev.sound}`;
  if (ev.type === "caption_style") return `Style: ${ev.styleId}`;
  return "Event";
}

const TRACK_HEADER_W = 64;

export function CapCutTimeline({
  edl,
  spans,
  cues,
  resolvedEvents,
  waveformPeaks,
  sourceDurationSec,
  totalDurationSec,
  outputTime,
  playing,
  muted,
  onToggleMute,
  showSafeZones,
  onToggleSafeZones,
  playbackRate,
  onChangePlaybackRate,
  selection,
  onSelect,
  onTogglePlay,
  onSeekOutput,
  onSplitAtPlayhead,
  onToggleSegment,
  onTrimSegment,
  onMoveSegment,
  onDeleteEvent,
  onDuplicateEvent,
  onUpdateEventSpan,
  onDragStart,
  onDragEnd,
  onSetRatio,
}: CapCutTimelineProps) {
  const [pxPerSec, setPxPerSec] = useState(44);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [snapGuideSec, setSnapGuideSec] = useState<number | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  // Auto-follow the playhead while playing zoomed-in timelines.
  useEffect(() => {
    if (!playing || !scrollRef.current) return;
    const el = scrollRef.current;
    const x = outputTime * pxPerSec;
    if (x < el.scrollLeft + 40 || x > el.scrollLeft + el.clientWidth - 80) {
      el.scrollLeft = Math.max(0, x - el.clientWidth * 0.25);
    }
  }, [outputTime, playing, pxPerSec]);

  // Snap targets: playhead + every caption cue boundary + 0.
  const snapPoints = useMemo(() => {
    const pts = new Set<number>([0, Number(outputTime.toFixed(2))]);
    for (const c of cues) {
      pts.add(Number(c.outStartSec.toFixed(2)));
      pts.add(Number(c.outEndSec.toFixed(2)));
    }
    return Array.from(pts);
  }, [cues, outputTime]);

  const snapTime = (raw: number): { val: number; snapped: number | null } => {
    if (!snapEnabled) return { val: raw, snapped: null };
    const thresholdSec = Math.min(0.28, Math.max(0.08, 10 / pxPerSec));
    let best: number | null = null;
    let bestDist = thresholdSec;
    for (const p of snapPoints) {
      const d = Math.abs(p - raw);
      if (d < bestDist) {
        bestDist = d;
        best = p;
      }
    }
    return best !== null ? { val: best, snapped: best } : { val: raw, snapped: null };
  };

  // Build visual output layout for video segments:
  // Active segments occupy their true output duration; cut segments stay clickable as narrow collapsed stubs so users can restore them!
  const videoLayout = useMemo(() => {
    const out: Array<{
      segment: EdlSegment;
      leftSec: number;
      widthSec: number;
      isCut: boolean;
    }> = [];
    const spanMap = new Map(spans.map((s) => [s.segment.id, s]));
    let cursor = 0;
    for (const seg of edl.segments) {
      const sp = spanMap.get(seg.id);
      if (sp) {
        out.push({ segment: seg, leftSec: sp.outStartSec, widthSec: sp.durationSec, isCut: false });
        cursor = sp.outEndSec;
      } else {
        out.push({ segment: seg, leftSec: cursor, widthSec: 0, isCut: true });
      }
    }
    return out;
  }, [edl.segments, spans]);

  const timelineDuration = Math.max(4, totalDurationSec + (edl.youtubeEndScreenSec ?? 0));
  const trackWidthPx = Math.max(640, Math.ceil(timelineDuration * pxPerSec) + 80);

  const tickStepSec = pxPerSec >= 90 ? 1 : pxPerSec >= 40 ? 2 : pxPerSec >= 20 ? 5 : 10;
  const ticks: number[] = [];
  for (let t = 0; t <= timelineDuration + 0.01; t += tickStepSec) {
    ticks.push(Number(t.toFixed(2)));
  }

  const startRulerScrub = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    const rect = el.getBoundingClientRect();
    el.setPointerCapture(e.pointerId);
    const update = (clientX: number) => {
      const x = Math.max(0, clientX - rect.left);
      onSeekOutput(Math.min(timelineDuration, x / pxPerSec));
    };
    update(e.clientX);
    const onMove = (me: PointerEvent) => update(me.clientX);
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const startEventDrag = (
    res: ResolvedEvent,
    mode: "move" | "left" | "right",
    e: React.PointerEvent<HTMLElement>,
  ) => {
    const ev = res.event;
    if (ev.type === "zoom" || ev.type === "reframe") return;
    if (ev.anchor.kind !== "program_span") return;
    e.stopPropagation();
    e.preventDefault();
    onSelect({ kind: "event", id: ev.id });
    onDragStart?.();

    const startX = e.clientX;
    const origFrom = ev.anchor.from;
    const origTo = ev.anchor.to;
    const origDur = Math.max(0.5, origTo - origFrom);

    const onMove = (me: PointerEvent) => {
      const dt = (me.clientX - startX) / pxPerSec;
      if (mode === "move") {
        const rawFrom = Math.max(0, Math.min(Math.max(0, timelineDuration - origDur), origFrom + dt));
        const s = snapTime(rawFrom);
        const nextFrom = Math.max(0, Math.min(Math.max(0, timelineDuration - origDur), s.val));
        setSnapGuideSec(s.snapped);
        onUpdateEventSpan(ev.id, Number(nextFrom.toFixed(2)), Number((nextFrom + origDur).toFixed(2)), true);
      } else if (mode === "left") {
        const rawFrom = Math.max(0, Math.min(origTo - 0.5, origFrom + dt));
        const s = snapTime(rawFrom);
        const nextFrom = Math.max(0, Math.min(origTo - 0.5, s.val));
        setSnapGuideSec(s.snapped);
        onUpdateEventSpan(ev.id, Number(nextFrom.toFixed(2)), origTo, true);
      } else {
        const rawTo = Math.max(origFrom + 0.5, Math.min(timelineDuration, origTo + dt));
        const s = snapTime(rawTo);
        const nextTo = Math.max(origFrom + 0.5, Math.min(timelineDuration, s.val));
        setSnapGuideSec(s.snapped);
        onUpdateEventSpan(ev.id, origFrom, Number(nextTo.toFixed(2)), true);
      }
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      setSnapGuideSec(null);
      onDragEnd?.();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const startSegmentTrim = (
    seg: EdlSegment,
    side: "left" | "right",
    e: React.PointerEvent<HTMLElement>,
  ) => {
    e.stopPropagation();
    e.preventDefault();
    onSelect({ kind: "segment", id: seg.id });
    onDragStart?.();
    const startX = e.clientX;
    const origFrom = seg.from;
    const origTo = seg.to;
    const segSpan = spans.find((sp) => sp.segment.id === seg.id);

    const onMove = (me: PointerEvent) => {
      const dt = (me.clientX - startX) / pxPerSec;
      if (side === "left") {
        let nextFrom = Math.max(0, Math.min(origTo - 0.2, origFrom + dt));
        if (segSpan) {
          const outEdge = segSpan.outStartSec + (nextFrom - origFrom);
          const s = snapTime(outEdge);
          if (s.snapped !== null) {
            nextFrom = Math.max(0, Math.min(origTo - 0.2, origFrom + (s.snapped - segSpan.outStartSec)));
            setSnapGuideSec(s.snapped);
          } else {
            setSnapGuideSec(null);
          }
        }
        onTrimSegment(seg.id, Number(nextFrom.toFixed(2)), origTo, true);
      } else {
        let nextTo = Math.max(origFrom + 0.2, Math.min(sourceDurationSec, origTo + dt));
        if (segSpan) {
          const outEdge = segSpan.outEndSec + (nextTo - origTo);
          const s = snapTime(outEdge);
          if (s.snapped !== null) {
            nextTo = Math.max(origFrom + 0.2, Math.min(sourceDurationSec, origTo + (s.snapped - segSpan.outEndSec)));
            setSnapGuideSec(s.snapped);
          } else {
            setSnapGuideSec(null);
          }
        }
        onTrimSegment(seg.id, origFrom, Number(nextTo.toFixed(2)), true);
      }
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      setSnapGuideSec(null);
      onDragEnd?.();
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const overlayEvents = resolvedEvents.filter(
    (r) =>
      (r.event.type === "graphic" && r.event.template !== "progress_bar") ||
      r.event.type === "cta",
  );
  const fxEvents = resolvedEvents.filter(
    (r) =>
      (r.event.type === "graphic" && r.event.template === "progress_bar") ||
      r.event.type === "zoom" ||
      r.event.type === "reframe" ||
      r.event.type === "music" ||
      r.event.type === "sound_effect" ||
      r.event.type === "caption_style",
  );

  const selectedSegment =
    selection?.kind === "segment" ? edl.segments.find((s) => s.id === selection.id) ?? null : null;
  const selectedEvent =
    selection?.kind === "event" ? edl.events.find((ev) => ev.id === selection.id) ?? null : null;

  const fitZoom = () => {
    const viewW = Math.max(320, (scrollRef.current?.clientWidth ?? 800) - 48);
    setPxPerSec(Math.max(12, Math.min(140, Math.floor(viewW / Math.max(1, timelineDuration)))));
  };

  return (
    <div className="flex shrink-0 flex-col border-t border-[var(--stage-line)] bg-[var(--stage-surface)] text-xs select-none">
      {/* Classic CapCut-style timeline toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--stage-line)] px-3 py-1.5">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onTogglePlay}
            title="Play / Pause (Space)"
            className="rounded bg-[var(--stage-fg)] px-2.5 py-1 font-medium text-[var(--stage-bg)]"
          >
            {playing ? "Pause" : "Play"}
          </button>
          <span className="px-1.5 font-mono text-[11px] tabular-nums text-[var(--stage-fg)]">
            {fmtTime(outputTime)}{" "}
            <span className="text-[var(--stage-muted)]">/ {fmtTime(timelineDuration)}</span>
          </span>

          <span className="mx-1 h-4 w-px bg-[var(--stage-line)]" />

          <button
            type="button"
            onClick={onSplitAtPlayhead}
            title="Split clip at playhead (S)"
            className="rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] px-2 py-1 hover:border-[var(--stage-fg)]"
          >
            Split
          </button>

          {selectedSegment && (
            <>
              <span className="px-1 text-[10px] tabular-nums text-[var(--stage-muted)]">
                {(selectedSegment.to - selectedSegment.from).toFixed(1)}s
              </span>
              <button
                type="button"
                onClick={() => onToggleSegment(selectedSegment.id)}
                title="Cut or restore selected clip (Delete)"
                className="rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] px-2 py-1 hover:border-[var(--stage-fg)]"
              >
                {selectedSegment.enabled ? "Cut clip" : "Restore clip"}
              </button>
              <button
                type="button"
                onClick={() => onMoveSegment(selectedSegment.id, -1)}
                title="Move clip earlier"
                className="rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] px-1.5 py-1 hover:border-[var(--stage-fg)]"
              >
                ←
              </button>
              <button
                type="button"
                onClick={() => onMoveSegment(selectedSegment.id, 1)}
                title="Move clip later"
                className="rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] px-1.5 py-1 hover:border-[var(--stage-fg)]"
              >
                →
              </button>
            </>
          )}

          {selectedEvent && (
            <>
              {onDuplicateEvent && (
                <button
                  type="button"
                  onClick={() => onDuplicateEvent(selectedEvent.id)}
                  title="Duplicate selected overlay"
                  className="rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] px-2 py-1 hover:border-[var(--stage-fg)]"
                >
                  Duplicate
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  onDeleteEvent(selectedEvent.id);
                  onSelect(null);
                }}
                title="Delete selected overlay (Delete)"
                className="rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] px-2 py-1 hover:border-[var(--stage-fg)]"
              >
                Delete {selectedEvent.type.replace("_", " ")}
              </button>
            </>
          )}
        </div>

        <div className="flex items-center gap-2">
          {/* Mute / Unmute */}
          <button
            type="button"
            onClick={onToggleMute}
            aria-pressed={muted}
            title="Mute or unmute preview audio (M)"
            className={`rounded border px-1.5 py-0.5 text-[10px] ${
              muted
                ? "border-[var(--stage-fg)] bg-[var(--stage-fg)] font-medium text-[var(--stage-bg)]"
                : "border-[var(--stage-line)] bg-[var(--stage-bg)] text-[var(--stage-muted)] hover:text-[var(--stage-fg)]"
            }`}
          >
            {muted ? "Muted" : "Mute"}
          </button>

          {/* Safe zones overlay toggle (preview only) */}
          <button
            type="button"
            onClick={onToggleSafeZones}
            aria-pressed={showSafeZones}
            title="Show platform UI safe-zone guides in preview (never exported)"
            className={`rounded border px-1.5 py-0.5 text-[10px] ${
              showSafeZones
                ? "border-[var(--stage-fg)] bg-[var(--stage-fg)] font-medium text-[var(--stage-bg)]"
                : "border-[var(--stage-line)] bg-[var(--stage-bg)] text-[var(--stage-muted)] hover:text-[var(--stage-fg)]"
            }`}
          >
            Safe zones
          </button>

          {/* Playback speed */}
          <select
            aria-label="Playback speed"
            value={playbackRate}
            onChange={(e) => onChangePlaybackRate(Number(e.target.value))}
            title="Preview playback speed"
            className="rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] px-1.5 py-0.5 text-[11px] tabular-nums"
          >
            {[0.5, 0.75, 1, 1.25, 1.5, 2].map((r) => (
              <option key={r} value={r}>
                {r}×
              </option>
            ))}
          </select>

          {/* Magnetic snap toggle */}
          <button
            type="button"
            onClick={() => setSnapEnabled((s) => !s)}
            title="Toggle magnetic snap to playhead and captions"
            className={`rounded border px-1.5 py-0.5 text-[10px] ${
              snapEnabled
                ? "border-[var(--stage-fg)]/50 bg-[var(--stage-fg)]/15 font-medium text-[var(--stage-fg)]"
                : "border-[var(--stage-line)] bg-[var(--stage-bg)] text-[var(--stage-muted)]"
            }`}
          >
            Snap
          </button>
          {/* Timeline zoom */}
          <div className="flex items-center gap-1 text-[11px] text-[var(--stage-muted)]">
            <button
              type="button"
              onClick={() => setPxPerSec((z) => Math.max(12, Math.round(z * 0.78)))}
              title="Zoom out timeline"
              className="rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] px-1.5 py-0.5 text-[var(--stage-fg)]"
            >
              −
            </button>
            <input
              type="range"
              aria-label="Timeline zoom"
              min={12}
              max={160}
              value={pxPerSec}
              onChange={(e) => setPxPerSec(Number(e.target.value))}
              className="w-16 accent-[var(--stage-fg)]"
            />
            <button
              type="button"
              onClick={() => setPxPerSec((z) => Math.min(160, Math.round(z * 1.28)))}
              title="Zoom in timeline"
              className="rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] px-1.5 py-0.5 text-[var(--stage-fg)]"
            >
              +
            </button>
            <button
              type="button"
              onClick={fitZoom}
              className="rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] px-1.5 py-0.5 text-[10px] text-[var(--stage-fg)]"
            >
              Fit
            </button>
          </div>

          {/* Aspect ratio switcher */}
          <div className="flex rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] p-0.5">
            {RATIO_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onSetRatio(opt.id)}
                className={`rounded px-2 py-0.5 ${
                  edl.ratio === opt.id
                    ? "border border-[var(--stage-fg)]/50 bg-[var(--stage-fg)]/15 font-medium text-[var(--stage-fg)]"
                    : "border border-transparent text-[var(--stage-muted)] hover:text-[var(--stage-fg)]"
                }`}
              >
                {opt.shortLabel}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Multitrack grid: fixed track labels + horizontally scrollable lanes */}
      <div className="flex overflow-hidden">
        {/* Track header column */}
        <div
          style={{ width: `${TRACK_HEADER_W}px` }}
          className="flex shrink-0 flex-col border-r border-[var(--stage-line)] bg-[var(--stage-bg)] text-[10px] font-medium uppercase tracking-wider text-[var(--stage-muted)]"
        >
          <div className="flex h-5 items-center justify-center border-b border-[var(--stage-line)]">
            Time
          </div>
          <div className="flex h-6 items-center justify-center border-b border-[var(--stage-line)]">
            Graphics
          </div>
          <div className="flex h-6 items-center justify-center border-b border-[var(--stage-line)]">
            Captions
          </div>
          <div className="flex h-10 items-center justify-center border-b border-[var(--stage-line)] text-[var(--stage-fg)]">
            Video
          </div>
          <div className="flex h-6 items-center justify-center">Effects</div>
        </div>

        {/* Scrollable timeline lanes */}
        <div ref={scrollRef} className="relative flex-1 overflow-x-auto overflow-y-hidden bg-[var(--stage-bg)]/70">
          <div style={{ width: `${trackWidthPx}px` }} className="relative">
            {/* Time ruler (drag to scrub) */}
            <div
              onPointerDown={startRulerScrub}
              title="Click or drag to scrub playhead"
              className="relative h-5 cursor-ew-resize border-b border-[var(--stage-line)] bg-[var(--stage-surface)]"
            >
              {ticks.map((t) => (
                <div
                  key={t}
                  style={{ left: `${t * pxPerSec}px` }}
                  className="pointer-events-none absolute top-0 flex h-full flex-col justify-end"
                >
                  <span className="pl-1 text-[9px] tabular-nums text-[var(--stage-muted)]">
                    {fmtTime(t)}
                  </span>
                  <span className="h-1.5 w-px bg-[var(--stage-line)]" />
                </div>
              ))}
            </div>

            {/* Lane 1: Overlays & CTAs (drag body to move, edges to trim) */}
            <div
              onClick={() => onSelect(null)}
              className="relative h-6 border-b border-[var(--stage-line)]/60"
            >
              {overlayEvents.map((res) => {
                const ev = res.event;
                const isSel = selection?.kind === "event" && selection.id === ev.id;
                const left = res.outStartSec * pxPerSec;
                const width = Math.max(22, (res.outEndSec - res.outStartSec) * pxPerSec);
                const editable = ev.anchor.kind === "program_span";
                return (
                  <div
                    key={ev.id}
                    onPointerDown={(e) => startEventDrag(res, "move", e)}
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelect({ kind: "event", id: ev.id });
                    }}
                    title={`${eventLabel(ev)} (${res.outStartSec.toFixed(1)}s–${res.outEndSec.toFixed(1)}s)${editable ? " · Drag to move, edges to trim" : ""}`}
                    style={{ left: `${left}px`, width: `${width}px` }}
                    className={`absolute top-1 bottom-1 flex items-center overflow-hidden rounded px-1.5 text-[10px] ${
                      editable ? "cursor-grab active:cursor-grabbing" : "cursor-pointer"
                    } ${
                      !ev.enabled
                        ? "border border-dashed border-[var(--stage-line)] bg-transparent text-[var(--stage-muted)] opacity-55"
                        : isSel
                          ? "border border-[var(--stage-fg)] bg-[var(--stage-fg)] font-medium text-[var(--stage-bg)]"
                          : "border border-[var(--stage-muted)]/60 bg-[var(--stage-surface)] text-[var(--stage-fg)]"
                    }`}
                  >
                    {editable && (
                      <div
                        onPointerDown={(e) => startEventDrag(res, "left", e)}
                        className="absolute left-0 top-0 bottom-0 w-1.5 cursor-ew-resize hover:bg-white/40"
                      />
                    )}
                    <span className="truncate">{eventLabel(ev)}</span>
                    {editable && (
                      <div
                        onPointerDown={(e) => startEventDrag(res, "right", e)}
                        className="absolute right-0 top-0 bottom-0 w-1.5 cursor-ew-resize hover:bg-white/40"
                      />
                    )}
                  </div>
                );
              })}
            </div>

            {/* Lane 2: Captions (TXT) */}
            <div className="relative h-6 border-b border-[var(--stage-line)]/60">
              {cues.map((cue) => {
                const left = cue.outStartSec * pxPerSec;
                const width = Math.max(18, (cue.outEndSec - cue.outStartSec) * pxPerSec);
                return (
                  <button
                    key={cue.id}
                    type="button"
                    onClick={() => onSeekOutput(cue.outStartSec)}
                    title={`${cue.text} (${cue.outStartSec.toFixed(1)}s–${cue.outEndSec.toFixed(1)}s)`}
                    style={{ left: `${left}px`, width: `${width}px` }}
                    className="absolute top-1 bottom-1 flex items-center overflow-hidden rounded border border-[var(--stage-line)] bg-[var(--stage-surface)]/80 px-1.5 text-left text-[10px] text-[var(--stage-fg)] hover:border-[var(--stage-muted)]"
                  >
                    <span className="truncate">{cue.text}</span>
                  </button>
                );
              })}
            </div>

            {/* Lane 3: Video segments (V1) — click to select, drag edges to trim */}
            <div
              onClick={() => onSelect(null)}
              className="relative h-10 border-b border-[var(--stage-line)]/60"
            >
              {videoLayout.map(({ segment, leftSec, widthSec, isCut }) => {
                const isSel = selection?.kind === "segment" && selection.id === segment.id;
                if (isCut) {
                  return (
                    <button
                      key={segment.id}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelect({ kind: "segment", id: segment.id });
                      }}
                      onDoubleClick={() => onToggleSegment(segment.id)}
                      title={`Cut (${segment.from.toFixed(1)}s–${segment.to.toFixed(1)}s) — double-click to restore`}
                      style={{ left: `${Math.max(0, leftSec * pxPerSec - 4)}px`, width: "10px" }}
                      className={`absolute top-1.5 bottom-1.5 z-10 rounded-sm border border-dashed ${
                        isSel
                          ? "border-[var(--stage-fg)] bg-[var(--stage-fg)]/35"
                          : "border-[var(--stage-muted)] bg-[var(--stage-bg)]"
                      }`}
                    />
                  );
                }
                const left = leftSec * pxPerSec;
                const width = Math.max(20, widthSec * pxPerSec);
                return (
                  <div
                    key={segment.id}
                    onClick={(e) => {
                      e.stopPropagation();
                      onSelect({ kind: "segment", id: segment.id });
                    }}
                    onDoubleClick={() => onToggleSegment(segment.id)}
                    title={`Clip ${segment.from.toFixed(1)}s–${segment.to.toFixed(1)}s · Drag edges to trim, double-click to cut`}
                    style={{ left: `${left}px`, width: `${width}px` }}
                    className={`absolute top-1 bottom-1 flex items-center overflow-hidden rounded border px-2 text-[10px] ${
                      isSel
                        ? "border-2 border-[var(--stage-fg)] bg-[var(--stage-surface)] font-medium text-[var(--stage-fg)]"
                        : "border-[var(--stage-muted)]/55 bg-[var(--stage-surface)] text-[var(--stage-fg)] hover:border-[var(--stage-fg)]/70"
                    }`}
                  >
                    {/* Real FFmpeg audio waveform sliced to this segment's exact source range */}
                    {waveformPeaks && waveformPeaks.length > 0 && sourceDurationSec > 0 && (() => {
                      const sIdx = Math.max(0, Math.floor((segment.from / sourceDurationSec) * waveformPeaks.length));
                      const eIdx = Math.min(waveformPeaks.length, Math.max(sIdx + 1, Math.ceil((segment.to / sourceDurationSec) * waveformPeaks.length)));
                      const slice = waveformPeaks.slice(sIdx, eIdx);
                      const maxBars = Math.min(slice.length, Math.max(8, Math.floor(width / 3)));
                      const step = slice.length / maxBars;
                      return (
                        <svg
                          aria-hidden="true"
                          viewBox={`0 0 ${maxBars} 24`}
                          preserveAspectRatio="none"
                          className="pointer-events-none absolute inset-0 h-full w-full opacity-35"
                        >
                          {Array.from({ length: maxBars }).map((_, bi) => {
                            const peak = slice[Math.min(slice.length - 1, Math.floor(bi * step))] ?? 0;
                            const h = Math.max(1, peak * 22);
                            const y = (24 - h) / 2;
                            return <rect key={bi} x={bi + 0.15} y={y} width={0.65} height={h} fill="currentColor" />;
                          })}
                        </svg>
                      );
                    })()}
                    <div
                      onPointerDown={(e) => startSegmentTrim(segment, "left", e)}
                      title="Drag to trim start"
                      className="absolute left-0 top-0 bottom-0 z-10 w-2 cursor-ew-resize bg-[var(--stage-fg)]/15 hover:bg-[var(--stage-fg)]/45"
                    />
                    <span className="relative z-10 truncate rounded bg-[var(--stage-bg)]/85 px-1.5 py-0.5 text-[10px] font-medium tabular-nums">
                      {segment.from.toFixed(1)}s–{segment.to.toFixed(1)}s
                    </span>
                    <div
                      onPointerDown={(e) => startSegmentTrim(segment, "right", e)}
                      title="Drag to trim end"
                      className="absolute right-0 top-0 bottom-0 z-10 w-2 cursor-ew-resize bg-[var(--stage-fg)]/15 hover:bg-[var(--stage-fg)]/45"
                    />
                  </div>
                );
              })}
            </div>

            {/* Lane 4: FX / Zooms / Audio */}
            <div className="relative h-6">
              {fxEvents.map((res) => {
                const ev = res.event;
                const isSel = selection?.kind === "event" && selection.id === ev.id;
                const left = res.outStartSec * pxPerSec;
                const width = Math.max(20, (res.outEndSec - res.outStartSec) * pxPerSec);
                return (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => onSelect({ kind: "event", id: ev.id })}
                    title={`${eventLabel(ev)} (${res.outStartSec.toFixed(1)}s–${res.outEndSec.toFixed(1)}s)`}
                    style={{ left: `${left}px`, width: `${width}px` }}
                    className={`absolute top-1 bottom-1 flex items-center overflow-hidden rounded px-1.5 text-[9px] ${
                      !ev.enabled
                        ? "border border-dashed border-[var(--stage-line)] text-[var(--stage-muted)] opacity-50"
                        : isSel
                          ? "border border-[var(--stage-fg)] bg-[var(--stage-fg)] text-[var(--stage-bg)]"
                          : "border border-[var(--stage-line)] bg-[var(--stage-surface)]/75 text-[var(--stage-muted)] hover:text-[var(--stage-fg)]"
                    }`}
                  >
                    <span className="truncate">{eventLabel(ev)}</span>
                  </button>
                );
              })}
            </div>

            {/* Magnetic snap guide line */}
            {snapGuideSec !== null && (
              <div
                style={{ left: `${snapGuideSec * pxPerSec}px` }}
                className="pointer-events-none absolute top-0 bottom-0 z-20 w-px border-l border-dashed border-white/70"
              />
            )}

            {/* Full-height playhead needle */}
            <div
              style={{ left: `${Math.max(0, Math.min(timelineDuration, outputTime)) * pxPerSec}px` }}
              className="pointer-events-none absolute top-0 bottom-0 z-20 w-px bg-[var(--stage-fg)]"
            >
              <div className="h-2.5 w-2.5 -translate-x-1/2 rounded-b-sm bg-[var(--stage-fg)]" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
