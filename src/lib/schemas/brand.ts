import { z } from "zod";

export const CtaKindSchema = z.enum([
  "like",
  "share",
  "subscribe",
  "bell",
  "follow",
  "comment",
  "custom",
]);
export type CtaKind = z.infer<typeof CtaKindSchema>;

export const CaptionFontIdSchema = z.enum([
  "instrument-sans",
  "montserrat",
  "poppins",
  "anton",
  "bebas-neue",
  "archivo-black",
  "bangers",
  "system-sans",
  "system-serif",
  "system-mono",
]);
export type CaptionFontId = z.infer<typeof CaptionFontIdSchema>;

export const BrandAssetSchema = z.object({
  filename: z.string().min(1),
  originalName: z.string().min(1),
  mimeType: z.string().min(1),
  bytes: z.number().int().nonnegative(),
  licenseNote: z.string().max(240).default("User upload"),
});
export type BrandAsset = z.infer<typeof BrandAssetSchema>;

export const BrandKitSchema = z.object({
  version: z.literal(1),
  channelName: z.string().max(80).default(""),
  handle: z.string().max(60).default(""),
  primaryColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#EDEDEF"),
  accentColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#EDEDEF"),
  backgroundColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#1B1C1E"),
  captionFont: CaptionFontIdSchema.default("instrument-sans"),
  logo: BrandAssetSchema.nullable().default(null),
  channelImage: BrandAssetSchema.nullable().default(null),
  musicTrack: BrandAssetSchema.nullable().default(null),
  sfxTrack: BrandAssetSchema.nullable().default(null),
  musicVolume: z.number().min(0).max(1).default(0.18),
  sfxVolume: z.number().min(0).max(1).default(0.5),
  defaultCtaKind: CtaKindSchema.default("subscribe"),
  customCtaLabel: z.string().max(40).default("Follow for more"),
  ctaPositionX: z.number().min(0).max(1).default(0.5),
  ctaPositionY: z.number().min(0).max(1).default(0.62),
  captionSizeScale: z.number().min(0.65).max(1.6).default(1),
  captionTextColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#FFFFFF"),
  captionOutlinePx: z.number().min(0).max(6).default(2),
  captionPositionY: z.number().min(0.1).max(0.92).default(0.82),
  captionWordsPerLine: z.number().int().min(1).max(10).default(5),
});
export type BrandKit = z.infer<typeof BrandKitSchema>;

export const DEFAULT_BRAND_KIT: BrandKit = BrandKitSchema.parse({ version: 1 });
