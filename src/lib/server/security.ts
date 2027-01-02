import crypto from "node:crypto";
import { getDb } from "@/lib/server/db";

const COMMON_WEAK_PASSWORDS = new Set([
  "password",
  "password1",
  "password12",
  "password123",
  "password1234",
  "1234567890",
  "0123456789",
  "12345678901",
  "123456789012",
  "qwerty1234",
  "qwerty12345",
  "qwertyuiop",
  "letmein123",
  "letmein1234",
  "welcome123",
  "welcome1234",
  "firsttake123",
  "firsttake1234",
  "admin12345",
  "admin123456",
  "iloveyou12",
  "abc1234567",
  "changeme123",
]);

export function validateStrongPassword(
  password: string,
  email?: string,
): { ok: true } | { ok: false; error: string } {
  if (password.length < 10) {
    return { ok: false, error: "Use a password of at least 10 characters." };
  }
  if (password.length > 200) {
    return { ok: false, error: "Password must be 200 characters or fewer." };
  }
  const lower = password.toLowerCase();
  if (COMMON_WEAK_PASSWORDS.has(lower)) {
    return { ok: false, error: "That password is too common. Pick a longer, unique phrase." };
  }
  if (/^(.)\1+$/.test(password)) {
    return { ok: false, error: "Avoid repeating a single character." };
  }
  if (email) {
    const local = email.trim().toLowerCase().split("@")[0] ?? "";
    if (local.length >= 4 && lower.includes(local)) {
      return { ok: false, error: "Avoid using your email name inside your password." };
    }
  }
  let classes = 0;
  if (/[a-z]/.test(password)) classes += 1;
  if (/[A-Z]/.test(password)) classes += 1;
  if (/[0-9]/.test(password)) classes += 1;
  if (/[^a-zA-Z0-9]/.test(password)) classes += 1;
  if (classes < 2) {
    return {
      ok: false,
      error: "Mix at least two types: lowercase letters, uppercase letters, numbers, or symbols.",
    };
  }
  return { ok: true };
}

export function generateTempPassword(): string {
  const raw = crypto.randomBytes(12).toString("base64url");
  return `Ft-${raw}`;
}

export function getTurnstileSiteKey(): string | null {
  const site = process.env.TURNSTILE_SITE_KEY?.trim() || "";
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim() || "";
  if (!site || !secret) return null;
  return site;
}

export function isTurnstileEnabled(): boolean {
  return Boolean(getTurnstileSiteKey());
}

export async function verifyTurnstile(token: string | undefined, remoteIp: string): Promise<boolean> {
  if (!isTurnstileEnabled()) return true;
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim();
  if (!secret || !token?.trim()) return false;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const body = new URLSearchParams({
      secret,
      response: token.trim(),
      ...(remoteIp && remoteIp !== "local" ? { remoteip: remoteIp } : {}),
    });
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body,
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return false;
    const data = (await res.json()) as { success?: boolean };
    return data.success === true;
  } catch {
    return false;
  }
}

export function scrubErrorMessage(raw: string): string {
  return raw
    .replace(/sk_[a-zA-Z0-9_-]+/g, "[redacted-key]")
    .replace(/Bearer\s+[a-zA-Z0-9._-]+/gi, "Bearer [redacted]")
    .replace(/\/Users\/[^\s"']+/g, "[path]")
    .replace(/\/home\/[^\s"']+/g, "[path]")
    .replace(/[\r\n]+/g, " ")
    .trim()
    .slice(0, 300);
}

export interface ErrorLogEntry {
  id: string;
  scope: string;
  message: string;
  userId: string | null;
  createdAtIso: string;
}

export function logServerError(scope: string, err: unknown, userId?: string | null): void {
  try {
    const raw = err instanceof Error ? err.message : String(err);
    const msg = scrubErrorMessage(raw);
    const db = getDb();
    db.prepare(
      "INSERT INTO error_logs (id, scope, message, user_id, created_at_iso) VALUES (?, ?, ?, ?, ?)",
    ).run(
      `err-${crypto.randomBytes(5).toString("hex")}`,
      scope.slice(0, 48),
      msg || "Unknown error",
      userId ?? null,
      new Date().toISOString(),
    );
    // Keep only latest 200 entries.
    db.exec(`
      DELETE FROM error_logs WHERE id NOT IN (
        SELECT id FROM error_logs ORDER BY created_at_iso DESC LIMIT 200
      )
    `);
  } catch {
    // Logging must never crash a request handler.
  }
}

export function listRecentErrors(limit = 50): ErrorLogEntry[] {
  const rows = getDb()
    .prepare(
      "SELECT id, scope, message, user_id, created_at_iso FROM error_logs ORDER BY created_at_iso DESC LIMIT ?",
    )
    .all(Math.max(1, Math.min(200, limit))) as Array<{
    id: string;
    scope: string;
    message: string;
    user_id: string | null;
    created_at_iso: string;
  }>;
  return rows.map((r) => ({
    id: r.id,
    scope: r.scope,
    message: r.message,
    userId: r.user_id,
    createdAtIso: r.created_at_iso,
  }));
}
