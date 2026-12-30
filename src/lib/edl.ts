import type { AspectRatio } from "@/lib/framing";
import type { Edl, EdlEvent, EdlSegment } from "@/lib/schemas/edl";
import type { Transcript, TranscriptPause, TranscriptRepeat, TranscriptWord } from "@/lib/schemas/transcript";

export interface OutputSegmentSpan {
  segment: EdlSegment;
  outStartSec: number;
  outEndSec: number;
  durationSec: number;
}

export interface MappedWord {
  word: TranscriptWord;
  segmentId: string;
  outStartSec: number;
  outEndSec: number;
}

export interface ResolvedEvent {
  event: EdlEvent;
  outStartSec: number;
  outEndSec: number;
}

export interface CaptionCue {
  id: string;
  outStartSec: number;
  outEndSec: number;
  words: MappedWord[];
  text: string;
}

const DEFAULT_FILLERS = new Set([
  // English
  "um",
  "uh",
  "erm",
  "er",
  "ah",
  "hmm",
  "like",
  "actually",
  "basically",
  "literally",
  // Hindi / Hinglish
  "matlab",
  "arre",
  "toh",
  "yaar",
  "haan",
  "acha",
  // Telugu / Tenglish
  "ante",
  "mari",
  "kadha",
  "ayyo",
  "emo",
]);

function normalizeToken(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}']/gu, "").trim();
}

export function isFillerToken(text: string): boolean {
  return DEFAULT_FILLERS.has(normalizeToken(text));
}

export function roundSec(sec: number): number {
  if (!Number.isFinite(sec)) return 0;
  return Math.max(0, Math.round(sec * 1000) / 1000);
}

/**
 * Builds an ordered timeline of enabled output segments with cumulative program timestamps.
 * Source segments are never mutated; reordering or disabling segments recalculates everything.
 */
export function buildOutputTimeline(segments: readonly EdlSegment[]): {
  spans: OutputSegmentSpan[];
  totalDurationSec: number;
} {
  const spans: OutputSegmentSpan[] = [];
  let cursor = 0;

  for (const seg of segments) {
    if (!seg.enabled) continue;
    const dur = Math.max(0, seg.to - seg.from);
    if (dur <= 0.01) continue;
    const outStartSec = roundSec(cursor);
    const outEndSec = roundSec(cursor + dur);
    spans.push({
      segment: seg,
      outStartSec,
      outEndSec,
      durationSec: roundSec(dur),
    });
    cursor += dur;
  }

  return {
    spans,
    totalDurationSec: roundSec(cursor),
  };
}

/**
 * Maps every non-deleted transcript word onto the active output timeline.
 * Words that fall inside disabled (cut) segments are omitted.
 * Words appearing in reordered segments follow the new segment order.
 */
export function mapWordsToOutput(
  words: readonly TranscriptWord[],
  segments: readonly EdlSegment[],
): MappedWord[] {
  const { spans } = buildOutputTimeline(segments);
  const mapped: MappedWord[] = [];

  for (const span of spans) {
    const sFrom = span.segment.from;
    const sTo = span.segment.to;
    for (const word of words) {
      if (word.deleted) continue;
      const mid = (word.startSec + word.endSec) / 2;
      if (mid < sFrom || mid > sTo) continue;
      const clampedStart = Math.max(sFrom, word.startSec);
      const clampedEnd = Math.min(sTo, Math.max(clampedStart + 0.02, word.endSec));
      mapped.push({
        word,
        segmentId: span.segment.id,
        outStartSec: roundSec(span.outStartSec + (clampedStart - sFrom)),
        outEndSec: roundSec(span.outStartSec + (clampedEnd - sFrom)),
      });
    }
  }

  return mapped;
}

/**
 * Resolves a single source-word-anchored or program-span event to output timestamps.
 * Returns null if all anchored source words have been cut or deleted.
 */
export function resolveEventTiming(
  event: EdlEvent,
  mappedWords: readonly MappedWord[],
  totalDurationSec: number,
): ResolvedEvent | null {
  if (!event.enabled) return null;

  if (event.anchor.kind === "program_span") {
    const start = Math.max(0, Math.min(totalDurationSec, event.anchor.from));
    const end = Math.max(start, Math.min(totalDurationSec, event.anchor.to));
    if (end - start <= 0.02) return null;
    return {
      event,
      outStartSec: roundSec(start),
      outEndSec: roundSec(end),
    };
  }

  const wanted = new Set(event.anchor.sourceWordIds);
  const hits = mappedWords.filter((mw) => wanted.has(mw.word.id));
  if (hits.length === 0) return null;

  const outStartSec = Math.min(...hits.map((h) => h.outStartSec));
  const outEndSec = Math.max(...hits.map((h) => h.outEndSec));
  if (outEndSec <= outStartSec) return null;

  return {
    event,
    outStartSec: roundSec(outStartSec),
    outEndSec: roundSec(Math.max(outEndSec, outStartSec + 0.3)),
  };
}

