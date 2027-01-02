import { describe, expect, it } from "vitest";
import {
  dedupeChunkBoundaryWords,
  filterNonSpeechWords,
  planSilenceAwareChunks,
} from "@/lib/captions/audio-chunker";
import { applyCustomDictionaryTracked } from "@/lib/captions/telugu-to-roman";
import { buildSegmentsFromEdits, resolveEdlEvents } from "@/lib/edl";
import type { Edl } from "@/lib/schemas/edl";
import type { TranscriptWord } from "@/lib/schemas/transcript";

describe("silence-aware audio chunker & Stage 3 caption safety", () => {
  it("keeps short audio in a single chunk", () => {
    expect(planSilenceAwareChunks(18.5, [])).toEqual([
      { startSec: 0, endSec: 18.5, durationSec: 18.5 },
    ]);
  });

  it("splits long audio at quiet silence midpoints inside [14s..28s] instead of mid-word", () => {
    const chunks = planSilenceAwareChunks(66.4, [
      { id: "p1", startSec: 21.8, endSec: 22.8, durationSec: 1.0 },
      { id: "p2", startSec: 45.2, endSec: 46.4, durationSec: 1.2 },
    ]);
    expect(chunks.length).toBe(3);
    expect(chunks[0]!.endSec).toBeCloseTo(22.3, 1);
    expect(chunks[1]!.startSec).toBeCloseTo(22.3, 1);
    expect(chunks[1]!.endSec).toBeCloseTo(45.8, 1);
    expect(chunks[2]!.endSec).toBeCloseTo(66.4, 1);
    for (const c of chunks) {
      expect(c.durationSec).toBeLessThanOrEqual(28);
    }
  });

  it("falls back safely under 28s when there are no pauses", () => {
    const chunks = planSilenceAwareChunks(75, []);
    expect(chunks.every((c) => c.durationSec <= 28)).toBe(true);
    expect(chunks[chunks.length - 1]!.endSec).toBe(75);
  });

  it("strips singing/music hallucination markers honestly", () => {
    const res = filterNonSpeechWords([
      { text: "(singing" },
      { text: "in" },
      { text: "foreign" },
      { text: "language)" },
      { text: "[music]" },
      { text: "♪" },
      { text: "Hello" },
    ]);
    expect(res.kept.map((w) => w.text)).toEqual(["Hello"]);
    expect(res.strippedCount).toBe(6);
  });

  it("deduplicates echoed boundary words across chunk seams and enforces monotonic timestamps", () => {
    const res = dedupeChunkBoundaryWords(
      [
        { id: "w1", text: "Hello", startSec: 21.9, endSec: 22.2 },
        { id: "w2", text: "hello.", startSec: 22.3, endSec: 22.6 },
        { id: "w3", text: "world", startSec: 22.5, endSec: 22.51 },
      ],
      [22.3],
    );
    expect(res.dedupedCount).toBe(1);
    expect(res.words.map((w) => w.text)).toEqual(["Hello", "world"]);
    expect(Number((res.words[1]!.endSec - res.words[1]!.startSec).toFixed(3))).toBeGreaterThanOrEqual(0.04);
  });

  it("tracks custom dictionary replacements explicitly so rewrites are never silent", () => {
    const baseWords: TranscriptWord[] = [
      { id: "w1", text: "gunde", startSec: 0, endSec: 0.3, confidence: 1, deleted: false, edited: false, kind: "word" },
      { id: "w2", text: "hello", startSec: 0.4, endSec: 0.7, confidence: 1, deleted: false, edited: false, kind: "word" },
    ];
    const tracked = applyCustomDictionaryTracked(baseWords, { gunde: "undi" });
    expect(tracked.words[0]!.text).toBe("undi");
    expect(tracked.words[1]!.text).toBe("hello");
    expect(tracked.applied).toEqual([{ from: "gunde", to: "undi", count: 1 }]);
  });

  it("keeps timestamps accurate after cutting a pause across a chunk seam", () => {
    const words: TranscriptWord[] = [
      { id: "w1", text: "One", startSec: 0.5, endSec: 1.0, confidence: 1, deleted: false, edited: false, kind: "word" },
      { id: "w2", text: "Two", startSec: 3.0, endSec: 3.5, confidence: 1, deleted: false, edited: false, kind: "word" },
    ];
    const segs = buildSegmentsFromEdits(5.0, words, [{ from: 1.2, to: 2.8, reason: "Pause", kind: "pause" }]);
    const edl: Edl = {
      version: 1,
      ratio: "9:16",
      intensity: "clean",
      captionStyle: "clean",
      burnCaptions: true,
      youtubeEndScreenSec: 0,
      segments: segs,
      events: [],
      chatHistory: [],
      updatedAtIso: new Date().toISOString(),
    };
    const resolved = resolveEdlEvents(edl, words);
    expect(resolved.mappedWords).toHaveLength(2);
    expect(resolved.mappedWords[1]!.outStartSec).toBeCloseTo(1.4, 2);
  });
});
