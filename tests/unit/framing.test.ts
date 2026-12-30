import { describe, expect, it } from "vitest";
import {
  AspectRatioSchema,
  DEFAULT_FRAMING,
  EXPORT_TARGETS,
  FramingSchema,
  RATIO_OPTIONS,
  RotationDegSchema,
  computeCropBox,
  getEffectiveDimensions,
  getUpscaleWarning,
  nudgeCropOffset,
  type AspectRatio,
  type RotationDeg,
} from "@/lib/framing";
import { SAFE_ZONES, getSafeZoneInsets } from "@/lib/config/safe-zones";

const ALL_RATIOS: readonly AspectRatio[] = ["9:16", "16:9", "1:1", "4:5"];
const ALL_ROTATIONS: readonly RotationDeg[] = [0, 90, 180, 270];

const RATIO_FLOAT: Record<AspectRatio, number> = {
  "9:16": 9 / 16,
  "16:9": 16 / 9,
  "1:1": 1,
  "4:5": 4 / 5,
};

describe("framing schemas and options", () => {
  it("validates default framing", () => {
    expect(FramingSchema.safeParse(DEFAULT_FRAMING).success).toBe(true);
  });

  it("rejects invalid aspect ratios, rotations, and offsets", () => {
    expect(AspectRatioSchema.safeParse("21:9").success).toBe(false);
    expect(RotationDegSchema.safeParse(45).success).toBe(false);
    expect(
      FramingSchema.safeParse({
        ...DEFAULT_FRAMING,
        cropOffsetX: -0.1,
      }).success,
    ).toBe(false);
    expect(
      FramingSchema.safeParse({
        ...DEFAULT_FRAMING,
        cropOffsetY: 1.05,
      }).success,
    ).toBe(false);
  });

  it("exposes plain labels for all four aspect ratios", () => {
    expect(RATIO_OPTIONS.map((opt) => ({ id: opt.id, label: opt.label }))).toEqual([
      { id: "9:16", label: "Reel/Short 9:16" },
      { id: "16:9", label: "YouTube 16:9" },
      { id: "1:1", label: "Square 1:1" },
      { id: "4:5", label: "Portrait 4:5" },
    ]);
  });
});

describe("getEffectiveDimensions", () => {
  it("keeps dimensions at 0 and 180 degrees", () => {
    expect(getEffectiveDimensions(1280, 720, 0)).toEqual({ width: 1280, height: 720 });
    expect(getEffectiveDimensions(1280, 720, 180)).toEqual({ width: 1280, height: 720 });
  });

  it("swaps dimensions at 90 and 270 degrees", () => {
    expect(getEffectiveDimensions(1280, 720, 90)).toEqual({ width: 720, height: 1280 });
    expect(getEffectiveDimensions(1280, 720, 270)).toEqual({ width: 720, height: 1280 });
  });

  it("throws on non-positive or non-finite dimensions", () => {
    expect(() => getEffectiveDimensions(0, 720, 0)).toThrow(RangeError);
    expect(() => getEffectiveDimensions(1280, -10, 0)).toThrow(RangeError);
    expect(() => getEffectiveDimensions(Number.NaN, 720, 0)).toThrow(RangeError);
    expect(() => getEffectiveDimensions(1280, Number.POSITIVE_INFINITY, 0)).toThrow(
      RangeError,
    );
  });
});