export function resolveEdlEvents(
  edl: Edl,
  words: readonly TranscriptWord[],
): {
  spans: OutputSegmentSpan[];
  totalDurationSec: number;
  mappedWords: MappedWord[];
  resolvedEvents: ResolvedEvent[];
} {
  const { spans, totalDurationSec } = buildOutputTimeline(edl.segments);
  const mappedWords = mapWordsToOutput(words, edl.segments);
  const resolvedEvents: ResolvedEvent[] = [];

  for (const event of edl.events) {
    const resolved = resolveEventTiming(event, mappedWords, totalDurationSec);
    if (resolved) resolvedEvents.push(resolved);
  }

  resolvedEvents.sort((a, b) => a.outStartSec - b.outStartSec);
  return { spans, totalDurationSec, mappedWords, resolvedEvents };
}

/** Groups mapped words into readable caption cues (short lines for 9:16, wider for 16:9). */
export function buildCaptionCues(
  mappedWords: readonly MappedWord[],
  ratio: AspectRatio,
  maxWordsOverride?: number,
): CaptionCue[] {
  if (mappedWords.length === 0) return [];
  const defaultMaxWords = ratio === "9:16" ? 4 : ratio === "4:5" ? 5 : ratio === "1:1" ? 6 : 8;
  const maxWords =
    typeof maxWordsOverride === "number" && maxWordsOverride >= 1
      ? Math.min(12, Math.round(maxWordsOverride))
      : defaultMaxWords;
  const maxChars = ratio === "9:16" ? 26 : ratio === "4:5" ? 34 : 46;
  const maxGapSec = 0.65;

  const cues: CaptionCue[] = [];
  let bucket: MappedWord[] = [];
  let charCount = 0;

  const flush = () => {
    if (bucket.length === 0) return;
    const first = bucket[0]!;
    const last = bucket[bucket.length - 1]!;
    cues.push({
      id: `cue-${cues.length + 1}`,
      outStartSec: first.outStartSec,
      outEndSec: last.outEndSec,
      words: bucket,
      text: bucket.map((b) => b.word.text).join(" "),
    });
    bucket = [];
    charCount = 0;
  };

  for (const mw of mappedWords) {
    const prev = bucket[bucket.length - 1];
    const tokenLen = mw.word.text.length;
    const gap = prev ? mw.outStartSec - prev.outEndSec : 0;
    const prevEndsSentence = prev ? /[.!?।]$/.test(prev.word.text.trim()) : false;

    if (
      bucket.length > 0 &&
      (bucket.length >= maxWords ||
        charCount + tokenLen + 1 > maxChars ||
        gap > maxGapSec ||
        prevEndsSentence)
    ) {
      flush();
    }

    bucket.push(mw);
    charCount += tokenLen + 1;
  }
  flush();

  return cues;
}

/** Maps a playback output time back to the exact source media time and active segment. */
export function mapOutputTimeToSource(
  outputTimeSec: number,
  spans: readonly OutputSegmentSpan[],
): { segment: EdlSegment; sourceTimeSec: number } | null {
  if (spans.length === 0) return null;
  const clamped = Math.max(0, outputTimeSec);
  for (const span of spans) {
    if (clamped >= span.outStartSec && clamped < span.outEndSec) {
      return {
        segment: span.segment,
        sourceTimeSec: span.segment.from + (clamped - span.outStartSec),
      };
    }
  }
  const last = spans[spans.length - 1]!;
  return {
    segment: last.segment,
    sourceTimeSec: last.segment.to,
  };
}

/** Formats output cues into standard SubRip (.srt). */
export function formatSrt(cues: readonly CaptionCue[]): string {
  const fmt = (sec: number): string => {
    const msTotal = Math.max(0, Math.round(sec * 1000));
    const h = Math.floor(msTotal / 3_600_000);
    const m = Math.floor((msTotal % 3_600_000) / 60_000);
    const s = Math.floor((msTotal % 60_000) / 1000);
    const ms = msTotal % 1000;
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
  };
  return cues
    .map((cue, idx) => `${idx + 1}\n${fmt(cue.outStartSec)} --> ${fmt(cue.outEndSec)}\n${cue.text}\n`)
    .join("\n");
}

