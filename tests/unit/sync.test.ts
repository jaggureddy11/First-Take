import { describe, expect, it } from "vitest";
import {
  computeDriftStats,
  createClockAnchor,
  formatBytes,
  formatRealResolution,
  normalizeAudioTimestampUs,
  normalizeVideoTimestampUs,
} from "@/lib/sync";

describe("clock normalization", () => {
  it("keeps audio master clock strictly sample-accurate from 0 us", () => {
    const anchor = createClockAnchor(30, 48_000);
    const a1 = normalizeAudioTimestampUs(anchor, 9_500_000, 960);
    const a2 = normalizeAudioTimestampUs(anchor, 9_525_123, 960);
    expect(a1).toEqual({ timestampUs: 0, durationUs: 20_000, gapFramesInserted: 0 });
    expect(a2).toEqual({ timestampUs: 20_000, durationUs: 20_000, gapFramesInserted: 0 });
  });

  it("advances audio sample cursor when a dropped burst exceeds 25 ms", () => {
    const anchor = createClockAnchor(30, 48_000);
    normalizeAudioTimestampUs(anchor, 1_000_000, 960); // 0..20 ms
    const afterDrop = normalizeAudioTimestampUs(anchor, 1_120_000, 960); // 100 ms gap
    expect(afterDrop.timestampUs).toBe(120_000);
    expect(afterDrop.gapFramesInserted).toBe(4_800);
    // Negative epoch resets must not rewind and should re-anchor so later gaps are still detected.
    const afterReset = normalizeAudioTimestampUs(anchor, 50_000, 960);
    expect(afterReset.timestampUs).toBe(140_000);
    expect(afterReset.gapFramesInserted).toBe(0);
    const afterPostResetDrop = normalizeAudioTimestampUs(anchor, 170_000, 960);
    expect(afterPostResetDrop.timestampUs).toBe(260_000);
    expect(afterPostResetDrop.gapFramesInserted).toBe(4_800);
  });

  it("normalizes video timestamps to T0 and drops non-monotonic frames", () => {
    const anchor = createClockAnchor(30, 48_000);
    const f1 = normalizeVideoTimestampUs(anchor, 1_000_000);
    const f2 = normalizeVideoTimestampUs(anchor, 1_033_333);
    const fDup = normalizeVideoTimestampUs(anchor, 1_033_333);
    const fBack = normalizeVideoTimestampUs(anchor, 1_010_000);
    expect(f1.action).toBe("emit");
    expect(f1.timestampUs).toBe(0);
    expect(f2.action).toBe("emit");
    expect(f2.timestampUs).toBe(33_333);
    expect(fDup.action).toBe("drop");
    expect(fBack.action).toBe("drop");
  });

  it("preserves monotonic video PTS and reports skew without dropping future frames", () => {
    const anchor = createClockAnchor(30, 48_000);
    normalizeAudioTimestampUs(anchor, 0, 48_000); // 1.000 s audio elapsed
    normalizeVideoTimestampUs(anchor, 0);
    const f1 = normalizeVideoTimestampUs(anchor, 33_333);
    const f2 = normalizeVideoTimestampUs(anchor, 66_666);
    expect(f1.action).toBe("emit");
    expect(f1.timestampUs).toBe(33_333);
    expect(f1.skewUs).toBeLessThan(0);
    expect(f2.action).toBe("emit");
    expect(f2.timestampUs).toBe(66_666);
  });
});

describe("computeDriftStats", () => {
  it("passes when max abs drift is under 100 ms", () => {
    const stats = computeDriftStats([
      { videoSec: 10.0, audioSec: 10.01 },
      { videoSec: 300.02, audioSec: 300.0 },
      { videoSec: 590.04, audioSec: 590.0 },
    ]);
    expect(stats.maxAbsDriftMs).toBe(40);
    expect(stats.passed).toBe(true);
    expect(stats.slopeMsPerMin).toBeGreaterThan(0);
  });

  it("fails strictly at >= 100 ms without loosening threshold", () => {
    const stats = computeDriftStats([
      { videoSec: 10.0, audioSec: 10.0 },
      { videoSec: 590.1, audioSec: 590.0 },
    ]);
    expect(stats.maxAbsDriftMs).toBe(100);
    expect(stats.passed).toBe(false);
  });

  it("rejects empty marker pairs", () => {
    expect(() => computeDriftStats([])).toThrow();
  });
});

describe("formatRealResolution & formatBytes", () => {
  it("never labels smaller resolutions as HD or 4K", () => {
    expect(formatRealResolution(640, 480)).toBe("640×480 (SD)");
    expect(formatRealResolution(1280, 720)).toBe("1280×720 (720p HD)");
    expect(formatRealResolution(1920, 1080)).toBe("1920×1080 (1080p HD)");
    expect(formatRealResolution(1080, 1920)).toBe("1080×1920 (1080p HD)");
    expect(formatRealResolution(3840, 2160)).toBe("3840×2160 (4K)");
  });

  it("formats byte sizes cleanly", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(2048)).toBe("2.0 KB");
    expect(formatBytes(5 * 1024 * 1024)).toBe("5.0 MB");
  });
});
