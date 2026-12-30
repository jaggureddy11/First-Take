import { describe, expect, it } from "vitest";
import {
  applyTranscriptHeuristics,
  buildCaptionCues,
  buildOutputTimeline,
  buildSegmentsFromEdits,
  createDefaultEdl,
  filterValidWordAnchors,
  formatSrt,
  mapOutputTimeToSource,
  mapWordsToOutput,
  resolveEventTiming,
} from "@/lib/edl";
import type { EdlEvent } from "@/lib/schemas/edl";
import { EdlSegmentSchema } from "@/lib/schemas/edl";
import type { Transcript, TranscriptWord } from "@/lib/schemas/transcript";
import { buildOverlayMarkup, escapeHtml } from "@/lib/composition/templates";
import { DEFAULT_BRAND_KIT } from "@/lib/schemas/brand";

const sampleWords: TranscriptWord[] = [
  { id: "w1", text: "Here", startSec: 0.2, endSec: 0.5, confidence: 0.9, deleted: false, edited: false, kind: "word" },
  { id: "w2", text: "are", startSec: 0.5, endSec: 0.7, confidence: 0.9, deleted: false, edited: false, kind: "word" },
  { id: "w3", text: "three", startSec: 0.7, endSec: 1.0, confidence: 0.9, deleted: false, edited: false, kind: "word" },
  { id: "w4", text: "um", startSec: 1.1, endSec: 1.5, confidence: 0.8, deleted: false, edited: false, kind: "word" },
  { id: "w5", text: "mistakes.", startSec: 2.5, endSec: 3.1, confidence: 0.95, deleted: false, edited: false, kind: "word" },
];

