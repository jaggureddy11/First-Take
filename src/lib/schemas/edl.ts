import { z } from "zod";
import { AspectRatioSchema } from "@/lib/framing";
import { CtaKindSchema } from "@/lib/schemas/brand";

export const EdlIntensitySchema = z.enum(["clean", "lively", "punchy"]);
export type EdlIntensity = z.infer<typeof EdlIntensitySchema>;

export const CaptionStyleIdSchema = z.enum([
  "clean",
  "pill",
  "tiktok_box",
  "bold_pop",
  "yellow_punch",
  "red_editorial",
  "comic_stroke",
  "lyric_fade",
  "bold",
  "boxed",
  "minimal",
]);
export type CaptionStyleId = z.infer<typeof CaptionStyleIdSchema>;

export const GraphicTemplateIdSchema = z.enum([
  "title",
  "lower_third",
  "keyword",
  "numbered_list",
  "step",
  "comparison",
  "quote",
  "stat",
  "chapter",
  "progress_bar",
  "screen_callout",
  "end_card",
]);
export type GraphicTemplateId = z.infer<typeof GraphicTemplateIdSchema>;

export const EdlSegmentSchema = z
  .object({
    id: z.string().min(1),
    sourceId: z.enum(["cam", "screen", "composite"]).default("cam"),
    from: z.number().min(0),
    to: z.number().min(0),
    enabled: z.boolean().default(true),
    reason: z.string().max(160).optional(),
    kind: z
      .enum(["speech", "pause", "filler", "repeat", "manual", "hook"])
      .optional(),
  })
  .refine((seg) => seg.to > seg.from, {
    message: "Segment end time must be greater than start time.",
  });
export type EdlSegment = z.infer<typeof EdlSegmentSchema>;

export const WordAnchorSchema = z.object({
  kind: z.literal("words"),
  sourceWordIds: z.array(z.string().min(1)).min(1),
});

export const ProgramSpanAnchorSchema = z.object({
  kind: z.literal("program_span"),
  from: z.number().min(0),
  to: z.number().min(0),
});

export const EventAnchorSchema = z.discriminatedUnion("kind", [
  WordAnchorSchema,
  ProgramSpanAnchorSchema,
]);
export type EventAnchor = z.infer<typeof EventAnchorSchema>;

export const BaseEdlEventSchema = z.object({
  id: z.string().min(1),
  reason: z.string().min(1).max(200),
  enabled: z.boolean().default(true),
  source: z.enum(["ai", "manual", "preset"]).default("manual"),
});

export const ZoomEventSchema = BaseEdlEventSchema.extend({
  type: z.literal("zoom"),
  anchor: WordAnchorSchema,
  scale: z.number().min(1.02).max(1.4).default(1.12),
});

export const ReframeEventSchema = BaseEdlEventSchema.extend({
  type: z.literal("reframe"),
  anchor: WordAnchorSchema,
  cropOffsetX: z.number().min(0).max(1),
  cropOffsetY: z.number().min(0).max(1).default(0.5),
});

export const GraphicPropsSchema = z.object({
  title: z.string().max(120).optional(),
  subtitle: z.string().max(140).optional(),
  text: z.string().max(180).optional(),
  label: z.string().max(60).optional(),
  items: z.array(z.string().max(80)).max(6).optional(),
  stepNumber: z.number().int().min(1).max(99).optional(),
  leftTitle: z.string().max(60).optional(),
  leftBody: z.string().max(120).optional(),
  rightTitle: z.string().max(60).optional(),
  rightBody: z.string().max(120).optional(),
  value: z.string().max(32).optional(),
  attribution: z.string().max(80).optional(),
  x: z.number().min(0).max(1).optional(),
  y: z.number().min(0).max(1).optional(),
  scale: z.number().min(0.5).max(1.8).optional(),
});
export type GraphicProps = z.infer<typeof GraphicPropsSchema>;

export const GraphicEventSchema = BaseEdlEventSchema.extend({
  type: z.literal("graphic"),
  template: GraphicTemplateIdSchema,
  anchor: EventAnchorSchema,
  props: GraphicPropsSchema,
});

export const CaptionStyleEventSchema = BaseEdlEventSchema.extend({
  type: z.literal("caption_style"),
  anchor: EventAnchorSchema,
  styleId: CaptionStyleIdSchema,
});

export const CtaEventSchema = BaseEdlEventSchema.extend({
  type: z.literal("cta"),
  ctaKind: CtaKindSchema,
  label: z.string().max(40).optional(),
  anchor: EventAnchorSchema,
  positionX: z.number().min(0).max(1).default(0.5),
  positionY: z.number().min(0).max(1).default(0.82),
  scale: z.number().min(0.5).max(1.8).optional(),
});

export const MusicEventSchema = BaseEdlEventSchema.extend({
  type: z.literal("music"),
  anchor: ProgramSpanAnchorSchema,
  volume: z.number().min(0).max(1).default(0.18),
  duckUnderSpeech: z.boolean().default(true),
});

export const SoundEffectEventSchema = BaseEdlEventSchema.extend({
  type: z.literal("sound_effect"),
  anchor: EventAnchorSchema,
  sound: z.enum(["pop", "whoosh", "chime", "click"]).default("pop"),
  volume: z.number().min(0).max(1).default(0.45),
});

export const EdlEventSchema = z.discriminatedUnion("type", [
  ZoomEventSchema,
  ReframeEventSchema,
  GraphicEventSchema,
  CaptionStyleEventSchema,
  CtaEventSchema,
  MusicEventSchema,
  SoundEffectEventSchema,
]);
export type EdlEvent = z.infer<typeof EdlEventSchema>;

export const EdlChatMessageSchema = z.object({
  id: z.string().min(1),
  role: z.enum(["user", "assistant"]),
  text: z.string().min(1),
  createdAtIso: z.string().datetime(),
});
export type EdlChatMessage = z.infer<typeof EdlChatMessageSchema>;

export const EdlSchema = z.object({
  version: z.literal(1),
  ratio: AspectRatioSchema,
  intensity: EdlIntensitySchema.default("clean"),
  captionStyle: CaptionStyleIdSchema.default("clean"),
  burnCaptions: z.boolean().default(true),
  youtubeEndScreenSec: z.number().min(0).max(20).default(0),
  segments: z.array(EdlSegmentSchema),
  events: z.array(EdlEventSchema).default([]),
  chatHistory: z.array(EdlChatMessageSchema).default([]),
  updatedAtIso: z.string().datetime(),
});
export type Edl = z.infer<typeof EdlSchema>;
