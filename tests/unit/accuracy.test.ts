import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  clearUserAccuracy,
  computeAccuracySummary,
  readUserAccuracy,
  recordCaptionCorrection,
  setAccuracyConsent,
} from "@/lib/server/accuracy";

describe("LAUNCH §5 private per-user caption accuracy tracking", () => {
  let tmpRoot = "";
  let prevDataDir: string | undefined;

  beforeEach(() => {
    prevDataDir = process.env.FIRSTTAKE_DATA_DIR;
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "firsttake-acc-test-"));
    process.env.FIRSTTAKE_DATA_DIR = path.join(tmpRoot, "data");
  });

  afterEach(() => {
    if (prevDataDir === undefined) delete process.env.FIRSTTAKE_DATA_DIR;
    else process.env.FIRSTTAKE_DATA_DIR = prevDataDir;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("refuses to store corrections without explicit user consent and isolates per user", () => {
    const blocked = recordCaptionCorrection("usr-a", {
      language: "tenglish",
      original: "gunde",
      corrected: "undi",
    });
    expect(blocked.saved).toBe(false);
    expect(readUserAccuracy("usr-a").samples).toHaveLength(0);

    setAccuracyConsent("usr-a", true);
    expect(
      recordCaptionCorrection("usr-a", { language: "tenglish", original: "gunde", corrected: "undi" }).saved,
    ).toBe(true);
    expect(
      recordCaptionCorrection("usr-a", { language: "tenglish", original: "gunde", corrected: "undi" }).saved,
    ).toBe(true);
    // Punctuation/case-only changes are ignored.
    expect(
      recordCaptionCorrection("usr-a", { language: "en", original: "Hello,", corrected: "hello" }).saved,
    ).toBe(false);

    // Another user sees nothing.
    expect(readUserAccuracy("usr-b").samples).toHaveLength(0);

    const summary = computeAccuracySummary(readUserAccuracy("usr-a").samples, {});
    expect(summary.totalSamples).toBe(2);
    expect(summary.byLanguage[0]).toEqual({
      language: "tenglish",
      corrections: 2,
      correctedWords: 2,
      wordEdits: 2,
      werPct: 100,
    });
    expect(summary.suggestions).toEqual([{ from: "gunde", to: "undi", count: 2 }]);

    // Already in user's dictionary -> not re-suggested.
    expect(computeAccuracySummary(readUserAccuracy("usr-a").samples, { gunde: "undi" }).suggestions).toEqual([]);

    clearUserAccuracy("usr-a");
    expect(readUserAccuracy("usr-a").samples).toHaveLength(0);
    expect(readUserAccuracy("usr-a").consent).toBe(true);
  });
});
