import type { TranscriptPause } from "@/lib/schemas/transcript";

export interface AudioChunkSpan {
  startSec: number;
  endSec: number;
  durationSec: number;
}

/**
 * Plans audio chunks <= maxChunkSec (28s for Sarvam's 30s sync REST limit),
 * preferring quiet acoustic silence midpoints inside [minChunkSec..maxChunkSec]
 * so words and acronyms are never sliced in half across chunk boundaries.
 */
export function planSilenceAwareChunks(
  totalDurationSec: number,
  silences: readonly TranscriptPause[],
  minChunkSec = 14,
  targetChunkSec = 24,
  maxChunkSec = 28,
): AudioChunkSpan[] {
  const total = Math.max(0.1, totalDurationSec);
  if (total <= maxChunkSec) {
    return [{ startSec: 0, endSec: Number(total.toFixed(3)), durationSec: Number(total.toFixed(3)) }];
  }

  const chunks: AudioChunkSpan[] = [];
  let cursor = 0;

  while (cursor < total - 0.05) {
    const remaining = total - cursor;
    if (remaining <= maxChunkSec) {
      chunks.push({
        startSec: Number(cursor.toFixed(3)),
        endSec: Number(total.toFixed(3)),
        durationSec: Number(remaining.toFixed(3)),
      });
      break;
    }

    const windowStart = cursor + minChunkSec;
    const windowEnd = cursor + maxChunkSec;
    const ideal = cursor + targetChunkSec;

    // Pick silence midpoint inside [windowStart..windowEnd] closest to ideal length.
    let bestSplit: number | null = null;
    let bestScore = Number.POSITIVE_INFINITY;
    for (const s of silences) {
      const mid = (s.startSec + s.endSec) / 2;
      if (mid >= windowStart && mid <= windowEnd) {
        // Favor silences closest to ideal chunk length, slightly rewarding longer pauses.
        const score = Math.abs(mid - ideal) - Math.min(2, s.durationSec) * 1.5;
        if (score < bestScore) {
          bestScore = score;
          bestSplit = mid;
        }
      }
    }

    const splitAt = bestSplit ?? Math.min(total, cursor + targetChunkSec);
    chunks.push({
      startSec: Number(cursor.toFixed(3)),
      endSec: Number(splitAt.toFixed(3)),
      durationSec: Number((splitAt - cursor).toFixed(3)),
    });
    cursor = splitAt;
  }

  return chunks;
}
