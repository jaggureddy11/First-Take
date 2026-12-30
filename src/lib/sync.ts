/**
 * Pure timestamp normalization, audio-master drift accounting, and
 * honest resolution labeling utilities.
 *
 * Units: WebCodecs VideoFrame/AudioData timestamps are integer microseconds.
 */

export const DRIFT_PASS_THRESHOLD_MS = 100;
export const MAX_ALLOWED_SKEW_US = 40_000; // 40 ms (~1.2 frames at 30 fps)
export const AUDIO_GAP_SNAP_THRESHOLD_US = 25_000; // 25 ms dropped-audio burst threshold
const AUDIO_GAP_SNAP_MAX_US = 10_000_000; // Guard against bogus epoch resets

export interface ClockAnchor {
  videoOriginUs: number | null;
  audioOriginUs: number | null;
  lastAudioRawUs: number | null;
  /** Audio frames pushed so far, used as the rigid master timeline. */
  audioSampleCount: number;
  audioSampleRate: number;
  /** Last video timestamp emitted (microseconds, strictly monotonic). */
  lastVideoTsUs: number;
  frameDurationUs: number;
}

export function createClockAnchor(
  fps: number,
  audioSampleRate: number,
): ClockAnchor {
  const safeFps = fps > 0 ? fps : 30;
  const safeRate = audioSampleRate > 0 ? audioSampleRate : 48_000;
  return {
    videoOriginUs: null,
    audioOriginUs: null,
    lastAudioRawUs: null,
    audioSampleCount: 0,
    audioSampleRate: safeRate,
    lastVideoTsUs: -1,
    frameDurationUs: Math.round(1_000_000 / safeFps),
  };
}

/**
 * Normalize an incoming AudioData timestamp onto the rigid sample-count master
 * clock (starts at 0 µs and never drifts due to event-loop jitter).
 */
export function normalizeAudioTimestampUs(
  anchor: ClockAnchor,
  rawTimestampUs: number,
  numberOfFrames: number,
): { timestampUs: number; durationUs: number; gapFramesInserted: number } {
  const expectedUs = Math.round(
    (anchor.audioSampleCount * 1_000_000) / anchor.audioSampleRate,
  );
  if (anchor.audioOriginUs === null) {
    anchor.audioOriginUs = rawTimestampUs;
  } else if (
    anchor.lastAudioRawUs !== null &&
    rawTimestampUs < anchor.lastAudioRawUs - 500_000
  ) {
    // Browser reset the audio device timestamp epoch backward (e.g., startup
    // transition). Re-anchor the origin at the current cursor so subsequent
    // dropped bursts remain detectable without rewinding timestamps.
    anchor.audioOriginUs = rawTimestampUs - expectedUs;
  }
  anchor.lastAudioRawUs = rawTimestampUs;
  const relAudioUs = rawTimestampUs - anchor.audioOriginUs;
  const gapUs = relAudioUs - expectedUs;
  let gapFramesInserted = 0;

  // If the audio track genuinely dropped chunks (> 25 ms forward jump), advance
  // the sample cursor so Mediabunny pads exact silence instead of shifting audio
  // permanently ahead of video. Ignore tiny jitter and negative/huge epoch jumps.
  if (gapUs > AUDIO_GAP_SNAP_THRESHOLD_US && gapUs < AUDIO_GAP_SNAP_MAX_US) {
    const targetSampleCount = Math.round(
      (relAudioUs * anchor.audioSampleRate) / 1_000_000,
    );
    if (targetSampleCount > anchor.audioSampleCount) {
      gapFramesInserted = targetSampleCount - anchor.audioSampleCount;
      anchor.audioSampleCount = targetSampleCount;
    }
  }

  const timestampUs = Math.round(
    (anchor.audioSampleCount * 1_000_000) / anchor.audioSampleRate,
  );
  const nextSampleCount = anchor.audioSampleCount + numberOfFrames;
  const nextTsUs = Math.round(
    (nextSampleCount * 1_000_000) / anchor.audioSampleRate,
  );
  anchor.audioSampleCount = nextSampleCount;
  return {
    timestampUs,
    durationUs: Math.max(1, nextTsUs - timestampUs),
    gapFramesInserted,
  };
}

export interface VideoSyncDecision {
  action: "emit" | "drop";
  timestampUs: number;
  durationUs: number;
  skewUs: number;
}

