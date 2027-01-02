import { z } from "zod";
import { AspectRatioSchema, FramingSchema } from "@/lib/framing";
import { KeyPointSchema } from "@/lib/schemas/notes";
import { BrandKitSchema, DEFAULT_BRAND_KIT } from "@/lib/schemas/brand";

export const ProjectFormatSchema = z.enum(["reel", "youtube"]);
export type ProjectFormat = z.infer<typeof ProjectFormatSchema>;

export const ProjectStatusSchema = z.enum([
  "draft",
  "planned",
  "recorded",
  "captioned",
  "edited",
  "exported",
]);
export type ProjectStatus = z.infer<typeof ProjectStatusSchema>;

export const ProjectIdSchema = z
  .string()
  .min(1)
  .max(80)
  .regex(/^[a-zA-Z0-9_-]+$/, "Invalid project ID");

export const SectionMarkerSchema = z.object({
  id: z.string().min(1),
  timeSec: z.number().min(0),
  label: z.string().min(1).max(80),
});
export type SectionMarker = z.infer<typeof SectionMarkerSchema>;

export const ProjectPlanSchema = z.object({
  topic: z.string().max(2000).default(""),
  scriptText: z.string().max(50000).default(""),
  keyPoints: z.array(KeyPointSchema).default([]),
  outline: z.array(z.string().max(200)).default([]),
  hooks: z.array(z.string().max(240)).default([]),
  selectedHookIndex: z.number().int().min(0).max(10).nullable().default(null),
  ctaSuggestion: z.string().max(240).default(""),
});
export type ProjectPlan = z.infer<typeof ProjectPlanSchema>;

export const SourceMediaSchema = z.object({
  filename: z.string().min(1),
  mimeType: z.enum(["video/mp4", "video/webm"]),
  bytes: z.number().int().nonnegative(),
  durationMs: z.number().nonnegative(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  frameRate: z.number().positive(),
  sampleRate: z.number().int().positive().nullable().default(null),
  channels: z.number().int().positive().nullable().default(null),
  videoCodec: z.string().min(1),
  audioCodec: z.string().nullable().default(null),
  captureMode: z.enum(["camera", "screen", "camera-screen", "import"]).default("camera"),
  opfsSessionId: z.string().nullable().default(null),
  uploadedAtIso: z.string().datetime(),
  markers: z.array(SectionMarkerSchema).default([]),
});
export type SourceMedia = z.infer<typeof SourceMediaSchema>;

export const ExportRecordSchema = z.object({
  id: z.string().min(1),
  ratio: AspectRatioSchema,
  filename: z.string().min(1),
  srtFilename: z.string().nullable().default(null),
  thumbnailFilename: z.string().nullable().default(null),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  bytes: z.number().int().nonnegative(),
  durationMs: z.number().nonnegative(),
  elapsedExportMs: z.number().nonnegative(),
  burnedCaptions: z.boolean(),
  loudnessLufs: z.number().nullable().default(null),
  createdAtIso: z.string().datetime(),
});
export type ExportRecord = z.infer<typeof ExportRecordSchema>;

export const ProjectSchema = z.object({
  version: z.literal(1),
  id: ProjectIdSchema,
  ownerId: z.string().min(1).optional(),
  title: z.string().min(1).max(120),
  format: ProjectFormatSchema,
  status: ProjectStatusSchema.default("draft"),
  framing: FramingSchema,
  plan: ProjectPlanSchema.default({
    topic: "",
    scriptText: "",
    keyPoints: [],
    outline: [],
    hooks: [],
    selectedHookIndex: null,
    ctaSuggestion: "",
  }),
  sourceMedia: SourceMediaSchema.nullable().default(null),
  hasTranscript: z.boolean().default(false),
  hasEdl: z.boolean().default(false),
  mediaPurgedAtIso: z.string().nullable().optional(),
  brand: BrandKitSchema.default(DEFAULT_BRAND_KIT),
  exports: z.array(ExportRecordSchema).default([]),
  createdAtIso: z.string().datetime(),
  updatedAtIso: z.string().datetime(),
});
export type Project = z.infer<typeof ProjectSchema>;

export const CreateProjectInputSchema = z.object({
  title: z.string().min(1).max(120).optional(),
  format: ProjectFormatSchema,
  aspectRatio: AspectRatioSchema.optional(),
});

export const UpdateProjectInputSchema = z.object({
  title: z.string().min(1).max(120).optional(),
  format: ProjectFormatSchema.optional(),
  status: ProjectStatusSchema.optional(),
  framing: FramingSchema.optional(),
  plan: ProjectPlanSchema.optional(),
  brand: BrandKitSchema.optional(),
  markers: z.array(SectionMarkerSchema).optional(),
});

export interface FormatGuidance {
  id: ProjectFormat;
  title: string;
  defaultRatio: "9:16" | "16:9";
  lengthAdvice: string;
  layoutHint: string;
  safeZoneHint: string;
  exportPreset: string;
  setupTips: string[];
}

export const FORMAT_GUIDANCE: Record<ProjectFormat, FormatGuidance> = {
  reel: {
    id: "reel",
    title: "Reel / Short",
    defaultRatio: "9:16",
    lengthAdvice: "Aim for 20 to 60 seconds. Start with your main point in the first 2 seconds.",
    layoutHint: "Sit centred with extra space on the left and right if using a laptop webcam.",
    safeZoneHint: "Keep faces and text out of the bottom 22% and right 15% where app buttons sit.",
    exportPreset: "1080×1920 H.264 / AAC, ~−14 LUFS",
    setupTips: [
      "Sit close enough that your head and shoulders fill the vertical frame.",
      "Keep your eyes level with the lens — prop the laptop up on a book if needed.",
      "Avoid standing right in front of a bright window.",
    ],
  },
  youtube: {
    id: "youtube",
    title: "YouTube video",
    defaultRatio: "16:9",
    lengthAdvice: "3 to 12 minutes works well for tutorials and explainers. Leave 5–20 s at the end for clickable end screens.",
    layoutHint: "Wide frame: keep your eyes near the upper third line with calm headroom.",
    safeZoneHint: "Keep captions and lower thirds above the bottom 14% player bar.",
    exportPreset: "1920×1080 H.264 / AAC, ~−14 LUFS",
    setupTips: [
      "Face the light source (a window or lamp behind your laptop).",
      "Leave a small margin above your head — not half the screen.",
      "Speak at your normal pace and check the mic meter hits the middle, never the top edge.",
    ],
  },
};