/** Creates an initial single-segment EDL covering the entire immutable source recording. */
export function createDefaultEdl(
  ratio: AspectRatio,
  sourceDurationSec: number,
  youtubeEndScreenSec = 0,
): Edl {
  const safeDur = Math.max(0.1, roundSec(sourceDurationSec));
  return {
    version: 1,
    ratio,
    intensity: "clean",
    captionStyle: "clean",
    burnCaptions: true,
    youtubeEndScreenSec,
    segments: [
      {
        id: "seg-1",
        sourceId: "cam",
        from: 0,
        to: safeDur,
        enabled: true,
        kind: "speech",
      },
    ],
    events: [],
    chatHistory: [],
    updatedAtIso: new Date().toISOString(),
  };
}

/**
 * Rebuilds EDL cut segments cleanly from deleted words (and optional pause cuts),
 * preserving source immutability and keeping speech padding tight so words are never clipped.
 */
export function buildSegmentsFromEdits(
  sourceDurationSec: number,
  words: readonly TranscriptWord[],
  cutRanges: ReadonlyArray<{ from: number; to: number; reason: string; kind: "pause" | "filler" | "repeat" | "manual" }>,
): EdlSegment[] {
  const total = Math.max(0.1, sourceDurationSec);
  const rawCuts: Array<{ from: number; to: number; reason: string; kind: "pause" | "filler" | "repeat" | "manual" }> = [
    ...cutRanges,
  ];

  const pad = 0.03;
  for (const w of words) {
    if (w.deleted) {
      rawCuts.push({
        from: Math.max(0, w.startSec - pad),
        to: Math.min(total, w.endSec + pad),
        reason: `Deleted "${w.text}"`,
        kind: w.kind === "filler" ? "filler" : "manual",
      });
    }
  }

  rawCuts.sort((a, b) => a.from - b.from);

  // Merge overlapping cuts
  const merged: typeof rawCuts = [];
  for (const cut of rawCuts) {
    if (cut.to - cut.from < 0.04) continue;
    const last = merged[merged.length - 1];
    if (last && cut.from <= last.to + 0.02) {
      last.to = Math.max(last.to, cut.to);
      if (last.kind !== cut.kind) last.reason = "Multiple cuts";
    } else {
      merged.push({ ...cut });
    }
  }

  const segments: EdlSegment[] = [];
  let cursor = 0;
  let idx = 1;

  for (const cut of merged) {
    if (cut.from > cursor + 0.04) {
      segments.push({
        id: `seg-${idx++}`,
        sourceId: "cam",
        from: roundSec(cursor),
        to: roundSec(cut.from),
        enabled: true,
        kind: "speech",
      });
    }
    segments.push({
      id: `seg-${idx++}`,
      sourceId: "cam",
      from: roundSec(Math.max(cursor, cut.from)),
      to: roundSec(cut.to),
      enabled: false,
      reason: cut.reason,
      kind: cut.kind,
    });
    cursor = Math.max(cursor, cut.to);
  }

  if (total > cursor + 0.04) {
    segments.push({
      id: `seg-${idx++}`,
      sourceId: "cam",
      from: roundSec(cursor),
      to: roundSec(total),
      enabled: true,
      kind: "speech",
    });
  }

  return segments.length > 0
    ? segments
    : [{ id: "seg-1", sourceId: "cam", from: 0, to: roundSec(total), enabled: true, kind: "speech" }];
}

/** Finds pauses longer than `minPauseSec` between adjacent words (or before/after speech). */
export function detectPauses(
  words: readonly TranscriptWord[],
  totalDurationSec: number,
  minPauseSec = 0.65,
): TranscriptPause[] {
  const pauses: TranscriptPause[] = [];
  const active = [...words].sort((a, b) => a.startSec - b.startSec);
  if (active.length === 0) return pauses;

  const first = active[0]!;
  if (first.startSec >= minPauseSec) {
    pauses.push({
      id: `p-${pauses.length + 1}`,
      startSec: 0,
      endSec: roundSec(first.startSec - 0.08),
      durationSec: roundSec(first.startSec - 0.08),
    });
  }

  for (let i = 0; i < active.length - 1; i++) {
    const a = active[i]!;
    const b = active[i + 1]!;
    const gap = b.startSec - a.endSec;
    if (gap >= minPauseSec) {
      const startSec = roundSec(a.endSec + 0.08);
      const endSec = roundSec(b.startSec - 0.08);
      if (endSec - startSec >= 0.25) {
        pauses.push({
          id: `p-${pauses.length + 1}`,
          startSec,
          endSec,
          durationSec: roundSec(endSec - startSec),
        });
      }
    }
  }

  const last = active[active.length - 1]!;
  if (totalDurationSec - last.endSec >= minPauseSec) {
    const startSec = roundSec(last.endSec + 0.12);
    const endSec = roundSec(totalDurationSec);
    if (endSec - startSec >= 0.25) {
      pauses.push({
        id: `p-${pauses.length + 1}`,
        startSec,
        endSec,
        durationSec: roundSec(endSec - startSec),
      });
    }
  }

  return pauses;
}

