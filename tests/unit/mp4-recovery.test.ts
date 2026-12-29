import { describe, expect, it } from "vitest";
import { scanFragmentedMp4 } from "@/lib/mp4-recovery";

function makeBox(type: string, payloadBytes: number): Uint8Array {
  const total = 8 + payloadBytes;
  const buf = new Uint8Array(total);
  const view = new DataView(buf.buffer);
  view.setUint32(0, total, false);
  for (let i = 0; i < 4; i++) {
    buf[4 + i] = type.charCodeAt(i);
  }
  return buf;
}

function concat(...arrays: Uint8Array[]): Uint8Array {
  const len = arrays.reduce((s, a) => s + a.byteLength, 0);
  const out = new Uint8Array(len);
  let off = 0;
  for (const a of arrays) {
    out.set(a, off);
    off += a.byteLength;
  }
  return out;
}

describe("scanFragmentedMp4", () => {
  it("recognizes valid init segment + complete moof/mdat fragments", () => {
    const file = concat(
      makeBox("ftyp", 16),
      makeBox("moov", 40),
      makeBox("moof", 20),
      makeBox("mdat", 100),
      makeBox("moof", 20),
      makeBox("mdat", 120),
    );
    const res = scanFragmentedMp4(file);
    expect(res.hasValidInitSegment).toBe(true);
    expect(res.completeFragments).toBe(2);
    expect(res.safeEndOffset).toBe(file.byteLength);
    expect(res.discardedTailBytes).toBe(0);
  });

  it("trims a truncated trailing mdat box and its orphaned moof", () => {
    const good = concat(
      makeBox("ftyp", 16),
      makeBox("moov", 40),
      makeBox("moof", 20),
      makeBox("mdat", 100),
    );
    const brokenTail = concat(
      makeBox("moof", 20),
      makeBox("mdat", 200).subarray(0, 65),
    );
    const crashed = concat(good, brokenTail);
    const res = scanFragmentedMp4(crashed);
    expect(res.hasValidInitSegment).toBe(true);
    expect(res.completeFragments).toBe(1);
    expect(res.safeEndOffset).toBe(good.byteLength);
    expect(res.discardedTailBytes).toBe(brokenTail.byteLength);
  });

  it("trims an orphaned complete moof without mdat", () => {
    const good = concat(
      makeBox("ftyp", 16),
      makeBox("moov", 40),
      makeBox("moof", 20),
      makeBox("mdat", 80),
    );
    const orphanMoof = makeBox("moof", 20);
    const res = scanFragmentedMp4(concat(good, orphanMoof));
    expect(res.completeFragments).toBe(1);
    expect(res.safeEndOffset).toBe(good.byteLength);
    expect(res.discardedTailBytes).toBe(orphanMoof.byteLength);
  });

  it("rejects files missing init moov", () => {
    const file = concat(makeBox("ftyp", 16), makeBox("moof", 20), makeBox("mdat", 40));
    const res = scanFragmentedMp4(file);
    expect(res.hasValidInitSegment).toBe(false);
    expect(res.safeEndOffset).toBe(0);
    expect(res.discardedTailBytes).toBe(file.byteLength);
  });
});
