"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { BrandWordmark } from "@/components/brand-wordmark";
import { RATIO_OPTIONS, type AspectRatio } from "@/lib/framing";
import { FORMAT_GUIDANCE, type Project, type ProjectFormat } from "@/lib/schemas/project";

export default function StartPage() {
  const router = useRouter();
  const [format, setFormat] = useState<ProjectFormat>("reel");
  const [ratio, setRatio] = useState<AspectRatio>("9:16");
  const [title, setTitle] = useState("");
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectFormat = (next: ProjectFormat) => {
    setFormat(next);
    setRatio(FORMAT_GUIDANCE[next].defaultRatio);
  };

  const handleCreate = async (destination: "plan" | "record") => {
    setCreating(true);
    setError(null);
    try {
      const res = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          format,
          aspectRatio: ratio,
          ...(title.trim() ? { title: title.trim() } : {}),
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || "Could not create project");
      }
      const { project } = (await res.json()) as { project: Project };
      router.push(`/projects/${project.id}/${destination}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create project.");
      setCreating(false);
    }
  };

  const info = FORMAT_GUIDANCE[format];

  return (
    <div className="min-h-screen bg-[var(--bg-light)] text-[var(--text-light)]">
      <header className="border-b border-[var(--line-light)] bg-[var(--surface-light)]">
        <div className="mx-auto flex h-14 max-w-4xl items-center justify-between px-6">
          <Link href="/" className="inline-flex items-center hover:opacity-85 transition-opacity">
            <BrandWordmark theme="light" size="md" />
          </Link>
          <Link href="/" className="text-xs text-[var(--muted-light)] hover:underline">
            Back to projects
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-6 py-10 space-y-8">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">What are you making?</h1>
          <p className="mt-1 text-sm text-[var(--muted-light)]">
            You can switch ratios later without re-recording.
          </p>
        </div>

        {/* Distinct horizontal format rows with proportional frame silhouettes */}
        <div className="space-y-3" role="radiogroup" aria-label="Video format">
          {(["reel", "youtube"] as const).map((id) => {
            const g = FORMAT_GUIDANCE[id];
            const active = format === id;
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => selectFormat(id)}
                className={`flex w-full items-center gap-6 rounded border px-6 py-5 text-left transition-colors ${
                  active
                    ? "border-[var(--text-light)] bg-[var(--surface-light)]"
                    : "border-[var(--line-light)] bg-[var(--surface-light)]/70 hover:bg-[var(--surface-light)]"
                }`}
              >
                <div className="flex w-20 shrink-0 items-center justify-center">
                  <div
                    aria-hidden="true"
                    className={`rounded border-2 ${
                      active ? "border-[var(--text-light)] bg-[var(--bg-light)]" : "border-[var(--line-light)]"
                    } ${id === "reel" ? "h-16 w-9" : "h-11 w-20"}`}
                  />
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center gap-2.5">
                    <span className="text-base font-semibold">{g.title}</span>
                    <span className="rounded border border-[var(--line-light)] bg-[var(--bg-light)] px-2 py-0.5 text-xs text-[var(--muted-light)]">
                      {g.defaultRatio}
                    </span>
                  </div>
                  <p className="text-sm text-[var(--muted-light)]">{g.lengthAdvice}</p>
                  <p className="text-xs text-[var(--muted-light)]">
                    Safe zone: {g.safeZoneHint} · Export: {g.exportPreset}
                  </p>
                </div>
              </button>
            );
          })}
        </div>

        {/* Title & optional ratio selector */}
        <div className="grid gap-6 rounded border border-[var(--line-light)] bg-[var(--surface-light)] p-6 md:grid-cols-2">
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-[var(--muted-light)]">Project title (optional)</span>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={format === "reel" ? "3 mistakes in morning coffee" : "How I set up my desk mic"}
              className="w-full rounded border border-[var(--line-light)] bg-[var(--bg-light)] px-3 py-2 text-sm"
            />
          </label>

          <div className="space-y-1.5">
            <span className="text-xs font-medium text-[var(--muted-light)]">Aspect ratio</span>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Aspect ratio">
              {RATIO_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={ratio === opt.id}
                  onClick={() => setRatio(opt.id)}
                  className={`rounded border px-3 py-2 text-xs font-medium ${
                    ratio === opt.id
                      ? "border-[var(--text-light)] bg-[var(--text-light)] text-[var(--surface-light)]"
                      : "border-[var(--line-light)] bg-[var(--bg-light)] text-[var(--text-light)]"
                  }`}
                >
                  {opt.shortLabel}
                </button>
              ))}
            </div>
          </div>
        </div>

        {error && (
          <p className="rounded border border-[var(--line-light)] bg-[var(--surface-light)] px-4 py-2 text-sm">
            {error}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-4">
          <button
            type="button"
            disabled={creating}
            onClick={() => void handleCreate("plan")}
            className="rounded bg-[var(--text-light)] px-5 py-2.5 text-sm font-medium text-[var(--surface-light)] hover:opacity-90 disabled:opacity-50"
          >
            {creating ? "Creating…" : "Continue to Plan"}
          </button>
          <button
            type="button"
            disabled={creating}
            onClick={() => void handleCreate("record")}
            className="text-sm text-[var(--muted-light)] underline hover:text-[var(--text-light)] disabled:opacity-50"
          >
            Skip planning and open camera
          </button>
          <span className="text-xs text-[var(--muted-light)] ml-auto">{info.layoutHint}</span>
        </div>
      </main>
    </div>
  );
}