/** Finds repeated 3+ word restarts (simple deterministic duplicate-phrase heuristic). */
export function detectRepeatedTakes(words: readonly TranscriptWord[]): TranscriptRepeat[] {
  const repeats: TranscriptRepeat[] = [];
  const tokens = words.map((w) => normalizeToken(w.text));

  for (let i = 0; i + 2 < words.length; i++) {
    if (!tokens[i] || !tokens[i + 1] || !tokens[i + 2]) continue;
    const windowEnd = Math.min(words.length - 3, i + 18);
    for (let j = i + 3; j <= windowEnd; j++) {
      if (
        tokens[i] === tokens[j] &&
        tokens[i + 1] === tokens[j + 1] &&
        tokens[i + 2] === tokens[j + 2]
      ) {
        const startWord = words[i]!;
        const endWord = words[j - 1]!;
        repeats.push({
          id: `rep-${repeats.length + 1}`,
          wordIds: words.slice(i, j).map((w) => w.id),
          reason: `Repeated phrase "${startWord.text} ${words[i + 1]!.text} ${words[i + 2]!.text}" (${startWord.startSec.toFixed(1)}s–${endWord.endSec.toFixed(1)}s)`,
        });
        i = j - 1;
        break;
      }
    }
  }

  return repeats;
}

export function mergePauses(
  wordGapPauses: readonly TranscriptPause[],
  acousticPauses: readonly TranscriptPause[],
): TranscriptPause[] {
  const combined = [...wordGapPauses, ...acousticPauses]
    .filter((p) => p.endSec - p.startSec >= 0.25)
    .sort((a, b) => a.startSec - b.startSec);
  const out: TranscriptPause[] = [];
  for (const p of combined) {
    const last = out[out.length - 1];
    if (last && p.startSec <= last.endSec + 0.08) {
      last.endSec = roundSec(Math.max(last.endSec, p.endSec));
      last.durationSec = roundSec(last.endSec - last.startSec);
    } else {
      out.push({
        id: `p-${out.length + 1}`,
        startSec: roundSec(p.startSec),
        endSec: roundSec(p.endSec),
        durationSec: roundSec(p.endSec - p.startSec),
      });
    }
  }
  return out;
}

/**
 * Splits output segment spans into sub-slices at every active zoom/reframe boundary
 * so zooms & reframes inside a single long clip render at their exact start/end times.
 */
export function buildRenderSlices(
  spans: readonly OutputSegmentSpan[],
  resolvedEvents: readonly ResolvedEvent[],
  baseCrop: { cropOffsetX: number; cropOffsetY: number },
  minSliceSec = 0.04,
): Array<{
  srcFrom: number;
  srcTo: number;
  outStart: number;
  outEnd: number;
  zoomScale: number;
  cropOffsetX: number;
  cropOffsetY: number;
}> {
  const spatialEvents = resolvedEvents.filter(
    (r) => r.event.enabled && (r.event.type === "zoom" || r.event.type === "reframe"),
  );
  const slices: Array<{
    srcFrom: number;
    srcTo: number;
    outStart: number;
    outEnd: number;
    zoomScale: number;
    cropOffsetX: number;
    cropOffsetY: number;
  }> = [];

  for (const sp of spans) {
    const breaks = new Set<number>([sp.outStartSec, sp.outEndSec]);
    for (const r of spatialEvents) {
      if (r.outStartSec > sp.outStartSec + minSliceSec && r.outStartSec < sp.outEndSec - minSliceSec) {
        breaks.add(roundSec(r.outStartSec));
      }
      if (r.outEndSec > sp.outStartSec + minSliceSec && r.outEndSec < sp.outEndSec - minSliceSec) {
        breaks.add(roundSec(r.outEndSec));
      }
    }
    const pts = Array.from(breaks).sort((a, b) => a - b);
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i]!;
      const b = pts[i + 1]!;
      if (b - a < minSliceSec) continue;
      const mid = (a + b) / 2;
      const activeZoom = spatialEvents.find(
        (r) => r.event.type === "zoom" && mid >= r.outStartSec && mid < r.outEndSec,
      );
      const activeReframe = spatialEvents.find(
        (r) => r.event.type === "reframe" && mid >= r.outStartSec && mid < r.outEndSec,
      );
      slices.push({
        srcFrom: roundSec(sp.segment.from + (a - sp.outStartSec)),
        srcTo: roundSec(sp.segment.from + (b - sp.outStartSec)),
        outStart: roundSec(a),
        outEnd: roundSec(b),
        zoomScale: activeZoom?.event.type === "zoom" ? activeZoom.event.scale : 1,
        cropOffsetX:
          activeReframe?.event.type === "reframe"
            ? activeReframe.event.cropOffsetX
            : baseCrop.cropOffsetX,
        cropOffsetY:
          activeReframe?.event.type === "reframe"
            ? activeReframe.event.cropOffsetY
            : baseCrop.cropOffsetY,
      });
    }
  }
  return slices;
}

