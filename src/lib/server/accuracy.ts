import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { getDataRoot, writeJsonAtomic } from "@/lib/server/project-store";

const MAX_SAMPLES = 500;

export const CorrectionSampleSchema = z.object({
  id: z.string().min(1),
  language: z.string().min(1).max(32),
  original: z.string().min(1).max(200),
  corrected: z.string().min(1).max(200),
  createdAtIso: z.string(),
});
export type CorrectionSample = z.infer<typeof CorrectionSampleSchema>;

const AccuracyStoreSchema = z.object({
  consent: z.boolean().default(false),
  samples: z.array(CorrectionSampleSchema).default([]),
});
export type AccuracyStore = z.infer<typeof AccuracyStoreSchema>;

function getAccuracyPath(userId: string): string {
  const safe = userId.replace(/[^a-zA-Z0-9_-]/g, "_");
  return path.join(getDataRoot(), "accuracy", `${safe}.json`);
}

export function readUserAccuracy(userId: string): AccuracyStore {
  const p = getAccuracyPath(userId);
  if (!fs.existsSync(p)) return { consent: false, samples: [] };
  try {
    const parsed = AccuracyStoreSchema.safeParse(JSON.parse(fs.readFileSync(p, "utf8")));
    return parsed.success ? parsed.data : { consent: false, samples: [] };
  } catch {
    return { consent: false, samples: [] };
  }
}

function saveUserAccuracy(userId: string, store: AccuracyStore): void {
  const p = getAccuracyPath(userId);
  writeJsonAtomic(p, store);
  try {
    fs.chmodSync(p, 0o600);
  } catch {
    // Non-fatal on filesystems without POSIX chmod.
  }
}

export function setAccuracyConsent(userId: string, consent: boolean): AccuracyStore {
  const cur = readUserAccuracy(userId);
  const next = { ...cur, consent };
  saveUserAccuracy(userId, next);
  return next;
}

export function clearUserAccuracy(userId: string): AccuracyStore {
  const cur = readUserAccuracy(userId);
  const next: AccuracyStore = { consent: cur.consent, samples: [] };
  saveUserAccuracy(userId, next);
  return next;
}

export function recordCaptionCorrection(
  userId: string,
  input: { language: string; original: string; corrected: string },
): { saved: boolean; store: AccuracyStore } {
  const cur = readUserAccuracy(userId);
  if (!cur.consent) {
    return { saved: false, store: cur };
  }
  const orig = input.original.trim();
  const corr = input.corrected.trim();
  if (!orig || !corr || normalizeWords(orig).join(" ") === normalizeWords(corr).join(" ")) {
    return { saved: false, store: cur };
  }
  const sample: CorrectionSample = {
    id: `cor-${crypto.randomBytes(4).toString("hex")}`,
    language: input.language.trim() || "auto",
    original: orig.slice(0, 200),
    corrected: corr.slice(0, 200),
    createdAtIso: new Date().toISOString(),
  };
  const next: AccuracyStore = {
    consent: true,
    samples: [sample, ...cur.samples].slice(0, MAX_SAMPLES),
  };
  saveUserAccuracy(userId, next);
  return { saved: true, store: next };
}

function normalizeWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
}

function wordEditDistance(a: string[], b: string[]): number {
  const dp: number[][] = Array.from({ length: a.length + 1 }, () =>
    new Array<number>(b.length + 1).fill(0),
  );
  for (let i = 0; i <= a.length; i++) dp[i]![0] = i;
  for (let j = 0; j <= b.length; j++) dp[0]![j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i]![j] = Math.min(
        dp[i - 1]![j]! + 1,
        dp[i]![j - 1]! + 1,
        dp[i - 1]![j - 1]! + cost,
      );
    }
  }
  return dp[a.length]![b.length]!;
}

export interface LanguageAccuracyStat {
  language: string;
  corrections: number;
  correctedWords: number;
  wordEdits: number;
  werPct: number;
}

export interface DictionarySuggestion {
  from: string;
  to: string;
  count: number;
}

export function computeAccuracySummary(
  samples: readonly CorrectionSample[],
  existingDict: Record<string, string>,
): {
  totalSamples: number;
  byLanguage: LanguageAccuracyStat[];
  suggestions: DictionarySuggestion[];
} {
  const langMap = new Map<string, { corrections: number; correctedWords: number; wordEdits: number }>();
  const pairCounts = new Map<string, { from: string; to: string; count: number }>();

  const existingLower = new Set(Object.keys(existingDict).map((k) => k.toLowerCase()));

  for (const s of samples) {
    const origW = normalizeWords(s.original);
    const corrW = normalizeWords(s.corrected);
    if (corrW.length === 0) continue;
    const edits = wordEditDistance(origW, corrW);
    const cur = langMap.get(s.language) ?? { corrections: 0, correctedWords: 0, wordEdits: 0 };
    cur.corrections += 1;
    cur.correctedWords += corrW.length;
    cur.wordEdits += edits;
    langMap.set(s.language, cur);

    const kFrom = s.original.trim();
    const kTo = s.corrected.trim();
    if (kFrom && kTo && origW.length <= 3 && corrW.length <= 3) {
      const key = `${kFrom.toLowerCase()}→${kTo.toLowerCase()}`;
      const existing = pairCounts.get(key);
      if (existing) existing.count += 1;
      else pairCounts.set(key, { from: kFrom, to: kTo, count: 1 });
    }
  }

  const byLanguage: LanguageAccuracyStat[] = Array.from(langMap.entries())
    .map(([language, st]) => ({
      language,
      corrections: st.corrections,
      correctedWords: st.correctedWords,
      wordEdits: st.wordEdits,
      werPct: Number(((st.wordEdits / Math.max(1, st.correctedWords)) * 100).toFixed(1)),
    }))
    .sort((a, b) => b.corrections - a.corrections);

  const suggestions: DictionarySuggestion[] = Array.from(pairCounts.values())
    .filter((p) => p.count >= 2 && !existingLower.has(p.from.toLowerCase()))
    .sort((a, b) => b.count - a.count)
    .slice(0, 20);

  return { totalSamples: samples.length, byLanguage, suggestions };
}