/**
 * Normalize a VideoFrame timestamp relative to its first frame (T0), check
 * monotonic ordering, and compare against the audio master clock.
 *
 * Returns "drop" only when a frame is strictly out of order or lags far behind
 * the master clock after audio has already started.
 */
export function normalizeVideoTimestampUs(
  anchor: ClockAnchor,
  rawTimestampUs: number,
): VideoSyncDecision {
  if (anchor.videoOriginUs === null) {
    anchor.videoOriginUs = rawTimestampUs;
  }
  const relVideoUs = Math.max(0, Math.round(rawTimestampUs - anchor.videoOriginUs));
  const audioClockUs = Math.round(
    (anchor.audioSampleCount * 1_000_000) / anchor.audioSampleRate,
  );

  // If audio has started, track signed skew (positive = video ahead of audio).
  const skewUs = anchor.audioSampleCount > 0 ? relVideoUs - audioClockUs : 0;

  if (anchor.lastVideoTsUs >= 0 && relVideoUs <= anchor.lastVideoTsUs) {
    return {
      action: "drop",
      timestampUs: anchor.lastVideoTsUs,
      durationUs: anchor.frameDurationUs,
      skewUs,
    };
  }

  // Preserve true relative frame PTS so an encoder startup stall or bursty
  // capture never jumps lastVideoTsUs forward and triggers a frame-drop spiral.
  // Report signed skew against the audio master clock for live measurement.
  const emittedTsUs = relVideoUs;
  const durationUs =
    anchor.lastVideoTsUs >= 0
      ? Math.max(1, emittedTsUs - anchor.lastVideoTsUs)
      : anchor.frameDurationUs;

  anchor.lastVideoTsUs = emittedTsUs;
  return {
    action: "emit",
    timestampUs: emittedTsUs,
    durationUs,
    skewUs,
  };
}

export interface DriftStats {
  maxAbsDriftMs: number;
  slopeMsPerMin: number;
  passed: boolean;
}

/**
 * Compute max absolute A/V drift and linear drift slope (ms/min) across
 * matched visual/audio sync events (e.g., claps at 0:10, 5:00, 9:50).
 */
export function computeDriftStats(
  pairs: ReadonlyArray<{ videoSec: number; audioSec: number }>,
  thresholdMs: number = DRIFT_PASS_THRESHOLD_MS,
): DriftStats {
  if (pairs.length === 0) {
    throw new Error("At least one sync marker pair is required");
  }
  const points = pairs.map((p) => ({
    tMin: p.audioSec / 60,
    driftMs: (p.videoSec - p.audioSec) * 1000,
  }));
  const maxAbsDriftMs = Math.max(...points.map((p) => Math.abs(p.driftMs)));

  let slopeMsPerMin = 0;
  if (points.length >= 2) {
    const meanT = points.reduce((s, p) => s + p.tMin, 0) / points.length;
    const meanD = points.reduce((s, p) => s + p.driftMs, 0) / points.length;
    const num = points.reduce((s, p) => s + (p.tMin - meanT) * (p.driftMs - meanD), 0);
    const den = points.reduce((s, p) => s + (p.tMin - meanT) ** 2, 0);
    slopeMsPerMin = den > 0 ? num / den : 0;
  }

  return {
    maxAbsDriftMs: Number(maxAbsDriftMs.toFixed(2)),
    slopeMsPerMin: Number(slopeMsPerMin.toFixed(2)),
    passed: maxAbsDriftMs < thresholdMs,
  };
}

/**
 * Report the real resolution label strictly from captured dimensions.
 * Never labels upscaled or smaller video as 4K or 1080p HD.
 */
export function formatRealResolution(width: number, height: number): string {
  const shortSide = Math.min(width, height);
  const longSide = Math.max(width, height);
  if (longSide >= 3840 && shortSide >= 2160) return `${width}×${height} (4K)`;
  if (longSide >= 2560 && shortSide >= 1440) return `${width}×${height} (1440p)`;
  if (longSide >= 1920 && shortSide >= 1080) return `${width}×${height} (1080p HD)`;
  if (longSide >= 1280 && shortSide >= 720) return `${width}×${height} (720p HD)`;
  return `${width}×${height} (SD)`;
}

/** Format bytes into compact MB/GB readout. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}
