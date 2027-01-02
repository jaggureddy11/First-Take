import { z } from "zod";
import { buildSegmentsFromEdits, filterValidWordAnchors } from "@/lib/edl";
import type {
  EditPlanInput,
  EditPlanOutput,
  PlanOutlineInput,
  PlanOutlineOutput,
  Planner,
} from "@/lib/providers/planner";
import { EdlEventSchema, EdlSchema, type Edl, type EdlEvent } from "@/lib/schemas/edl";

const SARVAM_CHAT_URL = "https://api.sarvam.ai/v1/chat/completions";
function getSarvamChatModel(): string {
  return process.env.SARVAM_CHAT_MODEL?.trim() || "sarvam-105b-conversations";
}

const OutlineResponseSchema = z.object({
  outline: z.array(z.string().min(1).max(220)).min(2).max(8),
  hooks: z.array(z.string().min(1).max(260)).min(3).max(5),
  ctaSuggestion: z.string().min(1).max(260),
});

const AiEditProposalSchema = z.object({
  summary: z.string().min(1).max(600),
  removePauseIds: z.array(z.string()).default([]),
  removeFillerWordIds: z.array(z.string()).default([]),
  hookWordRangeStartId: z.string().nullable().default(null),
  hookWordRangeEndId: z.string().nullable().default(null),
  events: z.array(z.unknown()).default([]),
  disableEventTypes: z.array(z.string()).default([]),
  enableEventTypes: z.array(z.string()).default([]),
});

function extractJsonObject(content: string): unknown {
  const trimmed = content.trim();
  // Strip optional markdown code fences returned by chat models.
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidate = fenced ? fenced[1]!.trim() : trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start >= 0 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1));
    }
    throw new Error("Sarvam AI did not return valid JSON.");
  }
}

async function callSarvamChatJson(
  systemPrompt: string,
  userPrompt: string,
  signal?: AbortSignal,
): Promise<{ raw: unknown; modelId: string; elapsedMs: number }> {
  const apiKey = process.env.SARVAM_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("SARVAM_API_KEY is not configured on the server.");
  }

  const start = Date.now();
  const timeoutCtrl = new AbortController();
  const timer = setTimeout(() => timeoutCtrl.abort(), 35_000);
  const combinedSignal = signal
    ? AbortSignal.any([signal, timeoutCtrl.signal])
    : timeoutCtrl.signal;

  let res: Response;
  try {
    res = await fetch(SARVAM_CHAT_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "api-subscription-key": apiKey,
      },
      signal: combinedSignal,
      body: JSON.stringify({
        model: getSarvamChatModel(),
        temperature: 0.2,
        max_tokens: 900,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
      }),
    });
  } catch (err) {
    const msg = timeoutCtrl.signal.aborted
      ? "timed out after 35s"
      : err instanceof Error
        ? err.message
        : String(err);
    throw new Error(`Sarvam AI chat is unreachable (${msg}).`);
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`Sarvam AI returned HTTP ${res.status}: ${body.slice(0, 240)}`);
  }

  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
    model?: string;
  };
  const content = data.choices?.[0]?.message?.content ?? "";
  if (!content.trim()) {
    throw new Error("Sarvam AI returned an empty response.");
  }

  return {
    raw: extractJsonObject(content),
    modelId: data.model || getSarvamChatModel(),
    elapsedMs: Date.now() - start,
  };
}

function filterGroundedEvents(
  events: readonly EdlEvent[],
  wordMap: ReadonlyMap<string, string>,
): { accepted: EdlEvent[]; rejectedReasons: string[] } {
  const accepted: EdlEvent[] = [];
  const rejectedReasons: string[] = [];

  for (const ev of events) {
    if (ev.type === "graphic" && (ev.template === "quote" || ev.template === "stat")) {
      if (ev.anchor.kind !== "words") {
        rejectedReasons.push(`Rejected ${ev.id}: ${ev.template} must anchor to sourceWordIds`);
        continue;
      }
      const sourceText = ev.anchor.sourceWordIds
        .map((id) => wordMap.get(id) ?? "")
        .join(" ")
        .toLowerCase();
      const targetText = (ev.props.value || ev.props.text || "").trim().toLowerCase();
      if (!targetText || !sourceText.includes(targetText)) {
        rejectedReasons.push(
          `Rejected ${ev.id}: ${ev.template} "${targetText}" is not grounded in source words`,
        );
        continue;
      }
    }
    accepted.push(ev);
  }

  return { accepted, rejectedReasons };
}

