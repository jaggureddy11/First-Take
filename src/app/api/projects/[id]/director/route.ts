import { NextResponse } from "next/server";
import { z } from "zod";
import { buildRulesBasedEdlEvents } from "@/lib/ai/rules-director";
import { buildOutputTimeline, createDefaultEdl } from "@/lib/edl";
import { EdlIntensitySchema } from "@/lib/schemas/edl";
import { formatFriendlyServiceError, requireProjectAccess, tryConsumeAiRequestQuota } from "@/lib/server/auth";
import { SarvamPlanner } from "@/lib/server/sarvam-planner";
import { readEdl, readTranscript, saveEdl } from "@/lib/server/project-store";
import { getAppSettings } from "@/lib/server/settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DirectorBodySchema = z.object({
  intensity: EdlIntensitySchema.default("clean"),
  command: z.string().max(400).optional(),
  mode: z.enum(["rules", "llm", "auto"]).default("rules"),
});

type Ctx = { params: Promise<{ id: string }> };

function applyQuickChatRule(
  command: string,
  edl: ReturnType<typeof createDefaultEdl>,
): { patched: ReturnType<typeof createDefaultEdl>; summary: string } | null {
  const lower = command.toLowerCase();
  if (/less\s+zoom|no\s+zoom|remove\s+zoom/.test(lower)) {
    let removed = 0;
    const events = edl.events.map((ev) => {
      if (ev.type === "zoom" && ev.enabled) {
        removed += 1;
        return { ...ev, enabled: false };
      }
      return ev;
    });
    return {
      patched: { ...edl, events },
      summary: `Turned off ${removed} zoom${removed === 1 ? "" : "s"} (instant rule).`,
    };
  }
  if (/remove\s+graphic|no\s+graphic|fewer\s+graphic/.test(lower)) {
    let removed = 0;
    const events = edl.events.map((ev) => {
      if (ev.type === "graphic" && ev.enabled) {
        removed += 1;
        return { ...ev, enabled: false };
      }
      return ev;
    });
    return {
      patched: { ...edl, events },
      summary: `Turned off ${removed} graphic${removed === 1 ? "" : "s"} (instant rule).`,
    };
  }
  if (/no\s+cta|remove\s+cta|hide\s+cta/.test(lower)) {
    let removed = 0;
    const events = edl.events.map((ev) => {
      if (ev.type === "cta" && ev.enabled) {
        removed += 1;
        return { ...ev, enabled: false };
      }
      return ev;
    });
    return {
      patched: { ...edl, events },
      summary: `Turned off ${removed} CTA${removed === 1 ? "" : "s"} (instant rule).`,
    };
  }
  if (/add\s+progress/.test(lower)) {
    const { totalDurationSec } = buildOutputTimeline(edl.segments);
    const hasBar = edl.events.some((ev) => ev.type === "graphic" && ev.template === "progress_bar");
    const events = hasBar
      ? edl.events.map((ev) =>
          ev.type === "graphic" && ev.template === "progress_bar" ? { ...ev, enabled: true } : ev,
        )
      : [
          ...edl.events,
          {
            id: `rule-progress-${Date.now()}`,
            type: "graphic" as const,
            template: "progress_bar" as const,
            anchor: { kind: "program_span" as const, from: 0, to: Math.max(1, totalDurationSec) },
            props: {},
            reason: "Added top progress bar per your request.",
            enabled: true,
            source: "manual" as const,
          },
        ];
    return { patched: { ...edl, events }, summary: "Enabled top progress bar (instant rule)." };
  }
  return null;
}

