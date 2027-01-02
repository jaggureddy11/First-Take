import { z } from "zod";

export const CaptionLanguageSchema = z.enum([
  "en",
  "hinglish",
  "tenglish",
  "hi",
  "kn",
  "te",
  "ta",
  "mixed",
  "auto",
]);
export type CaptionLanguage = z.infer<typeof CaptionLanguageSchema>;

export interface LanguageMeta {
  id: CaptionLanguage;
  label: string;
  whisperCode: string;
  testedOnRealClips: boolean;
  romanScript?: boolean;
  note: string;
}

export const LANGUAGE_OPTIONS: readonly LanguageMeta[] = [
  {
    id: "en",
    label: "English",
    whisperCode: "en",
    testedOnRealClips: true,
    romanScript: true,
    note: "Verified locally with whisper.cpp.",
  },
  {
    id: "hinglish",
    label: "Hinglish (Roman)",
    whisperCode: "en",
    testedOnRealClips: false,
    romanScript: true,
    note: "Uses Sarvam Saaras v4 translit when configured (fallback: local Hinglish Apex).",
  },
  {
    id: "tenglish",
    label: "Tenglish (Roman)",
    whisperCode: "te",
    testedOnRealClips: true,
    romanScript: true,
    note: "Uses Sarvam Saaras v4 translit (Roman Telugu + word timestamps) when SARVAM_API_KEY is set.",
  },
  {
    id: "hi",
    label: "Hindi (Devanagari)",
    whisperCode: "hi",
    testedOnRealClips: false,
    note: "Untested on real clips in this repo; uses Noto Sans Devanagari.",
  },
  {
    id: "te",
    label: "Telugu (Script)",
    whisperCode: "te",
    testedOnRealClips: false,
    note: "Tested on user's quiet take with audio normalization; uses Noto Sans Telugu.",
  },
  {
    id: "kn",
    label: "Kannada",
    whisperCode: "kn",
    testedOnRealClips: false,
    note: "Untested on real clips in this repo; uses Whisper timestamps + Noto Sans Kannada.",
  },
  {
    id: "ta",
    label: "Tamil",
    whisperCode: "ta",
    testedOnRealClips: false,
    note: "Untested on real clips in this repo; uses Noto Sans Tamil.",
  },
  {
    id: "mixed",
    label: "Code-mixed (auto)",
    whisperCode: "auto",
    testedOnRealClips: false,
    note: "Untested on real clips in this repo; multilingual auto-detect.",
  },
  {
    id: "auto",
    label: "Auto-detect",
    whisperCode: "auto",
    testedOnRealClips: false,
    note: "Let whisper.cpp detect the spoken language.",
  },
];

export const TranscriptWordSchema = z.object({
  id: z.string().min(1),
  text: z.string(),
  startSec: z.number().min(0),
  endSec: z.number().min(0),
  confidence: z.number().min(0).max(1).nullable().default(null),
  deleted: z.boolean().default(false),
  edited: z.boolean().default(false),
  kind: z.enum(["word", "filler"]).default("word"),
});
export type TranscriptWord = z.infer<typeof TranscriptWordSchema>;

export const TranscriptPauseSchema = z.object({
  id: z.string().min(1),
  startSec: z.number().min(0),
  endSec: z.number().min(0),
  durationSec: z.number().min(0),
});
export type TranscriptPause = z.infer<typeof TranscriptPauseSchema>;

export const TranscriptRepeatSchema = z.object({
  id: z.string().min(1),
  wordIds: z.array(z.string().min(1)).min(1),
  reason: z.string().min(1),
});
export type TranscriptRepeat = z.infer<typeof TranscriptRepeatSchema>;

export const AppliedDictionaryEntrySchema = z.object({
  from: z.string(),
  to: z.string(),
  count: z.number().int().min(1),
});
export type AppliedDictionaryEntry = z.infer<typeof AppliedDictionaryEntrySchema>;

export const TranscriptSchema = z.object({
  version: z.literal(1),
  language: CaptionLanguageSchema,
  detectedLanguage: z.string().nullable().default(null),
  customWords: z.array(z.string()).default([]),
  modelId: z.string().min(1),
  modelTier: z.enum(["draft", "accurate"]),
  elapsedMs: z.number().nonnegative(),
  audioDurationSec: z.number().nonnegative(),
  createdAtIso: z.string().datetime(),
  words: z.array(TranscriptWordSchema),
  pauses: z.array(TranscriptPauseSchema).default([]),
  repeats: z.array(TranscriptRepeatSchema).default([]),
  notice: z.string().nullable().optional(),
  appliedDictionary: z.array(AppliedDictionaryEntrySchema).optional(),
});
export type Transcript = z.infer<typeof TranscriptSchema>;
