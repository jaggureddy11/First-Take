import { z } from "zod";
import { getDb } from "@/lib/server/db";

export const SignupModeSchema = z.enum(["open", "approval", "invite"]);
export type SignupMode = z.infer<typeof SignupModeSchema>;

export const AppSettingsSchema = z.object({
  signupMode: SignupModeSchema.default("open"),
  signupsPaused: z.boolean().default(false),
  sarvamPaused: z.boolean().default(false),
  memberCaptionMinutesPerMonth: z.number().int().min(1).max(2000).default(15),
  memberAiRequestsPerMonth: z.number().int().min(1).max(2000).default(40),
  memberStorageGb: z.number().min(0.1).max(50).default(1),
  memberMaxVideoSeconds: z.number().int().min(30).max(1800).default(180),
  globalDailyCaptionMinutesCap: z.number().int().min(1).max(10000).default(60),
  globalMonthlyCaptionMinutesCap: z.number().int().min(1).max(100000).default(500),
  mediaRetentionDays: z.number().int().min(1).max(90).default(7),
  applyRetentionToOwner: z.boolean().default(false),
});
export type AppSettings = z.infer<typeof AppSettingsSchema>;

const SETTINGS_KEY = "app_settings";

function defaultSettings(): AppSettings {
  const envMode = process.env.FIRSTTAKE_SIGNUP_MODE?.trim().toLowerCase();
  const signupMode: SignupMode =
    envMode === "invite" || envMode === "approval" || envMode === "open" ? envMode : "open";
  return AppSettingsSchema.parse({
    signupMode,
    memberCaptionMinutesPerMonth: Number(process.env.DEFAULT_MEMBER_CAPTION_MINUTES || 15),
    memberAiRequestsPerMonth: Number(process.env.DEFAULT_MEMBER_AI_REQUESTS || 40),
    memberStorageGb: Number(process.env.DEFAULT_MEMBER_STORAGE_GB || 1),
    memberMaxVideoSeconds: Number(process.env.DEFAULT_MEMBER_MAX_VIDEO_SEC || 180),
    globalDailyCaptionMinutesCap: Number(process.env.GLOBAL_DAILY_CAPTION_MINUTES || 60),
    globalMonthlyCaptionMinutesCap: Number(process.env.GLOBAL_MONTHLY_CAPTION_MINUTES || 500),
    mediaRetentionDays: Number(process.env.MEDIA_RETENTION_DAYS || 7),
  });
}

export function getAppSettings(): AppSettings {
  const row = getDb()
    .prepare("SELECT value_json FROM settings WHERE key = ?")
    .get(SETTINGS_KEY) as { value_json: string } | undefined;
  if (!row) return defaultSettings();
  try {
    const parsed = AppSettingsSchema.safeParse({
      ...defaultSettings(),
      ...(JSON.parse(row.value_json) as Record<string, unknown>),
    });
    return parsed.success ? parsed.data : defaultSettings();
  } catch {
    return defaultSettings();
  }
}

export function updateAppSettings(patch: Partial<AppSettings>): AppSettings {
  const merged = AppSettingsSchema.parse({
    ...getAppSettings(),
    ...patch,
  });
  getDb()
    .prepare(
      `INSERT INTO settings (key, value_json, updated_at_iso)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         value_json = excluded.value_json,
         updated_at_iso = excluded.updated_at_iso`,
    )
    .run(SETTINGS_KEY, JSON.stringify(merged), new Date().toISOString());
  return merged;
}

export function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

export function currentMonthKey(): string {
  return new Date().toISOString().slice(0, 7);
}

export function getGlobalDailyCaptionSeconds(day = todayKey()): number {
  const row = getDb()
    .prepare("SELECT caption_seconds_used FROM usage_daily_global WHERE day = ?")
    .get(day) as { caption_seconds_used: number } | undefined;
  return Number(row?.caption_seconds_used ?? 0);
}

export function getGlobalMonthlyCaptionSeconds(month = currentMonthKey()): number {
  const row = getDb()
    .prepare("SELECT COALESCE(SUM(caption_seconds_used), 0) AS total FROM usage_monthly WHERE month = ?")
    .get(month) as { total: number } | undefined;
  return Number(row?.total ?? 0);
}

export function recordGlobalCaptionSeconds(seconds: number, day = todayKey()): void {
  if (!Number.isFinite(seconds) || seconds <= 0) return;
  getDb()
    .prepare(
      `INSERT INTO usage_daily_global (day, caption_seconds_used, ai_requests_used, updated_at_iso)
       VALUES (?, ?, 0, ?)
       ON CONFLICT(day) DO UPDATE SET
         caption_seconds_used = caption_seconds_used + excluded.caption_seconds_used,
         updated_at_iso = excluded.updated_at_iso`,
    )
    .run(day, Number(seconds.toFixed(2)), new Date().toISOString());
}
