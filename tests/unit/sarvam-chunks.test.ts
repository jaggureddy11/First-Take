import { describe, expect, it } from "vitest";
import { planSilenceAwareChunks } from "@/lib/captions/audio-chunker";

describe("silence-aware audio chunker", () => {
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
});
