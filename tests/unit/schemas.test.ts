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