describe("computeCropBox on 1280×720 at 0°", () => {
  it("produces exact crop dimensions for all four ratios", () => {
    const crop916 = computeCropBox(1280, 720, 0, "9:16", 0.5, 0.5);
    expect(crop916.width).toBe(405);
    expect(crop916.height).toBe(720);
    expect(crop916.evenWidth).toBe(404);
    expect(crop916.evenHeight).toBe(720);
    expect(crop916.maxPanX).toBe(875);
    expect(crop916.maxPanY).toBe(0);

    const crop45 = computeCropBox(1280, 720, 0, "4:5", 0.5, 0.5);
    expect(crop45.width).toBe(576);
    expect(crop45.height).toBe(720);
    expect(crop45.evenWidth).toBe(576);
    expect(crop45.evenHeight).toBe(720);
    expect(crop45.maxPanX).toBe(704);
    expect(crop45.maxPanY).toBe(0);

    const crop11 = computeCropBox(1280, 720, 0, "1:1", 0.5, 0.5);
    expect(crop11.width).toBe(720);
    expect(crop11.height).toBe(720);
    expect(crop11.evenWidth).toBe(720);
    expect(crop11.evenHeight).toBe(720);
    expect(crop11.maxPanX).toBe(560);
    expect(crop11.maxPanY).toBe(0);

    const crop169 = computeCropBox(1280, 720, 0, "16:9", 0.5, 0.5);
    expect(crop169.width).toBe(1280);
    expect(crop169.height).toBe(720);
    expect(crop169.evenWidth).toBe(1280);
    expect(crop169.evenHeight).toBe(720);
    expect(crop169.maxPanX).toBe(0);
    expect(crop169.maxPanY).toBe(0);
    expect(crop169.x).toBe(0);
    expect(crop169.y).toBe(0);
  });

  it("maps normalized offsets 0, 0.5, 1 and clamps out-of-range offsets", () => {
    const left = computeCropBox(1280, 720, 0, "1:1", 0, 0.5);
    expect(left.x).toBe(0);
    expect(left.cssObjectPosition).toBe("0% 50%");

    const center = computeCropBox(1280, 720, 0, "1:1", 0.5, 0.5);
    expect(center.x).toBe(280);
    expect(center.cssObjectPosition).toBe("50% 50%");

    const right = computeCropBox(1280, 720, 0, "1:1", 1, 0.5);
    expect(right.x).toBe(560);
    expect(right.cssObjectPosition).toBe("100% 50%");

    const clampedLow = computeCropBox(1280, 720, 0, "1:1", -0.75, -1);
    expect(clampedLow.x).toBe(0);
    expect(clampedLow.cropOffsetX).toBe(0);
    expect(clampedLow.cropOffsetY).toBe(0);

    const clampedHigh = computeCropBox(1280, 720, 0, "1:1", 2.5, 9);
    expect(clampedHigh.x).toBe(560);
    expect(clampedHigh.cropOffsetX).toBe(1);
    expect(clampedHigh.cropOffsetY).toBe(1);

    const nonFinite = computeCropBox(1280, 720, 0, "1:1", Number.NaN, 0.5);
    expect(nonFinite.cropOffsetX).toBe(0.5);
    expect(nonFinite.x).toBe(280);
  });
});

describe("computeCropBox matrix across all ratios and rotations", () => {
  for (const rotationDeg of ALL_ROTATIONS) {
    for (const aspectRatio of ALL_RATIOS) {
      it(`keeps crop box valid and in bounds for ${aspectRatio} at ${rotationDeg}°`, () => {
        for (const offset of [0, 0.5, 1]) {
          const box = computeCropBox(1280, 720, rotationDeg, aspectRatio, offset, offset);
          const expectedEffective = getEffectiveDimensions(1280, 720, rotationDeg);

          expect(box.effectiveWidth).toBe(expectedEffective.width);
          expect(box.effectiveHeight).toBe(expectedEffective.height);
          expect(box.x).toBeGreaterThanOrEqual(0);
          expect(box.y).toBeGreaterThanOrEqual(0);
          expect(box.width).toBeGreaterThan(0);
          expect(box.height).toBeGreaterThan(0);
          expect(box.x + box.width).toBeLessThanOrEqual(box.effectiveWidth);
          expect(box.y + box.height).toBeLessThanOrEqual(box.effectiveHeight);
          expect(box.x + box.evenWidth).toBeLessThanOrEqual(box.effectiveWidth);
          expect(box.y + box.evenHeight).toBeLessThanOrEqual(box.effectiveHeight);
          expect(box.evenWidth % 2).toBe(0);
          expect(box.evenHeight % 2).toBe(0);
          expect(box.normX).toBeGreaterThanOrEqual(0);
          expect(box.normX).toBeLessThanOrEqual(1);
          expect(box.normY).toBeGreaterThanOrEqual(0);
          expect(box.normY).toBeLessThanOrEqual(1);
          expect(box.normWidth).toBeGreaterThan(0);
          expect(box.normWidth).toBeLessThanOrEqual(1);
          expect(box.normHeight).toBeGreaterThan(0);
          expect(box.normHeight).toBeLessThanOrEqual(1);

          const actualRatio = box.width / box.height;
          expect(actualRatio).toBeCloseTo(RATIO_FLOAT[aspectRatio], 2);
        }
      });
    }
  }

  it("pans vertically when rotated 90 degrees into 16:9", () => {
    const top = computeCropBox(1280, 720, 90, "16:9", 0.5, 0);
    const middle = computeCropBox(1280, 720, 90, "16:9", 0.5, 0.5);
    const bottom = computeCropBox(1280, 720, 90, "16:9", 0.5, 1);

    expect(top.width).toBe(720);
    expect(top.height).toBe(405);
    expect(top.evenHeight).toBe(404);
    expect(top.maxPanX).toBe(0);
    expect(top.maxPanY).toBe(875);
    expect(top.y).toBe(0);
    expect(middle.y).toBe(438);
    expect(bottom.y).toBe(875);
  });
});