describe("EDL timeline maths", () => {
  it("builds output timeline skipping disabled segments and reordering for hook pass", () => {
    const { spans, totalDurationSec } = buildOutputTimeline([
      { id: "s2", sourceId: "cam", from: 2.0, to: 4.0, enabled: true, kind: "hook" },
      { id: "s-cut", sourceId: "cam", from: 1.0, to: 2.0, enabled: false, reason: "pause" },
      { id: "s1", sourceId: "cam", from: 0.0, to: 1.0, enabled: true, kind: "speech" },
    ]);
    expect(totalDurationSec).toBe(3);
    expect(spans).toHaveLength(2);
    expect(spans[0]!.outStartSec).toBe(0);
    expect(spans[0]!.outEndSec).toBe(2);
    expect(spans[1]!.outStartSec).toBe(2);
    expect(spans[1]!.outEndSec).toBe(3);
    expect(mapOutputTimeToSource(2.5, spans)?.sourceTimeSec).toBeCloseTo(0.5, 2);
  });

  it("remaps word times and keeps word-ID anchored overlays locked across reorder/cuts", () => {
    const segments = [
      { id: "hook", sourceId: "cam" as const, from: 2.4, to: 3.2, enabled: true },
      { id: "intro", sourceId: "cam" as const, from: 0.0, to: 1.05, enabled: true },
    ];
    const mapped = mapWordsToOutput(sampleWords, segments);
    expect(mapped.map((m) => m.word.id)).toEqual(["w5", "w1", "w2", "w3"]);
    expect(mapped[0]!.outStartSec).toBeCloseTo(0.1, 2);

    const zoom: EdlEvent = {
      id: "e1",
      type: "zoom",
      anchor: { kind: "words", sourceWordIds: ["w3"] },
      scale: 1.12,
      reason: "emphasis",
      enabled: true,
      source: "ai",
    };
    const resolved = resolveEventTiming(zoom, mapped, 1.85);
    expect(resolved).not.toBeNull();
    expect(resolved!.outStartSec).toBeCloseTo(1.5, 2);

    const deletedZoom: EdlEvent = {
      ...zoom,
      id: "e2",
      anchor: { kind: "words", sourceWordIds: ["w4"] },
    };
    expect(resolveEventTiming(deletedZoom, mapped, 1.85)).toBeNull();
  });

  it("builds cuts from deleted words and produces valid SRT cues", () => {
    const withDeleted = sampleWords.map((w) => (w.id === "w4" ? { ...w, deleted: true } : w));
    const segments = buildSegmentsFromEdits(4.0, withDeleted, []);
    expect(segments.some((s) => !s.enabled && s.reason?.includes("um"))).toBe(true);
    const mapped = mapWordsToOutput(withDeleted, segments);
    const cues = buildCaptionCues(mapped, "9:16");
    const srt = formatSrt(cues);
    expect(srt).toContain("00:00:00,");
    expect(srt).toContain("-->");
    expect(srt).not.toContain(" um ");
  });

  it("detects pauses, fillers, and repeated phrases", () => {
    const t: Transcript = {
      version: 1,
      language: "en",
      detectedLanguage: "en",
      customWords: [],
      modelId: "ggml-base",
      modelTier: "draft",
      elapsedMs: 100,
      audioDurationSec: 8,
      createdAtIso: new Date().toISOString(),
      words: [
        ...sampleWords,
        { id: "w6", text: "Start", startSec: 4.0, endSec: 4.2, confidence: 1, deleted: false, edited: false, kind: "word" },
        { id: "w7", text: "with", startSec: 4.2, endSec: 4.4, confidence: 1, deleted: false, edited: false, kind: "word" },
        { id: "w8", text: "this", startSec: 4.4, endSec: 4.6, confidence: 1, deleted: false, edited: false, kind: "word" },
        { id: "w9", text: "Start", startSec: 5.0, endSec: 5.2, confidence: 1, deleted: false, edited: false, kind: "word" },
        { id: "w10", text: "with", startSec: 5.2, endSec: 5.4, confidence: 1, deleted: false, edited: false, kind: "word" },
        { id: "w11", text: "this", startSec: 5.4, endSec: 5.6, confidence: 1, deleted: false, edited: false, kind: "word" },
      ],
      pauses: [],
      repeats: [],
    };
    const analyzed = applyTranscriptHeuristics(t);
    expect(analyzed.words.find((w) => w.id === "w4")?.kind).toBe("filler");
    expect(analyzed.pauses.length).toBeGreaterThanOrEqual(2);
    expect(analyzed.repeats.length).toBe(1);
  });

  it("rejects AI events referencing unknown sourceWordIds", () => {
    const bad: EdlEvent = {
      id: "bad-1",
      type: "graphic",
      template: "keyword",
      anchor: { kind: "words", sourceWordIds: ["w999"] },
      props: { text: "invented" },
      reason: "bad id",
      enabled: true,
      source: "ai",
    };
    const res = filterValidWordAnchors([bad], new Set(["w1", "w2"]));
    expect(res.accepted).toHaveLength(0);
    expect(res.rejectedReasons).toHaveLength(1);
  });

  it("escapes dynamic HTML safely in shared composition markup", () => {
    expect(escapeHtml('<script>alert("x")</script>')).toBe("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
    const edl = createDefaultEdl("9:16", 10);
    const html = buildOverlayMarkup({
      timeSec: 0.5,
      totalDurationSec: 10,
      width: 1080,
      height: 1920,
      ratio: "9:16",
      brand: { ...DEFAULT_BRAND_KIT, handle: "@creator<bad>" },
      captionStyle: "clean",
      burnCaptions: true,
      cues: [],
      resolvedEvents: [
        {
          event: {
            id: "g1",
            type: "graphic",
            template: "keyword",
            anchor: { kind: "program_span", from: 0, to: 5 },
            props: { text: "<img src=x onerror=alert(1)>" },
            reason: "test",
            enabled: true,
            source: "manual",
          },
          outStartSec: 0,
          outEndSec: 5,
        },
      ],
    });
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;img src=x");
    expect(html).toContain("--ft-accent:#EDEDEF");
    expect(html).toContain("--ft-cta-fg:#17181A");
    expect(html).toContain("&#39;Instrument Sans&#39;");
    expect(edl.segments[0]?.enabled).toBe(true);
    expect(
      EdlSegmentSchema.safeParse({ id: "bad", from: 5, to: 2, enabled: true }).success,
    ).toBe(false);
    expect(
      EdlSegmentSchema.safeParse({ id: "ok", from: 1, to: 4, enabled: true }).success,
    ).toBe(true);
  });
});
