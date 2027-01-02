"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { BrandWordmark } from "@/components/brand-wordmark";
import { LANGUAGE_OPTIONS } from "@/lib/schemas/transcript";

interface LangStat {
  language: string;
  corrections: number;
  correctedWords: number;
  wordEdits: number;
  werPct: number;
}

interface Suggestion {
  from: string;
  to: string;
  count: number;
}

function langLabel(code: string): string {
  return LANGUAGE_OPTIONS.find((l) => l.id === code)?.label ?? code;
}

export default function AccuracyPage() {
  const [loading, setLoading] = useState(true);
  const [consent, setConsent] = useState(false);
  const [totalSamples, setTotalSamples] = useState(0);
  const [byLanguage, setByLanguage] = useState<LangStat[]>([]);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/accuracy", { cache: "no-store" });
      if (res.status === 401) {
        window.location.href = "/login";
        return;
      }
      if (!res.ok) throw new Error("Could not load caption accuracy stats.");
      const data = (await res.json()) as {
        consent: boolean;
        totalSamples: number;
        byLanguage: LangStat[];
        suggestions: Suggestion[];
      };
      setConsent(data.consent);
      setTotalSamples(data.totalSamples);
      setByLanguage(data.byLanguage);
      setSuggestions(data.suggestions);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load accuracy page.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleConsent = async (next: boolean) => {
    setNotice(null);
    const res = await fetch("/api/accuracy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "consent", consent: next }),
    });
    if (res.ok) {
      setConsent(next);
      setNotice(
        next
          ? "Saved. Future caption fixes you make will be measured privately on your account."
          : "Turned off. New caption fixes will no longer be recorded.",
      );
    }
  };

  const addSuggestionToDict = async (s: Suggestion) => {
    const res = await fetch("/api/dictionary", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ from: s.from, to: s.to }),
    });
    if (res.ok) {
      setNotice(`Added "${s.from} → ${s.to}" to your saved replacements (it is never applied silently — turn on auto-apply in Edit when you want it).`);
      await load();
    }
  };

  const clearHistory = async () => {
    const res = await fetch("/api/accuracy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "clear" }),
    });
    if (res.ok) {
      setNotice("Cleared your private correction history.");
      await load();
    }
  };

  return (
    <div className="min-h-screen bg-[var(--bg-light)] text-[var(--text-light)]">
      <header className="border-b border-[var(--line-light)] bg-[var(--surface-light)]">
        <div className="mx-auto flex h-14 max-w-4xl items-center justify-between px-6">
          <Link href="/" className="inline-flex items-center hover:opacity-85">
            <BrandWordmark theme="light" size="md" />
          </Link>
          <Link href="/" className="text-xs text-[var(--muted-light)] hover:underline">
            Back to projects
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-4xl space-y-6 px-6 py-8">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight">Caption accuracy</h1>
          <p className="text-sm text-[var(--muted-light)]">
            Private to your account. Based on corrected words only — uncorrected words may still be wrong.
          </p>
        </div>

        {notice && (
          <div role="status" className="rounded border border-[var(--line-light)] bg-[var(--surface-light)] px-4 py-2.5 text-xs">
            {notice}
          </div>
        )}
        {error && (
          <div role="alert" className="rounded border border-[var(--line-light)] bg-[var(--surface-light)] px-4 py-2.5 text-xs">
            {error}
          </div>
        )}

        <section className="flex flex-wrap items-center justify-between gap-4 rounded border border-[var(--line-light)] bg-[var(--surface-light)] p-5">
          <label className="flex items-start gap-3 text-sm">
            <input
              type="checkbox"
              checked={consent}
              onChange={(e) => void toggleConsent(e.target.checked)}
              className="mt-1 accent-[var(--text-light)]"
            />
            <span>
              <span className="block font-medium">Save my caption corrections privately</span>
              <span className="block text-xs text-[var(--muted-light)]">
                Stores only the before/after words you manually fix, scoped to your account, so you can track accuracy over time.
              </span>
            </span>
          </label>
          {totalSamples > 0 && (
            <button
              type="button"
              onClick={() => void clearHistory()}
              className="rounded border border-[var(--line-light)] px-3 py-1.5 text-xs text-[var(--muted-light)] hover:text-[var(--text-light)]"
            >
              Clear history
            </button>
          )}
        </section>

        <section className="space-y-3 rounded border border-[var(--line-light)] bg-[var(--surface-light)] p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold">Word error rate by language</h2>
            <span className="text-xs text-[var(--muted-light)]">
              Based on corrected words only ({totalSamples} saved {totalSamples === 1 ? "fix" : "fixes"})
            </span>
          </div>

          {loading ? (
            <p className="text-xs text-[var(--muted-light)]">Loading…</p>
          ) : byLanguage.length === 0 ? (
            <p className="text-xs text-[var(--muted-light)]">
              No corrections logged yet. Turn on the toggle above and double-click words in Edit to fix them.
            </p>
          ) : (
            <table className="w-full border-collapse text-left text-xs">
              <thead className="border-b border-[var(--line-light)] text-[var(--muted-light)]">
                <tr>
                  <th className="py-2 font-medium">Language</th>
                  <th className="py-2 font-medium">Fixes</th>
                  <th className="py-2 font-medium">Corrected words</th>
                  <th className="py-2 font-medium text-right">WER (corrected only)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line-light)]">
                {byLanguage.map((row) => (
                  <tr key={row.language}>
                    <td className="py-2.5 font-medium">{langLabel(row.language)}</td>
                    <td className="py-2.5 tabular-nums">{row.corrections}</td>
                    <td className="py-2.5 tabular-nums">{row.correctedWords}</td>
                    <td className="py-2.5 text-right font-medium tabular-nums">{row.werPct}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section className="space-y-3 rounded border border-[var(--line-light)] bg-[var(--surface-light)] p-5">
          <div>
            <h2 className="text-sm font-semibold">Suggested saved replacements</h2>
            <p className="text-xs text-[var(--muted-light)]">
              Repeated fixes (seen 2+ times). Never applied silently — add only what you want remembered.
            </p>
          </div>
          {suggestions.length === 0 ? (
            <p className="text-xs text-[var(--muted-light)]">
              No repeated corrections waiting to be added yet.
            </p>
          ) : (
            <ul className="divide-y divide-[var(--line-light)] text-xs">
              {suggestions.map((s) => (
                <li key={`${s.from}->${s.to}`} className="flex items-center justify-between gap-4 py-2.5">
                  <span>
                    <span className="text-[var(--muted-light)]">{s.from}</span> →{" "}
                    <span className="font-medium">{s.to}</span>{" "}
                    <span className="text-[var(--muted-light)]">({s.count}×)</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => void addSuggestionToDict(s)}
                    className="rounded border border-[var(--line-light)] px-2.5 py-1 font-medium hover:border-[var(--text-light)]"
                  >
                    Add to dictionary
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
    </div>
  );
}
