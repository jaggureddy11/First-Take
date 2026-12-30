import { describe, expect, it } from "vitest";
import { buildRulesBasedEdlEvents } from "@/lib/ai/rules-director";
import { createDefaultEdl } from "@/lib/edl";
import { DEFAULT_BRAND_KIT } from "@/lib/schemas/brand";
import type { Transcript } from "@/lib/schemas/transcript";

describe("rules-first AI edit director", () => {
  it("proposes zooms, keyword graphic, progress bar, and end CTA without an LLM", () => {
    const transcript: Transcript = {
      version: 1,
      language: "en",
      detectedLanguage: "en",
      customWords: [],
      modelId: "ggml-base",
      modelTier: "draft",
      elapsedMs: 1200,
      audioDurationSec: 12,
      createdAtIso: new Date().toISOString(),
      words: [
        { id: "w1", text: "Here", startSec: 0.2, endSec: 0.5, confidence: 0.9, deleted: false, edited: false, kind: "word" },
        { id: "w2", text: "are", startSec: 0.5, endSec: 0.7, confidence: 0.9, deleted: false, edited: false, kind: "word" },
        { id: "w3", text: "3", startSec: 0.7, endSec: 0.9, confidence: 0.9, deleted: false, edited: false, kind: "word" },
        { id: "w4", text: "mistakes", startSec: 0.9, endSec: 1.5, confidence: 0.9, deleted: false, edited: false, kind: "word" },
        { id: "w5", text: "beginners", startSec: 1.5, endSec: 2.2, confidence: 0.9, deleted: false, edited: false, kind: "word" },
        { id: "w6", text: "make", startSec: 2.2, endSec: 2.5, confidence: 0.9, deleted: false, edited: false, kind: "word" },
        { id: "w7", text: "First", startSec: 5.0, endSec: 5.4, confidence: 0.9, deleted: false, edited: false, kind: "word" },
        { id: "w8", text: "check", startSec: 5.4, endSec: 5.8, confidence: 0.9, deleted: false, edited: false, kind: "word" },
        { id: "w9", text: "light", startSec: 5.8, endSec: 6.2, confidence: 0.9, deleted: false, edited: false, kind: "word" },
      ],
      pauses: [],
      repeats: [],
    };
    const edl = createDefaultEdl("9:16", 12);
    const events = buildRulesBasedEdlEvents({
      transcript,
      edl,
      brand: DEFAULT_BRAND_KIT,
      intensity: "lively",
    });

    expect(events.some((e) => e.type === "zoom" && e.id === "rule-zoom-hook")).toBe(true);
    expect(events.some((e) => e.type === "graphic" && e.template === "keyword")).toBe(true);
    expect(events.some((e) => e.type === "graphic" && e.template === "progress_bar")).toBe(true);
    expect(events.some((e) => e.type === "cta")).toBe(true);
    // Every zoom event must be anchored to sourceWordIds
    for (const ev of events) {
      if (ev.type === "zoom") {
        expect(ev.anchor.kind).toBe("words");
        expect(ev.anchor.sourceWordIds.length).toBeGreaterThan(0);
      }
    }
  });
});
