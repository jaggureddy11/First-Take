/**
 * Pure ISOBMFF (MP4 / fMP4) top-level box scanner for crash recovery.
 *
 * When a browser tab crashes mid-recording while appending fragmented MP4
 * segments (`moof` + `mdat`), the tail of the file may contain an incomplete
 * `moof` or `mdat` box (or a `moof` without its matching `mdat`).
 * Truncating cleanly to `safeEndOffset` yields a valid, playable fMP4.
 */

export interface Mp4BoxSummary {
  type: string;
  offset: number;
  size: number;
  complete: boolean;
}

export interface RecoveryScanResult {
  boxes: Mp4BoxSummary[];
  /** True only when valid `ftyp` and `moov` header boxes are complete. */
  hasValidInitSegment: boolean;
  /** Count of complete `moof` + `mdat` fragment pairs. */
  completeFragments: number;
  /** Exact byte offset to truncate the file to for safe playback. */
  safeEndOffset: number;
  /** Trailing incomplete/orphaned bytes that should be trimmed. */
  discardedTailBytes: number;
}

function readAscii4(view: DataView, offset: number): string {
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3),
  );
}

/**
 * Scan top-level ISOBMFF boxes in `bytes` and compute the safe truncation offset.
 */
export function scanFragmentedMp4(bytes: Uint8Array): RecoveryScanResult {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const boxes: Mp4BoxSummary[] = [];
  let offset = 0;

  while (offset + 8 <= bytes.byteLength) {
    const size32 = view.getUint32(offset, false);
    const type = readAscii4(view, offset + 4);
    let boxSize: number;

    if (size32 === 1) {
      // 64-bit largesize box
      if (offset + 16 > bytes.byteLength) {
        boxes.push({ type, offset, size: 0, complete: false });
        break;
      }
      const hi = view.getUint32(offset + 8, false);
      const lo = view.getUint32(offset + 12, false);
      boxSize = hi * 0x1_0000_0000 + lo;
      if (boxSize < 16) {
        boxes.push({ type, offset, size: 0, complete: false });
        break;
      }
    } else if (size32 === 0) {
      // Extends to EOF — cannot verify completeness after an abrupt crash
      boxes.push({ type, offset, size: bytes.byteLength - offset, complete: false });
      break;
    } else if (size32 < 8) {
      boxes.push({ type, offset, size: size32, complete: false });
      break;
    } else {
      boxSize = size32;
    }

    const complete = offset + boxSize <= bytes.byteLength;
    boxes.push({ type, offset, size: boxSize, complete });
    if (!complete) break;
    offset += boxSize;
  }

  let hasFtyp = false;
  let hasMoov = false;
  let safeEndOffset = 0;
  let completeFragments = 0;
  let pendingMoofEnd: number | null = null;

  for (const box of boxes) {
    if (!box.complete) break;
    if (box.type === "ftyp") {
      hasFtyp = true;
      safeEndOffset = box.offset + box.size;
    } else if (box.type === "moov") {
      hasMoov = true;
      safeEndOffset = box.offset + box.size;
    } else if (box.type === "moof") {
      // Wait for its paired `mdat` before advancing safeEndOffset.
      pendingMoofEnd = box.offset + box.size;
    } else if (box.type === "mdat" && pendingMoofEnd !== null) {
      completeFragments += 1;
      safeEndOffset = box.offset + box.size;
      pendingMoofEnd = null;
    } else if (box.type === "mfra" && pendingMoofEnd === null) {
      safeEndOffset = box.offset + box.size;
    }
  }

  const hasValidInitSegment = hasFtyp && hasMoov;
  if (!hasValidInitSegment) {
    safeEndOffset = 0;
  }

  return {
    boxes,
    hasValidInitSegment,
    completeFragments,
    safeEndOffset,
    discardedTailBytes: Math.max(0, bytes.byteLength - safeEndOffset),
  };
}
