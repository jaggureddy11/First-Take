import type { AspectRatio } from "@/lib/framing";

export interface SafeZoneConfig {
  /** Fraction of frame height reserved at the top edge (0..0.5). */
  top: number;
  /** Fraction of frame width reserved at the right edge (0..0.5). */
  right: number;
  /** Fraction of frame height reserved at the bottom edge (0..0.5). */
  bottom: number;
  /** Fraction of frame width reserved at the left edge (0..0.5). */
  left: number;
  /** Short plain label for the safe-zone guide toggle. */
  label: string;
  /** Plain explanation shown to the creator; guide is never recorded. */
  note: string;
}

/**
 * Preview-only platform UI safe-zone guides.
 * These overlays are never drawn into captured or exported video frames.
 */
export const SAFE_ZONES: Record<AspectRatio, SafeZoneConfig> = {
  "9:16": {
    top: 0.14,
    right: 0.15,
    bottom: 0.22,
    left: 0.05,
    label: "Reel / Short safe zone",
    note: "Keep faces and text inside the frame so app buttons and captions do not cover them. Guide only — never recorded.",
  },
  "16:9": {
    top: 0.08,
    right: 0.05,
    bottom: 0.14,
    left: 0.05,
    label: "YouTube safe zone",
    note: "Leaves room for the player controls and title bar. Guide only — never recorded.",
  },
  "1:1": {
    top: 0.06,
    right: 0.06,
    bottom: 0.08,
    left: 0.06,
    label: "Square safe zone",
    note: "Leaves a small margin on all sides for feed controls. Guide only — never recorded.",
  },
  "4:5": {
    top: 0.08,
    right: 0.06,
    bottom: 0.12,
    left: 0.06,
    label: "Portrait safe zone",
    note: "Leaves room for feed header and bottom controls. Guide only — never recorded.",
  },
};

export function getSafeZoneInsets(aspectRatio: AspectRatio): SafeZoneConfig {
  return SAFE_ZONES[aspectRatio];
}
