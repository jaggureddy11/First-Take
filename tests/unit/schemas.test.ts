import { describe, expect, it } from "vitest";
import {
  BenchmarkReportSchema,
  RecordingSessionManifestSchema,
} from "@/lib/schemas/recording";

describe("recording schemas", () => {
  it("validates a well-formed manifest", () => {
    const parsed = RecordingSessionManifestSchema.parse({
      version: 1,
      sessionId: "take-001",
      pipeline: "webcodecs-mediabunny",
      status: "recording",
      createdAtIso: "2026-12-30T03:00:00.000Z",
      updatedAtIso: "2026-12-30T03:00:05.000Z",
      sequence: 5,
      file: {
        filename: "media.mp4",
        mimeType: "video/mp4",
        videoCodec: "avc",
        audioCodec: "opus",
        width: 1280,
        height: 720,
        frameRate: 30,
        sampleRate: 48_000,
        channels: 1,
      },
      flushedBytes: 1_048_576,
      flushedFragments: 5,
      durationMs: 5000,
      droppedFrames: 0,
      endReason: null,
      endedTrackKind: null,
      endedTrackLabel: null,
    });
    expect(parsed.version).toBe(1);
    expect(parsed.framing).toBeUndefined();
  });

  it("validates optional normalized framing and rejects pixel/out-of-range offsets", () => {
    const base = {
      version: 1 as const,
      sessionId: "take-002",
      pipeline: "webcodecs-mediabunny" as const,
      status: "finalized" as const,
      createdAtIso: "2026-12-30T03:00:00.000Z",
      updatedAtIso: "2026-12-30T03:01:00.000Z",
      sequence: 60,
      file: {
        filename: "media.mp4",
        mimeType: "video/mp4",
        videoCodec: "avc",
        audioCodec: "aac",
        width: 1280,
        height: 720,
        frameRate: 30,
        sampleRate: 48_000,
        channels: 1,
      },
      flushedBytes: 1_048_576,
      flushedFragments: 60,
      durationMs: 60_000,
      droppedFrames: 0,
      endReason: "user_stopped" as const,
      endedTrackKind: null,
      endedTrackLabel: null,
    };
    const valid = RecordingSessionManifestSchema.parse({
      ...base,
      framing: {
        aspectRatio: "9:16",
        cropOffsetX: 0.35,
        cropOffsetY: 0.5,
        rotationDeg: 90,
      },
    });
    expect(valid.framing?.aspectRatio).toBe("9:16");
    expect(valid.framing?.rotationDeg).toBe(90);

    const invalid = RecordingSessionManifestSchema.safeParse({
      ...base,
      framing: {
        aspectRatio: "9:16",
        cropOffsetX: 405, // pixels rejected — must be 0..1 normalized
        cropOffsetY: 0.5,
        rotationDeg: 0,
      },
    });
    expect(invalid.success).toBe(false);
  });

  it("rejects corrupt or invalid manifest payloads", () => {
    const res = RecordingSessionManifestSchema.safeParse({
      version: 2,
      sessionId: "",
      pipeline: "unknown",
    });
    expect(res.success).toBe(false);
  });

  it("enforces literal 'not measured' GPU field on Intel Mac reports", () => {
    const bad = BenchmarkReportSchema.safeParse({
      measuredAtIso: "2026-12-30T03:00:00.000Z",
      hardware: "Intel Core i7-1068NG7, 32 GB RAM",
      gpuMetrics: "12 ms/frame",
      pipeline: "webcodecs-mediabunny",
      durationSec: 600,
      actualWidth: 1280,
      actualHeight: 720,
      actualFrameRate: 30,
      droppedFrames: 0,
      videoCodec: "avc",
      audioCodec: "aac",
      containerFormat: "mov,mp4",
      fileBytes: 1000,
      hasContainerDuration: true,
      decodeErrorCount: 0,
      driftMarkers: [],
      maxAbsDriftMs: 12,
      driftSlopeMsPerMin: 1.1,
      passedDriftThreshold: true,
    });
    expect(bad.success).toBe(false);
  });
});
