"use client";

import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { CompositionOverlay } from "@/components/composition-overlay";
import { StudioHeader } from "@/components/studio-header";
import { CTA_LABELS } from "@/lib/composition/templates";
import { EXPORT_TARGETS, RATIO_OPTIONS, type AspectRatio } from "@/lib/framing";
import type { BrandKit, CaptionFontId, CtaKind } from "@/lib/schemas/brand";
import type { Edl } from "@/lib/schemas/edl";
import type { Project } from "@/lib/schemas/project";

export default function BrandPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [project, setProject] = useState<Project | null>(null);
  const [brand, setBrand] = useState<BrandKit | null>(null);
  const [edl, setEdl] = useState<Edl | null>(null);
  const [previewRatio, setPreviewRatio] = useState<AspectRatio>("9:16");
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/projects/${id}`, { cache: "no-store" });
    if (!res.ok) return;
    const data = (await res.json()) as { project: Project; edl: Edl | null };
    setProject(data.project);
    setBrand(data.project.brand);
    setEdl(data.edl);
    setPreviewRatio(data.project.framing.aspectRatio);
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  const saveBrand = async (): Promise<boolean> => {
    if (!brand) return false;
    setSaving(true);
    setMsg(null);
    try {
      const res = await fetch(`/api/projects/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ brand }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        setMsg(body.error || "Could not save brand kit.");
        return false;
      }
      const data = (await res.json()) as { project: Project };
      setProject(data.project);
      if (edl) {
        const edlRes = await fetch(`/api/projects/${id}/edl`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(edl),
        });
        if (!edlRes.ok) {
          setMsg("Brand saved, but end-screen setting failed to save.");
          return false;
        }
      }
      setMsg("Saved.");
      return true;
    } catch {
      setMsg("Network error while saving brand kit.");
      return false;
    } finally {
      setSaving(false);
    }
  };

  const uploadAsset = async (slot: "logo" | "channelImage" | "musicTrack" | "sfxTrack", file: File) => {
    setMsg(null);
    const form = new FormData();
    form.set("slot", slot);
    form.set("file", file);
    form.set("licenseNote", "Uploaded by creator");
    const res = await fetch(`/api/projects/${id}/assets`, { method: "POST", body: form });
    const data = (await res.json().catch(() => ({}))) as { project?: Project; error?: string };
    if (!res.ok || !data.project) {
      setMsg(data.error || `Could not upload ${file.name}.`);
      return;
    }
    setProject(data.project);
    setBrand(data.project.brand);
    setMsg(`Uploaded ${file.name}.`);
  };

  const removeAsset = (slot: "logo" | "channelImage" | "musicTrack" | "sfxTrack") => {
    if (!brand) return;
    setBrand({ ...brand, [slot]: null });
  };

  if (!project || !brand) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg-light)] text-sm text-[var(--muted-light)]">
        Loading brand kit…
      </div>
    );
  }

  const dims = EXPORT_TARGETS[previewRatio];
  const dispW = previewRatio === "16:9" ? 416 : previewRatio === "1:1" ? 280 : 230;
  const dispH = Math.round((dispW * dims.height) / dims.width);

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg-light)] text-[var(--text-light)]">
      <StudioHeader
        projectId={id}
        projectTitle={project.title}
        activeStep="brand"
        theme="light"
        rightSlot={
            <button
              type="button"
              disabled={saving}
              onClick={() => void saveBrand().then((ok) => { if (ok) router.push(`/projects/${id}/export`); })}
              className="rounded bg-[var(--text-light)] px-3 py-1 text-xs font-medium text-[var(--surface-light)]"
            >
              Save &amp; export
            </button>
        }
      />

      <main className="mx-auto grid w-full max-w-6xl flex-1 gap-5 px-6 py-4 lg:grid-cols-[1fr_460px]">
        <section className="space-y-4 rounded border border-[var(--line-light)] bg-[var(--surface-light)] p-5">
          <div>
            <h1 className="text-xl font-semibold">Brand kit &amp; calls to action</h1>
            <p className="mt-1 text-xs text-[var(--muted-light)]">
              Reused across your projects. Buttons are original vector shapes — no copied platform logos.
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="text-xs text-[var(--muted-light)]">Channel name</span>
              <input
                type="text"
                value={brand.channelName}
                onChange={(e) => setBrand({ ...brand, channelName: e.target.value })}
                className="w-full rounded border border-[var(--line-light)] bg-[var(--bg-light)] px-3 py-2 text-sm"
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-[var(--muted-light)]">Handle</span>
              <input
                type="text"
                placeholder="@yourhandle"
                value={brand.handle}
                onChange={(e) => setBrand({ ...brand, handle: e.target.value })}
                className="w-full rounded border border-[var(--line-light)] bg-[var(--bg-light)] px-3 py-2 text-sm"
              />
            </label>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <label className="space-y-1">
              <span className="text-xs text-[var(--muted-light)]">Accent color</span>
              <input
                type="color"
                value={brand.accentColor}
                onChange={(e) => setBrand({ ...brand, accentColor: e.target.value })}
                className="h-9 w-full rounded border border-[var(--line-light)] bg-[var(--bg-light)] p-1"
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-[var(--muted-light)]">Text color</span>
              <input
                type="color"
                value={brand.primaryColor}
                onChange={(e) => setBrand({ ...brand, primaryColor: e.target.value })}
                className="h-9 w-full rounded border border-[var(--line-light)] bg-[var(--bg-light)] p-1"
              />
            </label>
            <label className="space-y-1">
              <span className="text-xs text-[var(--muted-light)]">Caption font</span>
              <select
                value={brand.captionFont}
                onChange={(e) => setBrand({ ...brand, captionFont: e.target.value as CaptionFontId })}
                className="w-full rounded border border-[var(--line-light)] bg-[var(--bg-light)] px-2 py-2 text-sm"
              >
                <option value="instrument-sans">Instrument Sans</option>
                <option value="system-sans">System Sans</option>
                <option value="system-serif">System Serif</option>
                <option value="system-mono">Monospace</option>
              </select>
            </label>
          </div>

          <div className="grid gap-4 sm:grid-cols-2 border-t border-[var(--line-light)] pt-4">
            <label className="space-y-1 text-xs">
              <span className="text-[var(--muted-light)]">Logo (PNG, JPG, WebP, GIF)</span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void uploadAsset("logo", f);
                }}
                className="block w-full text-xs"
              />
              {brand.logo && (
                <div className="flex items-center justify-between text-[var(--muted-light)]">
                  <span className="truncate">{brand.logo.originalName}</span>
                  <button type="button" onClick={() => removeAsset("logo")} className="underline ml-2">Remove</button>
                </div>
              )}
            </label>

            <label className="space-y-1 text-xs">
              <span className="text-[var(--muted-light)]">Channel image</span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void uploadAsset("channelImage", f);
                }}
                className="block w-full text-xs"
              />
              {brand.channelImage && (
                <div className="flex items-center justify-between text-[var(--muted-light)]">
                  <span className="truncate">{brand.channelImage.originalName}</span>
                  <button type="button" onClick={() => removeAsset("channelImage")} className="underline ml-2">Remove</button>
                </div>
              )}
            </label>

            <label className="space-y-1 text-xs">
              <span className="text-[var(--muted-light)]">Background music (your licensed file)</span>
              <input
                type="file"
                accept="audio/mpeg,audio/wav,audio/mp4,audio/ogg"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void uploadAsset("musicTrack", f);
                }}
                className="block w-full text-xs"
              />
              {brand.musicTrack && (
                <div className="flex items-center justify-between text-[var(--muted-light)]">
                  <span className="truncate">{brand.musicTrack.originalName}</span>
                  <button type="button" onClick={() => removeAsset("musicTrack")} className="underline ml-2">Remove</button>
                </div>
              )}
            </label>

            <label className="space-y-1 text-xs">
              <span className="text-[var(--muted-light)]">Music volume ({Math.round(brand.musicVolume * 100)}%)</span>
              <input
                type="range"
                min={0}
                max={0.6}
                step={0.02}
                value={brand.musicVolume}
                onChange={(e) => setBrand({ ...brand, musicVolume: Number(e.target.value) })}
                className="w-full accent-[var(--text-light)]"
              />
            </label>
          </div>

          <div className="space-y-2.5 border-t border-[var(--line-light)] pt-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1 text-xs">
                <span className="text-[var(--muted-light)]">Default CTA button</span>
                <select
                  value={brand.defaultCtaKind}
                  onChange={(e) => setBrand({ ...brand, defaultCtaKind: e.target.value as CtaKind })}
                  className="w-full rounded border border-[var(--line-light)] bg-[var(--bg-light)] px-2 py-2 text-sm"
                >
                  {(Object.keys(CTA_LABELS) as CtaKind[]).map((ck) => (
                    <option key={ck} value={ck}>
                      {CTA_LABELS[ck]}
                    </option>
                  ))}
                </select>
              </label>
              {brand.defaultCtaKind === "custom" ? (
                <label className="space-y-1 text-xs">
                  <span className="text-[var(--muted-light)]">Custom button text</span>
                  <input
                    type="text"
                    value={brand.customCtaLabel}
                    onChange={(e) => setBrand({ ...brand, customCtaLabel: e.target.value })}
                    className="w-full rounded border border-[var(--line-light)] bg-[var(--bg-light)] px-3 py-2 text-sm"
                  />
                </label>
              ) : (
                <label className="space-y-1 text-xs">
                  <span className="text-[var(--muted-light)]">CTA vertical height ({Math.round(brand.ctaPositionY * 100)}%)</span>
                  <input
                    type="range"
                    min={0.2}
                    max={0.85}
                    step={0.02}
                    value={brand.ctaPositionY}
                    onChange={(e) => setBrand({ ...brand, ctaPositionY: Number(e.target.value) })}
                    className="w-full accent-[var(--text-light)] mt-2"
                  />
                </label>
              )}
            </div>

            {edl && project.format === "youtube" && (
              <label className="block space-y-1 text-xs">
                <span className="text-[var(--muted-light)]">
                  Clean YouTube end-screen tail ({edl.youtubeEndScreenSec}s — 5–20s leaves space for clickable cards in YouTube Studio)
                </span>
                <input
                  type="range"
                  min={0}
                  max={20}
                  step={5}
                  value={edl.youtubeEndScreenSec}
                  onChange={(e) => setEdl({ ...edl, youtubeEndScreenSec: Number(e.target.value) })}
                  className="w-full accent-[var(--text-light)]"
                />
              </label>
            )}
          </div>

          <div className="flex items-center justify-between pt-1">
            <span className="text-xs text-[var(--muted-light)]">{msg || ""}</span>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={saving}
                onClick={() => void saveBrand()}
                className="rounded border border-[var(--line-light)] px-4 py-2 text-xs font-medium"
              >
                {saving ? "Saving…" : "Save brand kit"}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void saveBrand().then((ok) => { if (ok) router.push(`/projects/${id}/export`); })}
                className="rounded bg-[var(--text-light)] px-4 py-2 text-xs font-medium text-[var(--surface-light)]"
              >
                Continue to Export
              </button>
            </div>
          </div>
        </section>

        {/* Live shared-template preview across all 4 ratios */}
        <section className="flex flex-col items-center gap-3 rounded border border-[var(--line-light)] bg-[var(--surface-light)] p-5">
          <div className="flex w-full items-center justify-between">
            <span className="text-xs font-medium text-[var(--muted-light)]">Shared overlay preview</span>
            <div className="flex gap-1">
              {RATIO_OPTIONS.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setPreviewRatio(r.id)}
                  className={`rounded border px-2 py-0.5 text-xs ${
                    previewRatio === r.id
                      ? "border-[var(--text-light)] bg-[var(--text-light)] text-[var(--surface-light)]"
                      : "border-[var(--line-light)]"
                  }`}
                >
                  {r.shortLabel}
                </button>
              ))}
            </div>
          </div>

          <div
            style={{ width: `${dispW}px`, height: `${dispH}px` }}
            className="relative overflow-hidden rounded border border-[var(--line-light)] bg-[var(--stage-bg)]"
          >
            <CompositionOverlay
              displayWidth={dispW}
              displayHeight={dispH}
              timeSec={1}
              totalDurationSec={10}
              width={dims.width}
              height={dims.height}
              ratio={previewRatio}
              brand={brand}
              captionStyle={edl?.captionStyle ?? "clean"}
              burnCaptions
              cues={[
                {
                  id: "preview-cue",
                  outStartSec: 0,
                  outEndSec: 3,
                  text: "Your captions look like this",
                  words: [
                    { word: { id: "1", text: "Your", startSec: 0, endSec: 0.5, confidence: 1, deleted: false, edited: false, kind: "word" }, segmentId: "s", outStartSec: 0, outEndSec: 0.5 },
                    { word: { id: "2", text: "captions", startSec: 0.5, endSec: 1.5, confidence: 1, deleted: false, edited: false, kind: "word" }, segmentId: "s", outStartSec: 0.5, outEndSec: 1.5 },
                    { word: { id: "3", text: "look", startSec: 1.5, endSec: 2, confidence: 1, deleted: false, edited: false, kind: "word" }, segmentId: "s", outStartSec: 1.5, outEndSec: 2 },
                    { word: { id: "4", text: "great", startSec: 2, endSec: 3, confidence: 1, deleted: false, edited: false, kind: "word" }, segmentId: "s", outStartSec: 2, outEndSec: 3 },
                  ],
                },
              ]}
              resolvedEvents={[
                {
                  event: {
                    id: "prev-cta",
                    type: "cta",
                    ctaKind: brand.defaultCtaKind,
                    label: brand.defaultCtaKind === "custom" ? brand.customCtaLabel : undefined,
                    anchor: { kind: "program_span", from: 0, to: 10 },
                    positionX: brand.ctaPositionX,
                    positionY: brand.ctaPositionY,
                    reason: "preview",
                    enabled: true,
                    source: "preset",
                  },
                  outStartSec: 0,
                  outEndSec: 10,
                },
              ]}
              assetBaseUrl={`/api/projects/${id}/assets`}
            />
          </div>
          <p className="text-center text-xs text-[var(--muted-light)]">
            Preview matches the exact captions and buttons rendered into your export.
          </p>
        </section>
      </main>
    </div>
  );
}
