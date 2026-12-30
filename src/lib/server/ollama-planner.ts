import { z } from "zod";
import { filterValidWordAnchors, buildSegmentsFromEdits } from "@/lib/edl";
import type {
  EditPlanInput,
  EditPlanOutput,
  PlanOutlineInput,
  PlanOutlineOutput,
  Planner,
} from "@/lib/providers/planner";
import { EdlEventSchema, EdlSchema, type Edl, type EdlEvent } from "@/lib/schemas/edl";
import { OLLAMA_DEFAULT_MODEL, OLLAMA_URL } from "@/lib/server/tools";

const OutlineResponseSchema = z.object({
  outline: z.array(z.string().min(1).max(200)).min(2).max(8),
  hooks: z.array(z.string().min(1).max(240)).min(3).max(5),
  ctaSuggestion: z.string().min(1).max(240),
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

async function callOllamaJson(
  systemPrompt: string,
  userPrompt: string,
  signal?: AbortSignal,
  formatSchema: "json" | Record<string, unknown> = "json",
): Promise<{ raw: unknown; modelId: string; elapsedMs: number }> {
  const start = Date.now();
  const timeoutCtrl = new AbortController();
  const timer = setTimeout(() => timeoutCtrl.abort(), 120_000);
  const combinedSignal = signal
    ? AbortSignal.any([signal, timeoutCtrl.signal])
    : timeoutCtrl.signal;

  let res: Response;
  try {
    res = await fetch(`${OLLAMA_URL}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: combinedSignal,
      body: JSON.stringify({
        model: OLLAMA_DEFAULT_MODEL,
        think: false,
        stream: false,
        format: formatSchema,
        options: { temperature: 0, num_predict: 750 },
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
      }),
    });
  } catch (err: unknown) {
    const msg = timeoutCtrl.signal.aborted
      ? "timed out after 120s"
      : err instanceof Error
        ? err.message
        : String(err);
    throw new Error(
      `Local Ollama model is not reachable at ${OLLAMA_URL} (${msg}). Start Ollama with "${OLLAMA_DEFAULT_MODEL}" or continue editing manually.`,
    );
  } finally {
    clearTimeout(timer);
  }

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(
      `Ollama returned HTTP ${res.status}: ${body.slice(0, 240) || "Model missing or server error"}. Ensure "${OLLAMA_DEFAULT_MODEL}" is pulled.`,
    );
  }

  const data = (await res.json()) as { message?: { content?: string }; model?: string };
  const content = data.message?.content ?? "";
  if (!content.trim()) {
    throw new Error("Ollama returned an empty response.");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new Error("Ollama returned invalid JSON. Proposal was rejected safely.");
  }

  return {
    raw: parsed,
    modelId: data.model || OLLAMA_DEFAULT_MODEL,
    elapsedMs: Date.now() - start,
  };
}

/**
 * Guard against fabricated numbers or claims in quote/stat events:
 * every quote or stat text must appear verbatim (case-insensitive) in the creator's anchored transcript words.
 */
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
          `Rejected ${ev.id}: ${ev.template} "${targetText}" is not grounded in anchored source words`,
        );
        continue;
      }
    }
    accepted.push(ev);
  }

  return { accepted, rejectedReasons };
}

export class OllamaPlanner implements Planner {
  readonly id = "ollama";

  async generateOutline(input: PlanOutlineInput): Promise<PlanOutlineOutput> {
    const sys = [
      "You are a concise video script coach.",
      "Respond strictly with JSON matching: {\"outline\": string[], \"hooks\": string[], \"ctaSuggestion\": string}.",
      "Give 3-5 short outline bullets, exactly 3 hook options, and 1 plain call-to-action suggestion.",
      "No hype, no virality scores, no invented percentages, statistics, or studies, no emojis.",
    ].join(" ");

    const user = [
      `Format: ${input.format === "reel" ? "Reel / Short (20-60s, 9:16)" : "YouTube video (3-12 min, 16:9)"}`,
      `Topic: ${input.topic}`,
      input.existingScript ? `Existing script:\n${input.existingScript.slice(0, 3000)}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");

    const { raw, modelId, elapsedMs } = await callOllamaJson(sys, user, input.signal);
    const parsed = OutlineResponseSchema.safeParse(raw);
    if (!parsed.success) {
      throw new Error("Local model returned an outline that did not match the required schema.");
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
      "You are a restrained video editor proposing a schema-validated JSON edit list (never code).",
      "NEVER invent words, facts, quotes, or statistics not present in the transcript.",
      "Every event MUST use anchor: {\"kind\":\"words\",\"sourceWordIds\":[...] } referencing REAL IDs from the transcript.",
      "For chat commands like 'less zooming', put 'zoom' inside disableEventTypes and keep events empty.",
      "No virality scores or reach promises. Fewer edits is better.",
      "Example event shapes:",
      "{\"id\":\"e1\",\"type\":\"zoom\",\"anchor\":{\"kind\":\"words\",\"sourceWordIds\":[\"w3\"]},\"scale\":1.12,\"reason\":\"emphasis\",\"enabled\":true}",
      "{\"id\":\"e2\",\"type\":\"graphic\",\"template\":\"keyword\",\"anchor\":{\"kind\":\"words\",\"sourceWordIds\":[\"w3\",\"w4\"]},\"props\":{\"text\":\"3 mistakes\"},\"reason\":\"key point\",\"enabled\":true}",
      "{\"id\":\"e3\",\"type\":\"cta\",\"ctaKind\":\"subscribe\",\"anchor\":{\"kind\":\"words\",\"sourceWordIds\":[\"w21\"]},\"positionX\":0.5,\"positionY\":0.62,\"reason\":\"call to action\",\"enabled\":true}",
    ].join(" ");

    const user = [
      `Format: ${input.format}, Ratio: ${input.currentEdl.ratio}, Intensity: ${input.intensity}`,
      input.command ? `Creator command: ${input.command}` : "Generate an initial edit proposal (2-3 restrained events max).",
      `Pauses: ${compactPauses || "none"}`,
      `Detected filler word IDs: ${fillerIds.join(", ") || "none"}`,
      `Existing event types: ${input.currentEdl.events.map((e) => `${e.id}:${e.type}(enabled=${e.enabled})`).join(", ") || "none"}`,
      `Transcript words (id:text@start-end):\n${compactWords || "(empty transcript)"}`,
    ].join("\n\n");

    const directorJsonSchema: Record<string, unknown> = {
      type: "object",
      required: ["summary", "removePauseIds", "removeFillerWordIds", "events", "disableEventTypes", "enableEventTypes"],
      properties: {
        summary: { type: "string" },
        removePauseIds: { type: "array", items: { type: "string" } },
        removeFillerWordIds: { type: "array", items: { type: "string" } },
        hookWordRangeStartId: { type: ["string", "null"] },
        hookWordRangeEndId: { type: ["string", "null"] },
        disableEventTypes: { type: "array", items: { type: "string" } },
        enableEventTypes: { type: "array", items: { type: "string" } },
        events: {
          type: "array",
          maxItems: 4,
          items: {
            type: "object",
            required: ["id", "type", "anchor", "reason", "enabled"],
            properties: {
              id: { type: "string" },
              type: { type: "string", enum: ["zoom", "graphic", "cta", "sound_effect"] },
              reason: { type: "string" },
              enabled: { type: "boolean" },
              scale: { type: "number" },
              template: { type: "string", enum: ["title", "lower_third", "keyword", "numbered_list", "step", "comparison", "quote", "stat", "chapter", "progress_bar", "screen_callout", "end_card"] },
              props: { type: "object", properties: { text: { type: "string" }, title: { type: "string" }, value: { type: "string" } } },
              ctaKind: { type: "string", enum: ["like", "share", "subscribe", "bell", "follow", "comment", "custom"] },
              positionX: { type: "number" },
              positionY: { type: "number" },
              sound: { type: "string", enum: ["pop", "whoosh", "chime", "click"] },
              anchor: {
                type: "object",
                required: ["kind", "sourceWordIds"],
                properties: {
                  kind: { type: "string", enum: ["words"] },
                  sourceWordIds: { type: "array", items: { type: "string" } },
                },
              },
            },
          },
        },
      },
    };

    const { raw, modelId, elapsedMs } = await callOllamaJson(sys, user, input.signal, directorJsonSchema);
    const parsed = AiEditProposalSchema.safeParse(raw);
    if (!parsed.success) {
      throw new Error("Local model returned an invalid edit list schema; no changes were applied.");
    }

    const proposal = parsed.data;
    const schemaValidEvents: EdlEvent[] = [];
    const schemaRejectedReasons: string[] = [];
    for (let i = 0; i < proposal.events.length; i++) {
      const evCheck = EdlEventSchema.safeParse(proposal.events[i]);
      if (evCheck.success) {
        schemaValidEvents.push(evCheck.data);
      } else {
        schemaRejectedReasons.push(`Rejected event #${i + 1}: invalid schema`);
      }
    }
    const anchorCheck = filterValidWordAnchors(schemaValidEvents, validWordIds);
    const groundedCheck = filterGroundedEvents(anchorCheck.accepted, wordMap);
    const rejectedReasons = [
      ...schemaRejectedReasons,
      ...anchorCheck.rejectedReasons,
      ...groundedCheck.rejectedReasons,
    ];

    // Apply requested pause/filler removals non-destructively to segments.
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

    // Optional disable/enable chat commands (e.g. "less zooming")
    const disableSet = new Set(proposal.disableEventTypes);
    const enableSet = new Set(proposal.enableEventTypes);
    const baseEvents = input.currentEdl.events.map((ev) => {
      if (disableSet.has(ev.type)) return { ...ev, enabled: false };
      if (enableSet.has(ev.type)) return { ...ev, enabled: true };
      return ev;
    });

    const newAiEvents = groundedCheck.accepted.map((ev, i) => ({
      ...ev,
      id: ev.id || `ai-${Date.now()}-${i + 1}`,
      source: "ai" as const,
      enabled: ev.enabled ?? true,
    }));

    // Merge without blindly wiping user's manual events.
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
      rejectedCount: rejectedReasons.length,
      rejectedReasons,
      modelId,
      elapsedMs,
    };
  }
}
