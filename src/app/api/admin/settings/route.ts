import { NextResponse } from "next/server";
import { z } from "zod";
import { requireOwner } from "@/lib/server/auth";
import { SignupModeSchema, updateAppSettings } from "@/lib/server/settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SettingsPatchSchema = z.object({
  signupMode: SignupModeSchema.optional(),
  signupsPaused: z.boolean().optional(),
  sarvamPaused: z.boolean().optional(),
  memberCaptionMinutesPerMonth: z.number().int().min(1).max(2000).optional(),
  memberAiRequestsPerMonth: z.number().int().min(1).max(2000).optional(),
  memberStorageGb: z.number().min(0.1).max(50).optional(),
  memberMaxVideoSeconds: z.number().int().min(30).max(1800).optional(),
  globalDailyCaptionMinutesCap: z.number().int().min(1).max(10000).optional(),
  globalMonthlyCaptionMinutesCap: z.number().int().min(1).max(100000).optional(),
  mediaRetentionDays: z.number().int().min(1).max(90).optional(),
  applyRetentionToOwner: z.boolean().optional(),
});

export async function PATCH(req: Request) {
  const auth = requireOwner(req);
  if ("response" in auth) return auth.response;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const parsed = SettingsPatchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid settings values." }, { status: 400 });
  }
  const settings = updateAppSettings(parsed.data);
  return NextResponse.json({ settings });
}
