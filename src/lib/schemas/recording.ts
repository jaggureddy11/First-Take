import { z } from "zod";
import { FramingSchema } from "@/lib/framing";

export const PipelineIdSchema = z.enum(["webcodecs-mediabunny", "mediarecorder"]);
export type PipelineId = z.infer<typeof PipelineIdSchema>;

export const TrackEndReasonSchema = z.enum([
  "user_stopped",
  "track_ended_unexpectedly",
  "encoder_error",
  "storage_error",
  "crashed_or_unfinalized",
]);
export type TrackEndReason = z.infer<typeof TrackEndReasonSchema>;

export const SessionStatusSchema = z.enum([
  "recording",
  "finalized",
  "recovered",
  "interrupted",
]);
export type SessionStatus = z.infer<typeof SessionStatusSchema>;

export const MediaFileMetaSchema = z.object({
  filename: z.string().min(1),
  mimeType: z.string().min(1),
  videoCodec: z.string().min(1),
  audioCodec: z.string().nullable(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  frameRate: z.number().positive(),
  sampleRate: z.number().int().positive().nullable(),
  channels: z.number().int().positive().nullable(),
});
export type MediaFileMeta = z.infer<typeof MediaFileMetaSchema>;

export const RecordingSessionManifestSchema = z.object({
  version: z.literal(1),
  sessionId: z.string().min(1),
  pipeline: PipelineIdSchema,
  status: SessionStatusSchema,
  createdAtIso: z.string().datetime(),
  updatedAtIso: z.string().datetime(),
  sequence: z.number().int().nonnegative(),
  file: MediaFileMetaSchema,
  flushedBytes: z.number().int().nonnegative(),
  flushedFragments: z.number().int().nonnegative(),
  durationMs: z.number().nonnegative(),
  droppedFrames: z.number().int().nonnegative(),
  endReason: TrackEndReasonSchema.nullable(),
  endedTrackKind: z.enum(["video", "audio"]).nullable(),
  endedTrackLabel: z.string().nullable(),
  framing: FramingSchema.optional(),
});
export type RecordingSessionManifest = z.infer<typeof RecordingSessionManifestSchema>;

export const CaptureCapabilitiesSchema = z.object({
  secureContext: z.boolean(),
  getUserMedia: z.boolean(),
  webCodecs: z.boolean(),
  mediaStreamTrackProcessor: z.boolean(),
  aacEncoder: z.boolean(),
  opusEncoder: z.boolean(),
  avcEncoder: z.boolean(),
  mediaRecorder: z.boolean(),
  mediaRecorderMp4: z.boolean(),
  mediaRecorderWebmVp9Opus: z.boolean(),
  opfsSyncAccessHandle: z.boolean(),
  recommendedPipeline: PipelineIdSchema,
});
export type CaptureCapabilities = z.infer<typeof CaptureCapabilitiesSchema>;

export const DriftMarkerSchema = z.object({
  label: z.string().min(1),
  videoSec: z.number().nonnegative(),
  audioSec: z.number().nonnegative(),
  driftMs: z.number(),
});
export type DriftMarker = z.infer<typeof DriftMarkerSchema>;

export const BenchmarkReportSchema = z.object({
  measuredAtIso: z.string().datetime(),
  hardware: z.string().min(1),
  gpuMetrics: z.literal("not measured"),
  pipeline: PipelineIdSchema,
  durationSec: z.number().positive(),
  actualWidth: z.number().int().positive(),
  actualHeight: z.number().int().positive(),
  actualFrameRate: z.number().positive(),
  droppedFrames: z.number().int().nonnegative(),
  videoCodec: z.string().min(1),
  audioCodec: z.string().nullable(),
  containerFormat: z.string().min(1),
  fileBytes: z.number().int().nonnegative(),
  hasContainerDuration: z.boolean(),
  decodeErrorCount: z.number().int().nonnegative(),
  driftMarkers: z.array(DriftMarkerSchema),
  maxAbsDriftMs: z.number().nonnegative().nullable(),
  driftSlopeMsPerMin: z.number().nullable(),
  passedDriftThreshold: z.boolean().nullable(),
});
export type BenchmarkReport = z.infer<typeof BenchmarkReportSchema>;
