import { buildOutputTimeline } from "@/lib/edl";
import type { BrandKit } from "@/lib/schemas/brand";
import type { Edl, EdlEvent, EdlIntensity } from "@/lib/schemas/edl";
import type { Transcript } from "@/lib/schemas/transcript";

export interface RulesDirectorOptions {
  transcript: Transcript;
  edl: Edl;
  brand: BrandKit;
  intensity: EdlIntensity;
}

/**
 * Deterministic, instant rules-first AI Edit Director.
 * Runs in milliseconds even when Ollama is offline or slow on CPU.
 * Every proposed edit carries a plain-English reason, is anchored to sourceWordIds,
 * and can be toggled off or undone individually.
 */
export function buildRulesBasedEdlEvents(options: RulesDirectorOptions): EdlEvent[] {
  const { transcript, edl, brand, intensity } = options;
  const activeWords = transcript.words.filter((w) => !w.deleted && w.text.trim().length > 0);
  const { totalDurationSec } = buildOutputTimeline(edl.segments);
  const events: EdlEvent[] = [];

  if (activeWords.length === 0) {
    return events;
  }

  const maxZooms = intensity === "clean" ? 1 : intensity === "lively" ? 3 : 6;
  const zoomScale = intensity === "clean" ? 1.08 : intensity === "lively" ? 1.12 : 1.18;

  // 1. Hook punch-in zoom on the first strong words (anchored to sourceWordIds)
  const hookWords = activeWords.slice(0, Math.min(4, activeWords.length));
  if (hookWords.length > 0) {
    events.push({
      id: "rule-zoom-hook",
      type: "zoom",
      anchor: { kind: "words", sourceWordIds: hookWords.map((w) => w.id) },
      scale: zoomScale,
      reason: "Subtle punch-in zoom to emphasize the opening hook.",
      enabled: true,
      source: "ai",
    });
  }

  // 2. Additional punch-in zooms on list markers, numbers, or emphasized words
  if (maxZooms > 1) {
    const emphasisRegex = /^(first|second|third|one|two|three|four|five|1|2|3|4|5|stop|never|always|best|secret|mistake|mistakes|important|remember|tip|tips|step|steps)$/i;
    const candidates = activeWords.slice(4).filter((w) => {
      const clean = w.text.replace(/[^\p{L}\p{N}]/gu, "");
      return emphasisRegex.test(clean) || /\d/.test(clean);
    });
    const usedIds = new Set<string>(hookWords.map((w) => w.id));
    let added = 1;
    let lastStart = hookWords[0]?.startSec ?? 0;

    for (const cw of candidates) {
      if (added >= maxZooms) break;
      if (cw.startSec - lastStart < 4.0) continue;
      const idx = activeWords.findIndex((w) => w.id === cw.id);
      const group = activeWords.slice(idx, Math.min(activeWords.length, idx + 3));
      if (group.some((g) => usedIds.has(g.id))) continue;
      group.forEach((g) => usedIds.add(g.id));
      events.push({
        id: `rule-zoom-${cw.id}`,
        type: "zoom",
        anchor: { kind: "words", sourceWordIds: group.map((g) => g.id) },
        scale: zoomScale,
        reason: `Emphasis zoom on "${cw.text.replace(/[^\p{L}\p{N}']/gu, "")}".`,
        enabled: true,
        source: "ai",
      });
      lastStart = cw.startSec;
      added += 1;
    }
  }

  // 3. Keyword highlight graphic from the creator's own words (never invented)
  const stopWords = new Set([
    "the", "and", "for", "that", "this", "with", "you", "your", "are", "was", "were",
    "have", "has", "had", "not", "but", "what", "when", "where", "how", "why", "who",
    "from", "into", "about", "just", "very", "here", "there", "will", "can", "all",
  ]);
  const contentWords = activeWords.filter((w) => w.kind !== "filler");
  const keywordIdx = contentWords.findIndex((w, i) => {
    if (i < 1) return false;
    const clean = w.text.replace(/[^\p{L}\p{N}]/gu, "");
    return /\d/.test(clean) || (clean.length >= 6 && !stopWords.has(clean.toLowerCase()));
  });
  if (keywordIdx >= 0) {
    const slice = contentWords.slice(keywordIdx, Math.min(contentWords.length, keywordIdx + 2));
    const kwText = slice.map((w) => w.text.replace(/[.,!?]+$/, "")).join(" ");
    events.push({
      id: "rule-keyword-1",
      type: "graphic",
      template: "keyword",
      anchor: { kind: "words", sourceWordIds: slice.map((w) => w.id) },
      props: { text: kwText },
      reason: `Keyword callout from your own words: "${kwText}".`,
      enabled: true,
      source: "ai",
    });
  }

  // 4. Progress bar on Lively / Punchy
  if (intensity !== "clean" && totalDurationSec > 2) {
    events.push({
      id: "rule-progress-bar",
      type: "graphic",
      template: "progress_bar",
      anchor: { kind: "program_span", from: 0, to: totalDurationSec },
      props: {},
      reason: "Top progress bar shows viewers how much of the video remains.",
      enabled: true,
      source: "ai",
    });
  }

  // 5. Music bed with automatic ducking if the creator uploaded a music track
  if (brand.musicTrack && totalDurationSec > 1) {
    events.push({
      id: "rule-music-duck",
      type: "music",
      anchor: { kind: "program_span", from: 0, to: totalDurationSec },
      volume: brand.musicVolume,
      duckUnderSpeech: true,
      reason: "Background music lowered automatically while you speak.",
      enabled: true,
      source: "ai",
    });
  }

  // 6. End call-to-action pill in the final ~3 seconds
  if (totalDurationSec > 2) {
    const ctaKind = brand.defaultCtaKind ?? "subscribe";
    const ctaFrom = Math.max(0, Number((totalDurationSec - 3).toFixed(2)));
    events.push({
      id: "rule-cta-end",
      type: "cta",
      ctaKind,
      label: ctaKind === "custom" ? brand.customCtaLabel || "Follow for more" : undefined,
      anchor: { kind: "program_span", from: ctaFrom, to: totalDurationSec },
      positionX: brand.ctaPositionX ?? 0.5,
      positionY: Math.min(0.84, brand.ctaPositionY ?? 0.72),
      scale: 1,
      reason: "End call to action inside platform safe zones.",
      enabled: true,
      source: "ai",
    });
  }

  return events;
}