export function buildSfxFilterLines(
  resolvedEvents: readonly ResolvedEvent[],
  baseAudioLabel: string,
  totalDurationSec: number,
  maxEvents = 12,
): { lines: string[]; outputLabel: string; count: number } {
  const sfx = resolvedEvents
    .filter((r) => r.event.enabled && r.event.type === "sound_effect")
    .slice(0, maxEvents);
  if (sfx.length === 0) {
    return { lines: [], outputLabel: baseAudioLabel, count: 0 };
  }

  const lines: string[] = [];
  const labels: string[] = [baseAudioLabel];

  for (let i = 0; i < sfx.length; i++) {
    const r = sfx[i]!;
    if (r.event.type !== "sound_effect") continue;
    const delayMs = Math.max(
      0,
      Math.round(Math.min(Math.max(0, totalDurationSec - 0.05), r.outStartSec) * 1000),
    );
    const vol = Math.max(0.05, Math.min(1, r.event.volume ?? 0.45)).toFixed(2);
    let srcFilter: string;
    switch (r.event.sound) {
      case "click":
        srcFilter = "sine=frequency=1800:duration=0.025,afade=t=out:st=0.005:d=0.02";
        break;
      case "chime":
        srcFilter = "sine=frequency=880:duration=0.28,afade=t=out:st=0.03:d=0.25";
        break;
      case "whoosh":
        srcFilter =
          "anoisesrc=c=pink:r=48000:d=0.22:a=0.4,bandpass=f=900:width_type=h:w=1100,afade=t=in:st=0:d=0.08,afade=t=out:st=0.08:d=0.14";
        break;
      case "pop":
      default:
        srcFilter =
          "sine=frequency=520:duration=0.09,asetrate=48000*0.65,aresample=48000,afade=t=out:st=0.02:d=0.07";
        break;
    }
    const label = `[sfx${i}]`;
    lines.push(
      `${srcFilter},volume=${vol},aformat=sample_rates=48000:channel_layouts=stereo,adelay=${delayMs}|${delayMs}${label}`,
    );
    labels.push(label);
  }

  const outLabel = "[asfx]";
  lines.push(
    `${labels.join("")}amix=inputs=${labels.length}:duration=first:normalize=0:dropout_transition=0${outLabel}`,
  );
  return { lines, outputLabel: outLabel, count: sfx.length };
}

export function applyTranscriptHeuristics(transcript: Transcript): Transcript {
  const words = transcript.words.map((w) => ({
    ...w,
    kind: isFillerToken(w.text) ? ("filler" as const) : ("word" as const),
  }));
  return {
    ...transcript,
    words,
    pauses: detectPauses(words, transcript.audioDurationSec),
    repeats: detectRepeatedTakes(words),
  };
}

/** Validates that every word-anchored event in an AI EDL points to real source word IDs. */
export function filterValidWordAnchors(
  events: readonly EdlEvent[],
  validWordIds: ReadonlySet<string>,
): { accepted: EdlEvent[]; rejectedReasons: string[] } {
  const accepted: EdlEvent[] = [];
  const rejectedReasons: string[] = [];

  for (const ev of events) {
    if (ev.anchor.kind === "words") {
      const missing = ev.anchor.sourceWordIds.filter((id) => !validWordIds.has(id));
      if (missing.length > 0) {
        rejectedReasons.push(`Rejected ${ev.id}: unknown sourceWordIds (${missing.join(", ")})`);
        continue;
      }
    }
    accepted.push(ev);
  }

  return { accepted, rejectedReasons };
}