/**
 * Production Sarvam AI Planner (`sarvam-105b-conversations`).
 * Replaces local Ollama completely for both Plan outlines and AI Edit Director proposals.
 */
export class SarvamPlanner implements Planner {
  readonly id = "sarvam";

  async generateOutline(input: PlanOutlineInput): Promise<PlanOutlineOutput> {
    const sys = [
      "You are a concise video script coach.",
      'Return ONLY raw JSON (no markdown, no explanation): {"outline": string[], "hooks": string[], "ctaSuggestion": string}.',
      "Give 3-5 short outline bullets, exactly 3 hook options, and 1 plain call-to-action suggestion.",
      "No hype, no virality scores, no invented percentages/stats, no emojis.",
    ].join(" ");

    const user = [
      `Format: ${input.format === "reel" ? "Reel / Short (20-60s, 9:16)" : "YouTube video (3-12 min, 16:9)"}`,
      `Topic: ${input.topic}`,
      input.existingScript ? `Existing script:\n${input.existingScript.slice(0, 3000)}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");

    const { raw, modelId, elapsedMs } = await callSarvamChatJson(sys, user, input.signal);
    const parsed = OutlineResponseSchema.safeParse(raw);
    if (!parsed.success) {
      throw new Error("Sarvam AI returned an outline that did not match the expected schema.");
    }

    return {
      outline: parsed.data.outline,
      hooks: parsed.data.hooks.slice(0, 3),
      ctaSuggestion: parsed.data.ctaSuggestion,
      modelId,
      elapsedMs,
    };
  }

  async proposeEditPlan(input: EditPlanInput): Promise<EditPlanOutput> {
    const words = input.transcript.words.filter((w) => !w.deleted);
    const validWordIds = new Set(words.map((w) => w.id));
    const wordMap = new Map(words.map((w) => [w.id, w.text]));

    const compactWords = words
      .slice(0, 350)
      .map((w) => `${w.id}:${w.text}@${w.startSec.toFixed(1)}-${w.endSec.toFixed(1)}`)
      .join(" ");
    const compactPauses = input.transcript.pauses
      .map((p) => `${p.id}:${p.startSec.toFixed(2)}-${p.endSec.toFixed(2)}(${p.durationSec.toFixed(2)}s)`)
      .join(", ");
    const fillerIds = words.filter((w) => w.kind === "filler").map((w) => w.id);

    const sys = [
      "You are a restrained video editor returning ONLY raw JSON (no markdown, no explanation).",
      "NEVER invent words, facts, quotes, or numbers not present in the transcript.",
      'Every event MUST use anchor: {"kind":"words","sourceWordIds":[...]} referencing REAL IDs from the transcript.',
      "For chat commands like 'less zooming', put 'zoom' inside disableEventTypes and keep events empty.",
      'Required JSON keys: {"summary":string,"removePauseIds":string[],"removeFillerWordIds":string[],"hookWordRangeStartId":null,"hookWordRangeEndId":null,"disableEventTypes":string[],"enableEventTypes":string[],"events":object[]}.',
      'Example event: {"id":"e1","type":"zoom","anchor":{"kind":"words","sourceWordIds":["w1","w2"]},"scale":1.12,"reason":"opening hook","enabled":true}.',
      'Allowed event types: "zoom", "graphic" (template: "keyword"|"title"|"lower_third"|"quote"|"stat"|"chapter"), "cta" (ctaKind: "like"|"share"|"subscribe"|"bell"|"follow"|"comment"), "sound_effect" (sound: "pop"|"whoosh"|"chime"|"click").',
    ].join(" ");

    const user = [
      `Format: ${input.format}, Ratio: ${input.currentEdl.ratio}, Intensity: ${input.intensity}`,
      input.command ? `Creator command: ${input.command}` : "Propose 2-4 restrained edits.",
      `Pauses: ${compactPauses || "none"}`,
      `Filler word IDs: ${fillerIds.join(", ") || "none"}`,
      `Existing events: ${input.currentEdl.events.map((e) => `${e.id}:${e.type}(enabled=${e.enabled})`).join(", ") || "none"}`,
      `Transcript words:\n${compactWords || "(empty)"}`,
    ].join("\n\n");

    const { raw, modelId, elapsedMs } = await callSarvamChatJson(sys, user, input.signal);
    const parsed = AiEditProposalSchema.safeParse(raw);
    if (!parsed.success) {
      throw new Error("Sarvam AI returned an invalid edit list schema; no changes were applied.");
    }

    const proposal = parsed.data;
    const schemaValidEvents: EdlEvent[] = [];
    const rejectedReasons: string[] = [];
    for (let i = 0; i < proposal.events.length; i++) {
      const evCheck = EdlEventSchema.safeParse(proposal.events[i]);
      if (evCheck.success) schemaValidEvents.push(evCheck.data);
      else rejectedReasons.push(`Rejected event #${i + 1}: invalid schema`);
    }

    const anchorCheck = filterValidWordAnchors(schemaValidEvents, validWordIds);
    const groundedCheck = filterGroundedEvents(anchorCheck.accepted, wordMap);
    const allRejected = [
      ...rejectedReasons,
      ...anchorCheck.rejectedReasons,
      ...groundedCheck.rejectedReasons,
    ];

    const pauseSet = new Set(proposal.removePauseIds);
    const pauseCuts = input.transcript.pauses
      .filter((p) => pauseSet.has(p.id))
      .map((p) => ({
        from: p.startSec,
        to: p.endSec,
        reason: `Long pause (${p.durationSec.toFixed(1)}s)`,
        kind: "pause" as const,
      }));

    const fillerSet = new Set(proposal.removeFillerWordIds);
    const fillerCuts = words
      .filter((w) => fillerSet.has(w.id))
      .map((w) => ({
        from: Math.max(0, w.startSec - 0.02),
        to: w.endSec + 0.02,
        reason: `Filler word "${w.text}"`,
        kind: "filler" as const,
      }));

    const nextSegments =
      pauseCuts.length > 0 || fillerCuts.length > 0
        ? buildSegmentsFromEdits(input.transcript.audioDurationSec, input.transcript.words, [
            ...pauseCuts,
            ...fillerCuts,
          ])
        : input.currentEdl.segments;

    const disableSet = new Set(proposal.disableEventTypes);
    const enableSet = new Set(proposal.enableEventTypes);
    const baseEvents = input.currentEdl.events.map((ev) => {
      if (disableSet.has(ev.type)) return { ...ev, enabled: false };
      if (enableSet.has(ev.type)) return { ...ev, enabled: true };
      return ev;
    });

    const newAiEvents = groundedCheck.accepted.map((ev, i) => ({
      ...ev,
      id: ev.id || `sarvam-${Date.now()}-${i + 1}`,
      source: "ai" as const,
      enabled: ev.enabled ?? true,
    }));

    const manualEvents = baseEvents.filter((e) => e.source !== "ai");
    const nextEvents =
      input.command && newAiEvents.length === 0
        ? baseEvents
        : [...manualEvents, ...newAiEvents];

    const validatedEdl: Edl = EdlSchema.parse({
      ...input.currentEdl,
      intensity: input.intensity,
      segments: nextSegments,
      events: nextEvents,
      updatedAtIso: new Date().toISOString(),
    });

    return {
      edl: validatedEdl,
      summary: proposal.summary,
      rejectedCount: allRejected.length,
      rejectedReasons: allRejected,
      modelId,
      elapsedMs,
    };
  }
}
