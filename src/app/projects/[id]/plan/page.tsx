"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { StudioHeader } from "@/components/studio-header";
import type { KeyPoint } from "@/lib/schemas/notes";
import { FORMAT_GUIDANCE, type Project } from "@/lib/schemas/project";

export default function PlanPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [project, setProject] = useState<Project | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [topic, setTopic] = useState("");
  const [scriptText, setScriptText] = useState("");
  const [keyPoints, setKeyPoints] = useState<KeyPoint[]>([]);
  const [newPoint, setNewPoint] = useState("");
  const [outline, setOutline] = useState<string[]>([]);
  const [hooks, setHooks] = useState<string[]>([]);
  const [selectedHookIndex, setSelectedHookIndex] = useState<number | null>(null);
  const [ctaSuggestion, setCtaSuggestion] = useState("");

  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [savedNote, setSavedNote] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/projects/${id}`, { cache: "no-store" });
      if (!res.ok) throw new Error("Project not found");
      const data = (await res.json()) as { project: Project };
      setProject(data.project);
      setTopic(data.project.plan.topic);
      setScriptText(data.project.plan.scriptText);
      setKeyPoints(data.project.plan.keyPoints);
      setOutline(data.project.plan.outline);
      setHooks(data.project.plan.hooks);
      setSelectedHookIndex(data.project.plan.selectedHookIndex);
      setCtaSuggestion(data.project.plan.ctaSuggestion);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load project");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const [saving, setSaving] = useState(false);

  const persistPlan = async (status?: Project["status"]) => {
    setSaving(true);
    setSavedNote(false);
    try {
      const res = await fetch(`/api/projects/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(status ? { status } : {}),
          plan: {
            topic,
            scriptText,
            keyPoints,
            outline,
            hooks,
            selectedHookIndex,
            ctaSuggestion,
          },
        }),
      });
      if (!res.ok) throw new Error("Could not save plan");
      const data = (await res.json()) as { project: Project };
      setProject(data.project);
      setSavedNote(true);
    } finally {
      setSaving(false);
    }
  };

  const handleGenerate = async () => {
    if (topic.trim().length < 3) {
      setAiError("Write a short topic first (at least a few words).");
      return;
    }
    setAiBusy(true);
    setAiError(null);
    try {
      const res = await fetch(`/api/projects/${id}/plan`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ topic: topic.trim(), existingScript: scriptText || undefined }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string; project?: Project };
      if (!res.ok || !body.project) {
        throw new Error(body.error || "Local model unavailable");
      }
      setOutline(body.project.plan.outline);
      setHooks(body.project.plan.hooks);
      setCtaSuggestion(body.project.plan.ctaSuggestion);
      setProject(body.project);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : "Could not reach local Ollama model.");
    } finally {
      setAiBusy(false);
    }
  };

  const addPoint = () => {
    const trimmed = newPoint.trim();
    if (!trimmed) return;
    setKeyPoints((prev) => [
      ...prev,
      { id: `kp-${Date.now()}-${prev.length}`, text: trimmed, checked: false },
    ]);
    setNewPoint("");
  };

  const useOutlineAsKeyPoints = () => {
    const hookText =
      selectedHookIndex !== null && hooks[selectedHookIndex] ? hooks[selectedHookIndex] : hooks[0];
    const items = [
      ...(hookText ? [`Hook: ${hookText}`] : []),
      ...outline,
      ...(ctaSuggestion ? [`Close: ${ctaSuggestion}`] : []),
    ];
    setKeyPoints(
      items.map((text, i) => ({ id: `kp-ai-${Date.now()}-${i}`, text, checked: false })),
    );
  };

  const handleContinue = async (dest: "setup" | "record") => {
    await persistPlan(project?.status === "draft" ? "planned" : undefined);
    router.push(`/projects/${id}/${dest}`);
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg-light)] text-sm text-[var(--muted-light)]">
        Loading project…
      </div>
    );
  }

  if (error || !project) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-[var(--bg-light)] text-[var(--text-light)]">
        <p className="text-sm">{error || "Project not found"}</p>
        <Link href="/" className="text-xs underline">
          Back to projects
        </Link>
      </div>
    );
  }

  const guidance = FORMAT_GUIDANCE[project.format];

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg-light)] text-[var(--text-light)]">
      <StudioHeader
        projectId={id}
        projectTitle={project.title}
        activeStep="plan"
        theme="light"
        rightSlot={
          <span className="text-xs text-[var(--muted-light)]">
            {saving ? "Saving…" : guidance.title}
          </span>
        }
      />

      <main className="mx-auto w-full max-w-5xl flex-1 px-6 py-8 space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Plan your take</h1>
            <p className="mt-1 text-sm text-[var(--muted-light)]">
              Everything you add here appears in the notes panel beside your camera. You can skip this step.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => void handleContinue("record")}
              className="text-xs text-[var(--muted-light)] underline hover:text-[var(--text-light)]"
            >
              Skip to camera
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleContinue("setup")}
              className="rounded bg-[var(--text-light)] px-4 py-2 text-sm font-medium text-[var(--surface-light)] hover:opacity-90 disabled:opacity-50"
            >
              Continue to Set up
            </button>
          </div>
        </div>

        <div className="grid gap-6 lg:grid-cols-2">
          {/* Left: Topic + Local AI Outline */}
          <section className="space-y-4 rounded border border-[var(--line-light)] bg-[var(--surface-light)] p-5">
            <div className="space-y-1.5">
              <label htmlFor="topic-input" className="text-xs font-medium text-[var(--muted-light)]">
                Topic (optional local AI helper)
              </label>
              <textarea
                id="topic-input"
                rows={3}
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                placeholder="What do you want to explain in this video?"
                className="w-full rounded border border-[var(--line-light)] bg-[var(--bg-light)] p-3 text-sm"
              />
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                disabled={aiBusy}
                onClick={() => void handleGenerate()}
                className="rounded border border-[var(--line-light)] bg-[var(--bg-light)] px-3.5 py-2 text-xs font-medium hover:border-[var(--text-light)] disabled:opacity-50"
              >
                {aiBusy ? "Drafting…" : "Draft outline & hooks"}
              </button>
              <span className="text-xs text-[var(--muted-light)] whitespace-nowrap">
                Runs offline on this Mac.
              </span>
            </div>

            {aiError && (
              <div className="rounded border border-[var(--line-light)] bg-[var(--bg-light)] p-3 text-xs text-[var(--muted-light)]">
                {aiError}
              </div>
            )}

            {hooks.length > 0 && (
              <div className="space-y-2 border-t border-[var(--line-light)] pt-4">
                <h2 className="text-xs font-semibold uppercase tracking-wide text-[var(--muted-light)]">
                  Opening hook options
                </h2>
                {hooks.map((h, i) => (
                  <label
                    key={i}
                    className={`flex cursor-pointer items-start gap-2 rounded border p-2.5 text-sm ${
                      selectedHookIndex === i
                        ? "border-[var(--text-light)] bg-[var(--bg-light)]"
                        : "border-[var(--line-light)]"
                    }`}
                  >
                    <input
                      type="radio"
                      name="hook-option"
                      checked={selectedHookIndex === i}
                      onChange={() => setSelectedHookIndex(i)}
                      className="mt-1"
                    />
                    <span>{h}</span>
                  </label>
                ))}
              </div>
            )}

            {outline.length > 0 && (
              <div className="space-y-2 border-t border-[var(--line-light)] pt-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-semibold uppercase tracking-wide text-[var(--muted-light)]">
                    Outline
                  </h2>
                  <button
                    type="button"
                    onClick={useOutlineAsKeyPoints}
                    className="text-xs font-medium underline"
                  >
                    Copy to key points
                  </button>
                </div>
                <ul className="space-y-1 text-sm">
                  {outline.map((item, i) => (
                    <li key={i} className="flex gap-2">
                      <span className="text-[var(--muted-light)] tabular-nums">{i + 1}.</span>
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
                {ctaSuggestion && (
                  <p className="pt-1 text-xs text-[var(--muted-light)]">
                    Suggested close: {ctaSuggestion}
                  </p>
                )}
              </div>
            )}
          </section>

          {/* Right: Key points & Script sent to Record notepad */}
          <section className="space-y-4 rounded border border-[var(--line-light)] bg-[var(--surface-light)] p-5">
            <div className="space-y-2">
              <h2 className="text-xs font-semibold uppercase tracking-wide text-[var(--muted-light)]">
                Key points (shown beside camera)
              </h2>
              {keyPoints.length === 0 ? (
                <p className="rounded border border-dashed border-[var(--line-light)] p-3 text-xs text-[var(--muted-light)]">
                  No key points yet. Add short bullets you can tick off while recording.
                </p>
              ) : (
                <ul className="space-y-1.5">
                  {keyPoints.map((kp) => (
                    <li
                      key={kp.id}
                      className="flex items-center justify-between gap-2 rounded border border-[var(--line-light)] bg-[var(--bg-light)] px-3 py-1.5 text-sm"
                    >
                      <span className="min-w-0 flex-1">{kp.text}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setKeyPoints((prev) => prev.filter((item) => item.id !== kp.id))
                        }
                        className="text-xs text-[var(--muted-light)] hover:text-[var(--text-light)]"
                      >
                        Remove
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  addPoint();
                }}
                className="flex gap-2"
              >
                <input
                  type="text"
                  value={newPoint}
                  onChange={(e) => setNewPoint(e.target.value)}
                  placeholder="Add a key point…"
                  className="flex-1 rounded border border-[var(--line-light)] bg-[var(--bg-light)] px-3 py-2 text-sm"
                />
                <button
                  type="submit"
                  className="rounded border border-[var(--line-light)] px-3 py-2 text-xs font-medium hover:border-[var(--text-light)]"
                >
                  Add
                </button>
              </form>
            </div>

            <div className="space-y-1.5 border-t border-[var(--line-light)] pt-4">
              <label htmlFor="script-input" className="text-xs font-semibold uppercase tracking-wide text-[var(--muted-light)]">
                Full script (optional)
              </label>
              <textarea
                id="script-input"
                rows={7}
                value={scriptText}
                onChange={(e) => setScriptText(e.target.value)}
                placeholder="Paste or write your script here if you want to read from it during recording."
                className="w-full rounded border border-[var(--line-light)] bg-[var(--bg-light)] p-3 text-sm"
              />
            </div>

            <div className="flex items-center justify-end gap-3">
              {savedNote && <span className="text-xs text-[var(--muted-light)]">Saved.</span>}
              <button
                type="button"
                disabled={saving}
                onClick={() => void persistPlan("planned")}
                className="rounded border border-[var(--line-light)] px-3 py-1.5 text-xs font-medium hover:border-[var(--text-light)]"
              >
                Save notes
              </button>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
