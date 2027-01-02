import { NextResponse } from "next/server";
import { z } from "zod";
import {
  clearUserAccuracy,
  computeAccuracySummary,
  readUserAccuracy,
  recordCaptionCorrection,
  setAccuracyConsent,
} from "@/lib/server/accuracy";
import { readUserDictionary, requireUser } from "@/lib/server/auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("consent"), consent: z.boolean() }),
  z.object({ action: z.literal("clear") }),
  z.object({
    action: z.literal("record"),
    language: z.string().min(1).max(32),
    original: z.string().min(1).max(200),
    corrected: z.string().min(1).max(200),
  }),
]);

export async function GET(req: Request) {
  const auth = requireUser(req);
  if ("response" in auth) return auth.response;
  const store = readUserAccuracy(auth.user.id);
  const dict = readUserDictionary(auth.user);
  const summary = computeAccuracySummary(store.samples, dict);
  return NextResponse.json({
    consent: store.consent,
    ...summary,
  });
}

export async function POST(req: Request) {
  const auth = requireUser(req);
  if ("response" in auth) return auth.response;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const parsed = ActionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request payload." }, { status: 400 });
  }
  const dict = readUserDictionary(auth.user);
  if (parsed.data.action === "consent") {
    const store = setAccuracyConsent(auth.user.id, parsed.data.consent);
    return NextResponse.json({
      consent: store.consent,
      ...computeAccuracySummary(store.samples, dict),
    });
  }
  if (parsed.data.action === "clear") {
    const store = clearUserAccuracy(auth.user.id);
    return NextResponse.json({
      consent: store.consent,
      ...computeAccuracySummary(store.samples, dict),
    });
  }
  const out = recordCaptionCorrection(auth.user.id, parsed.data);
  return NextResponse.json({
    saved: out.saved,
    consent: out.store.consent,
    ...computeAccuracySummary(out.store.samples, dict),
  });
}