export async function POST(req: Request, ctx: Ctx) {
  const started = Date.now();
  const { id } = await ctx.params;
  const access = requireProjectAccess(req, id);
  if ("response" in access) return access.response;
  const project = access.project;
  try {
    const transcript = readTranscript(id);
    if (!transcript || transcript.words.length === 0) {
      return NextResponse.json(
        { error: "Generate captions first so AI suggestions can anchor to real words." },
        { status: 400 },
      );
    }

    const body = await req.json().catch(() => ({}));
    const parsed = DirectorBodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid edit director options" }, { status: 400 });
    }

    const currentEdl =
      readEdl(id) ??
      createDefaultEdl(
        project.framing.aspectRatio,
        Math.max(0.5, (project.sourceMedia?.durationMs ?? 1000) / 1000),
      );

    // 1. Instant deterministic chat command handling
    if (parsed.data.command) {
      const quick = applyQuickChatRule(parsed.data.command, currentEdl);
      if (quick) {
        const nextChat = [
          ...quick.patched.chatHistory,
          { id: `msg-u-${Date.now()}`, role: "user" as const, text: parsed.data.command, createdAtIso: new Date().toISOString() },
          { id: `msg-a-${Date.now() + 1}`, role: "assistant" as const, text: quick.summary, createdAtIso: new Date().toISOString() },
        ];
        const saved = saveEdl(id, { ...quick.patched, chatHistory: nextChat });
        return NextResponse.json({
          edl: saved,
          summary: quick.summary,
          rejectedCount: 0,
          rejectedReasons: [],
          elapsedMs: Date.now() - started,
        });
      }
    }

    // 2. Rules-first one-click edit (works offline with Ollama stopped!)
    if (parsed.data.mode === "rules") {
      const ruleEvents = buildRulesBasedEdlEvents({
        transcript,
        edl: currentEdl,
        brand: project.brand,
        intensity: parsed.data.intensity,
      });
      const manualEvents = currentEdl.events.filter((ev) => ev.source === "manual");
      const summary = `Proposed ${ruleEvents.length} ${parsed.data.intensity} edit${ruleEvents.length === 1 ? "" : "s"} from transcript & safe zones (instant rules, no LLM needed).`;
      const nextChat = [
        ...currentEdl.chatHistory,
        { id: `msg-a-${Date.now()}`, role: "assistant" as const, text: summary, createdAtIso: new Date().toISOString() },
      ];
      const saved = saveEdl(id, {
        ...currentEdl,
        intensity: parsed.data.intensity,
        events: [...manualEvents, ...ruleEvents],
        chatHistory: nextChat,
      });
      return NextResponse.json({
        edl: saved,
        summary,
        rejectedCount: 0,
        rejectedReasons: [],
        elapsedMs: Date.now() - started,
      });
    }

    // 3. Sarvam AI LLM mode (metered per user; safe rules fallback when paused or limit reached)
    if (getAppSettings().sarvamPaused || !tryConsumeAiRequestQuota(access.user)) {
      const paused = getAppSettings().sarvamPaused;
      if (parsed.data.mode === "llm") {
        return NextResponse.json(
          {
            error: paused
              ? "Cloud suggestions are temporarily paused by the studio owner. Instant rules still work."
              : "Monthly AI suggestion limit reached. Instant rules still work.",
          },
          { status: paused ? 503 : 429 },
        );
      }
      const ruleEvents = buildRulesBasedEdlEvents({
        transcript,
        edl: currentEdl,
        brand: project.brand,
        intensity: parsed.data.intensity,
      });
      const manualEvents = currentEdl.events.filter((ev) => ev.source === "manual");
      const summary = paused
        ? `Cloud suggestions paused — applied ${ruleEvents.length} instant rule-based edits instead.`
        : `Monthly smart-edit limit reached — applied ${ruleEvents.length} instant rule-based edits instead.`;
      const nextChat = [
        ...currentEdl.chatHistory,
        { id: `msg-a-${Date.now()}`, role: "assistant" as const, text: summary, createdAtIso: new Date().toISOString() },
      ];
      const saved = saveEdl(id, {
        ...currentEdl,
        intensity: parsed.data.intensity,
        events: [...manualEvents, ...ruleEvents],
        chatHistory: nextChat,
      });
      return NextResponse.json({
        edl: saved,
        summary,
        rejectedCount: 0,
        rejectedReasons: [],
        elapsedMs: Date.now() - started,
      });
    }
    try {
      const planner = new SarvamPlanner();
      const out = await planner.proposeEditPlan({
        transcript,
        currentEdl,
        format: project.format,
        intensity: parsed.data.intensity,
        command: parsed.data.command,
      });

      const nextChat = [
        ...out.edl.chatHistory,
        ...(parsed.data.command
          ? [
              {
                id: `msg-u-${Date.now()}`,
                role: "user" as const,
                text: parsed.data.command,
                createdAtIso: new Date().toISOString(),
              },
            ]
          : []),
        {
          id: `msg-a-${Date.now() + 1}`,
          role: "assistant" as const,
          text: `${out.summary}${out.rejectedCount > 0 ? ` (${out.rejectedCount} ungrounded suggestion${out.rejectedCount > 1 ? "s" : ""} rejected safely.)` : ""}`,
          createdAtIso: new Date().toISOString(),
        },
      ];

      const saved = saveEdl(id, { ...out.edl, chatHistory: nextChat });
      return NextResponse.json({
        edl: saved,
        summary: out.summary,
        rejectedCount: out.rejectedCount,
        rejectedReasons: out.rejectedReasons,
        elapsedMs: out.elapsedMs,
      });
    } catch (llmErr) {
      if (parsed.data.mode === "llm") throw llmErr;
      const ruleEvents = buildRulesBasedEdlEvents({
        transcript,
        edl: currentEdl,
        brand: project.brand,
        intensity: parsed.data.intensity,
      });
      const manualEvents = currentEdl.events.filter((ev) => ev.source === "manual");
      const summary = `AI service unavailable — applied ${ruleEvents.length} instant rule-based edits instead.`;
      const nextChat = [
        ...currentEdl.chatHistory,
        { id: `msg-a-${Date.now()}`, role: "assistant" as const, text: summary, createdAtIso: new Date().toISOString() },
      ];
      const saved = saveEdl(id, {
        ...currentEdl,
        intensity: parsed.data.intensity,
        events: [...manualEvents, ...ruleEvents],
        chatHistory: nextChat,
      });
      return NextResponse.json({
        edl: saved,
        summary,
        rejectedCount: 0,
        rejectedReasons: [],
        elapsedMs: Date.now() - started,
      });
    }
  } catch (err) {
    const friendly = formatFriendlyServiceError(err);
    return NextResponse.json(
      { error: friendly.message },
      { status: friendly.status === 500 ? 503 : friendly.status },
    );
  }
}
