import { describe, expect, it } from "vitest";
import {
  applyCustomDictionary,
  sanitizeWhisperWords,
  transliterateWordToRoman,
} from "@/lib/captions/telugu-to-roman";
import type { TranscriptWord } from "@/lib/schemas/transcript";

function mkWord(id: string, text: string, startSec: number, endSec: number): TranscriptWord {
  return { id, text, startSec, endSec, confidence: 0.9, deleted: false, edited: false, kind: "word" };
}

describe("telugu-to-roman & whisper sanitizer", () => {
  it("restores common English loanwords written in Telugu script", () => {
    expect(transliterateWordToRoman("వీడియో")).toBe("video");
    expect(transliterateWordToRoman("సబ్స్క్రైబ్,")).toBe("subscribe,");
    expect(transliterateWordToRoman("యూట్యూబ్!")).toBe("YouTube!");
  });

  it("transliterates native Telugu words to readable Roman script", () => {
    expect(transliterateWordToRoman("తెలుగు")).toBe("Telugu");
    const out = transliterateWordToRoman("నమస్కారం");
    expect(out).toMatch(/^namask/i);
    expect(/[\u0C00-\u0C7F]/.test(out)).toBe(false);
  });

  it("collapses Devanagari strays to Roman script", () => {
    const out = transliterateWordToRoman("नमस्ते");
    expect(out).toBe("namaste");
    expect(/[\u0900-\u097F]/.test(out)).toBe(false);
  });

  it("removes runaway repetition loops and fixes collapsed timestamps", () => {
    const input: TranscriptWord[] = [
      mkWord("w1", "the", 0.0, 0.2),
      mkWord("w2", "people", 0.2, 0.5),
      mkWord("w3", "who", 0.5, 0.8),
      mkWord("w4", "are", 0.8, 1.0),
      // Repeated 4-word phrase
      mkWord("w5", "the", 1.0, 1.2),
      mkWord("w6", "people", 1.2, 1.4),
      mkWord("w7", "who", 1.4, 1.6),
      mkWord("w8", "are", 1.6, 1.8),
      // Collapsed 4-word burst in 0.04s
      mkWord("w9", "hello", 5.0, 5.01),
      mkWord("w10", "world", 5.01, 5.02),
      mkWord("w11", "my", 5.02, 5.03),
      mkWord("w12", "friends", 5.03, 5.04),
      mkWord("w13", "next", 7.0, 7.3),
    ];

    const out = sanitizeWhisperWords(input);
    expect(out.map((w) => w.text)).toEqual([
      "the", "people", "who", "are", "hello", "world", "my", "friends", "next",
    ]);
    // Collapsed burst should now span meaningfully past 5.04s
    expect(out[7]!.endSec).toBeGreaterThan(5.4);
  });

  it("applies custom dictionary case-insensitively while preserving punctuation", () => {
    const words = [mkWord("w1", "firsttake,", 0, 0.5), mkWord("w2", "video.", 0.5, 1)];
    const out = applyCustomDictionary(words, { FirstTake: "FirstTake Studio" });
    expect(out.map((w) => w.text)).toEqual(["FirstTake Studio,", "video."]);
  });
});
