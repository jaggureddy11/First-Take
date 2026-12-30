import { z } from "zod";

export const AspectRatioSchema = z.enum(["9:16", "16:9", "1:1", "4:5"]);
export type AspectRatio = z.infer<typeof AspectRatioSchema>;

export const RotationDegSchema = z.union([
  z.literal(0),
  z.literal(90),
  z.literal(180),
  z.literal(270),
]);
export type RotationDeg = z.infer<typeof RotationDegSchema>;

export const FramingSchema = z.object({
  aspectRatio: AspectRatioSchema,
  cropOffsetX: z.number().min(0).max(1),
  cropOffsetY: z.number().min(0).max(1),
  rotationDeg: RotationDegSchema,
});
export type Framing = z.infer<typeof FramingSchema>;

export const DEFAULT_FRAMING: Framing = {
  aspectRatio: "16:9",
  cropOffsetX: 0.5,
  cropOffsetY: 0.5,
  rotationDeg: 0,
};

export interface RatioOption {
  id: AspectRatio;
  label: string;
  shortLabel: string;
  widthUnits: number;
  heightUnits: number;
}

export const RATIO_OPTIONS: readonly RatioOption[] = [
  {
    id: "9:16",
    label: "Reel/Short 9:16",
    shortLabel: "9:16",
    widthUnits: 9,
    heightUnits: 16,
  },
  {
    id: "16:9",
    label: "YouTube 16:9",
    shortLabel: "16:9",
    widthUnits: 16,
    heightUnits: 9,
  },
  {
    id: "1:1",
    label: "Square 1:1",
    shortLabel: "1:1",
    widthUnits: 1,
    heightUnits: 1,
  },
  {
    id: "4:5",
    label: "Portrait 4:5",
    shortLabel: "4:5",
    widthUnits: 4,
    heightUnits: 5,
  },
];

const RATIO_PARTS: Record<AspectRatio, { w: number; h: number }> = {
  "9:16": { w: 9, h: 16 },
  "16:9": { w: 16, h: 9 },
  "1:1": { w: 1, h: 1 },
  "4:5": { w: 4, h: 5 },
};

export interface ExportTargetSize {
  width: number;
  height: number;
}

export const EXPORT_TARGETS: Record<AspectRatio, ExportTargetSize> = {
  "9:16": { width: 1080, height: 1920 },
  "16:9": { width: 1920, height: 1080 },
  "1:1": { width: 1080, height: 1080 },
  "4:5": { width: 1080, height: 1350 },
};

export interface Dimensions {
  width: number;
  height: number;
}

export interface CropBox {
  x: number;
  y: number;
  width: number;
  height: number;
  evenWidth: number;
  evenHeight: number;
  effectiveWidth: number;
  effectiveHeight: number;
  normX: number;
  normY: number;
  normWidth: number;
  normHeight: number;
  maxPanX: number;
  maxPanY: number;
  cropOffsetX: number;
  cropOffsetY: number;
  cssObjectPosition: string;
}

function clampUnit(value: number): number {
  if (!Number.isFinite(value)) return 0.5;
  return Math.min(1, Math.max(0, value));
}

function toEvenFloor(value: number): number {
  const floored = Math.floor(value / 2) * 2;
  return value >= 2 ? Math.max(2, floored) : Math.max(0, floored);
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return rounded === 0 ? 0 : rounded;
}

export function getEffectiveDimensions(
  rawWidth: number,
  rawHeight: number,
  rotationDeg: RotationDeg,
): Dimensions {
  if (
    !Number.isFinite(rawWidth) ||
    !Number.isFinite(rawHeight) ||
    rawWidth <= 0 ||
    rawHeight <= 0
  ) {
    throw new RangeError("Source video dimensions must be positive finite numbers.");
  }

  if (rotationDeg === 90 || rotationDeg === 270) {
    return { width: rawHeight, height: rawWidth };
  }
  return { width: rawWidth, height: rawHeight };
}

export function computeCropBox(
  rawWidth: number,
  rawHeight: number,
  rotationDeg: RotationDeg,
  aspectRatio: AspectRatio,
  cropOffsetX = 0.5,
  cropOffsetY = 0.5,
): CropBox {
  const effective = getEffectiveDimensions(rawWidth, rawHeight, rotationDeg);
  const { width: effectiveWidth, height: effectiveHeight } = effective;
  const ratio = RATIO_PARTS[aspectRatio];

  const offsetX = clampUnit(cropOffsetX);
  const offsetY = clampUnit(cropOffsetY);

  // Cross-multiply to avoid floating-point drift on exact ratio matches (e.g. 1280×720 at 16:9).
  const widthCross = effectiveWidth * ratio.h;
  const heightCross = effectiveHeight * ratio.w;

  let width: number;
  let height: number;

  if (widthCross === heightCross) {
    width = effectiveWidth;
    height = effectiveHeight;
  } else if (widthCross > heightCross) {
    height = effectiveHeight;
    width = Math.min(
      effectiveWidth,
      Math.max(1, Math.round((effectiveHeight * ratio.w) / ratio.h)),
    );
  } else {
    width = effectiveWidth;
    height = Math.min(
      effectiveHeight,
      Math.max(1, Math.round((effectiveWidth * ratio.h) / ratio.w)),
    );
  }

  const evenWidth = toEvenFloor(width);
  const evenHeight = toEvenFloor(height);

  const maxPanX = Math.max(0, effectiveWidth - width);
  const maxPanY = Math.max(0, effectiveHeight - height);

  const x = Math.round(maxPanX * offsetX);
  const y = Math.round(maxPanY * offsetY);

  return {
    x,
    y,
    width,
    height,
    evenWidth,
    evenHeight,
    effectiveWidth,
    effectiveHeight,
    normX: x / effectiveWidth,
    normY: y / effectiveHeight,
    normWidth: width / effectiveWidth,
    normHeight: height / effectiveHeight,
    maxPanX,
    maxPanY,
    cropOffsetX: offsetX,
    cropOffsetY: offsetY,
    cssObjectPosition: `${roundTo(offsetX * 100, 2)}% ${roundTo(offsetY * 100, 2)}%`,
  };
}

export function getUpscaleWarning(
  cropWidth: number,
  cropHeight: number,
  aspectRatio: AspectRatio,
): string | null {
  const target = EXPORT_TARGETS[aspectRatio];

  if (
    !Number.isFinite(cropWidth) ||
    !Number.isFinite(cropHeight) ||
    cropWidth <= 0 ||
    cropHeight <= 0
  ) {
    return "Crop size is invalid for export.";
  }

  if (cropWidth >= target.width && cropHeight >= target.height) {
    return null;
  }

  const scale = Math.max(target.width / cropWidth, target.height / cropHeight);
  const formattedScale = roundTo(scale, 1).toFixed(1);
  const roundedCropW = Math.round(cropWidth);
  const roundedCropH = Math.round(cropHeight);

  return `Cropped area (${roundedCropW}×${roundedCropH}) is smaller than ${target.width}×${target.height} export; video will be enlarged about ${formattedScale}× and may look soft.`;
}

export function nudgeCropOffset(current: number, delta: number): number {
  const safeCurrent = clampUnit(current);
  const safeDelta = Number.isFinite(delta) ? delta : 0;
  return roundTo(Math.min(1, Math.max(0, safeCurrent + safeDelta)), 4);
}
