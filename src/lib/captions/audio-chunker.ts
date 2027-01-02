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

const NON_SPEECH_REGEX =
  /^(\[.*\]|\(.*\)|♪+|♫+|\*.*\*|(music|singing|applause|laughter|silence|noise|inaudible|foreign\s+language))$/i;

/**
 * Strips non-speech hallucination markers (e.g. "[music]", "(singing in foreign language)", "♪").
 * Returns kept speech tokens plus how many markers were stripped so callers can show an honest notice.
 */
export function filterNonSpeechWords<T extends { text: string }>(
  words: readonly T[],
): { kept: T[]; strippedCount: number } {
  const kept: T[] = [];
  let strippedCount = 0;
  let insideParen = false;
  let insideBracket = false;
  for (const w of words) {
    const t = w.text.trim();
    if (!t) continue;
    if (t.startsWith("(") && !t.endsWith(")")) {
      insideParen = true;
      strippedCount += 1;
      continue;
    }
    if (insideParen) {
      strippedCount += 1;
      if (t.endsWith(")")) insideParen = false;
      continue;
    }
    if (t.startsWith("[") && !t.endsWith("]")) {
      insideBracket = true;
      strippedCount += 1;
      continue;
    }
    if (insideBracket) {
      strippedCount += 1;
      if (t.endsWith("]")) insideBracket = false;
      continue;
    }
    if (NON_SPEECH_REGEX.test(t) || /^[♪♫\s.,!?-]+$/.test(t)) {
      strippedCount += 1;
      continue;
    }
    kept.push(w);
  }
  return { kept, strippedCount };
}

/**
 * Deduplicates echoed boundary words across chunk seams and enforces monotonic timestamps.
 */
export function dedupeChunkBoundaryWords<T extends { id: string; text: string; startSec: number; endSec: number }>(
  words: readonly T[],
  seamTimesSec: readonly number[],
): { words: T[]; dedupedCount: number } {
  const out: T[] = [];
  let dedupedCount = 0;
  const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

  for (const raw of words) {
    const prev = out[out.length - 1];
    if (prev) {
      const nearSeam = seamTimesSec.some(
        (seam) => Math.abs(raw.startSec - seam) <= 0.6 || Math.abs(prev.endSec - seam) <= 0.6,
      );
      const closeInTime = raw.startSec - prev.endSec <= 0.35;
      if (nearSeam && closeInTime && norm(raw.text) && norm(raw.text) === norm(prev.text)) {
        dedupedCount += 1;
        continue;
      }
      const startSec = Math.max(prev.startSec, Number(raw.startSec.toFixed(3)));
      const endSec = Math.max(startSec + 0.04, Number(raw.endSec.toFixed(3)));
      out.push({ ...raw, startSec, endSec });
    } else {
      const startSec = Math.max(0, Number(raw.startSec.toFixed(3)));
      const endSec = Math.max(startSec + 0.04, Number(raw.endSec.toFixed(3)));
      out.push({ ...raw, startSec, endSec });
    }
  }
  return { words: out, dedupedCount };
}
