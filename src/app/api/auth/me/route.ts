import { NextResponse } from "next/server";
import { z } from "zod";
import {
  getOrCreateOneTimeSetupCode,
  getUserFromRequest,
  getUserQuotaUsage,
  hasAnyUsers,
  requireUser,
  updateUserOnboarding,
} from "@/lib/server/auth";
import { isDirectLoopbackRequest } from "@/lib/server/csrf";
import { getTurnstileSiteKey } from "@/lib/server/security";
import { getAppSettings } from "@/lib/server/settings";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const user = getUserFromRequest(req);
  const setupRequired = !hasAnyUsers();
  const envTokenSet = Boolean(process.env.FIRSTTAKE_ADMIN_SETUP_TOKEN?.trim());
  const localLoopback = isDirectLoopbackRequest(req);
  const settings = getAppSettings();
  if (setupRequired && !localLoopback && !envTokenSet) {
    getOrCreateOneTimeSetupCode();
  }
  return NextResponse.json({
    user,
    setupRequired,
    setupTokenRequired: setupRequired && (envTokenSet || !localLoopback),
    signupMode: settings.signupMode,
    signupsPaused: settings.signupsPaused,
    sarvamPaused: settings.sarvamPaused,
    memberMaxVideoSeconds: settings.memberMaxVideoSeconds,
    mediaRetentionDays: settings.mediaRetentionDays,
    turnstileSiteKey: getTurnstileSiteKey(),
    usage: user ? getUserQuotaUsage(user) : null,
  });
}

const OnboardingPatchSchema = z.object({
  onboardingDone: z.boolean().default(true),
  preferredFormat: z.enum(["reel", "youtube"]).nullable().optional(),
  preferredLanguage: z.string().max(16).nullable().optional(),
});

export async function PATCH(req: Request) {
  const auth = requireUser(req);
  if ("response" in auth) return auth.response;
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const parsed = OnboardingPatchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid preferences." }, { status: 400 });
  }
  const updated = updateUserOnboarding(auth.user.id, parsed.data);
  if (!updated) {
    return NextResponse.json({ error: "Account not found." }, { status: 404 });
  }
  return NextResponse.json({ user: updated });
}