describe("EXPORT_TARGETS and getUpscaleWarning", () => {
  it("defines expected export target resolutions", () => {
    expect(EXPORT_TARGETS).toEqual({
      "9:16": { width: 1080, height: 1920 },
      "16:9": { width: 1920, height: 1080 },
      "1:1": { width: 1080, height: 1080 },
      "4:5": { width: 1080, height: 1350 },
    });
  });

  it("returns null when crop meets or exceeds target size", () => {
    expect(getUpscaleWarning(1080, 1920, "9:16")).toBeNull();
    expect(getUpscaleWarning(1920, 1080, "16:9")).toBeNull();
    expect(getUpscaleWarning(1440, 1440, "1:1")).toBeNull();
    expect(getUpscaleWarning(1080, 1350, "4:5")).toBeNull();
  });

  it("returns a plain warning when crop is smaller than export target", () => {
    const warning = getUpscaleWarning(405, 720, "9:16");
    expect(warning).not.toBeNull();
    expect(warning).toContain("405×720");
    expect(warning).toContain("1080×1920");
    expect(warning).toContain("2.7×");

    const hdWarning = getUpscaleWarning(1280, 720, "16:9");
    expect(hdWarning).not.toBeNull();
    expect(hdWarning).toContain("1280×720");
    expect(hdWarning).toContain("1920×1080");
    expect(hdWarning).toContain("1.5×");
  });

  it("flags invalid crop sizes", () => {
    expect(getUpscaleWarning(0, 720, "16:9")).toBe("Crop size is invalid for export.");
    expect(getUpscaleWarning(1280, -1, "16:9")).toBe("Crop size is invalid for export.");
  });
});

describe("nudgeCropOffset", () => {
  it("rounds neatly and clamps to 0..1", () => {
    expect(nudgeCropOffset(0.5, 0.1)).toBe(0.6);
    expect(nudgeCropOffset(0.1, -0.5)).toBe(0);
    expect(nudgeCropOffset(0.95, 0.2)).toBe(1);
    expect(nudgeCropOffset(0.5, Number.NaN)).toBe(0.5);
    expect(nudgeCropOffset(Number.NaN, 0.1)).toBe(0.6);
    expect(Object.is(nudgeCropOffset(0, -0.1), 0)).toBe(true);
  });
});

describe("SAFE_ZONES", () => {
  it("defines valid preview-only inset fractions for all ratios", () => {
    for (const ratio of ALL_RATIOS) {
      const zone = getSafeZoneInsets(ratio);
      expect(zone).toBe(SAFE_ZONES[ratio]);
      expect(zone.top).toBeGreaterThanOrEqual(0);
      expect(zone.top).toBeLessThan(0.5);
      expect(zone.right).toBeGreaterThanOrEqual(0);
      expect(zone.right).toBeLessThan(0.5);
      expect(zone.bottom).toBeGreaterThanOrEqual(0);
      expect(zone.bottom).toBeLessThan(0.5);
      expect(zone.left).toBeGreaterThanOrEqual(0);
      expect(zone.left).toBeLessThan(0.5);
      expect(zone.top + zone.bottom).toBeLessThan(1);
      expect(zone.left + zone.right).toBeLessThan(1);
      expect(zone.note).toContain("never recorded");
    }
  });
});
