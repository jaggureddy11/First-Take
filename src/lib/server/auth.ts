import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { z } from "zod";
import { BrandKitSchema, DEFAULT_BRAND_KIT, type BrandKit } from "@/lib/schemas/brand";
import type { Project } from "@/lib/schemas/project";
import { assertSameOrigin, isDirectLoopbackRequest } from "@/lib/server/csrf";
import { deleteUserKv, getDb, getUserKv, setUserKv } from "@/lib/server/db";
import {
  getDataRoot,
  getDictionaryPath,
  getGlobalBrand,
  getProjectsDir,
  getTrashDir,
  listProjects,
  readProject,
  writeFileAtomic,
} from "@/lib/server/project-store";
import {
  currentMonthKey,
  getAppSettings,
  getGlobalDailyCaptionSeconds,
  getGlobalMonthlyCaptionSeconds,
  recordGlobalCaptionSeconds,
} from "@/lib/server/settings";
import { generateTempPassword, validateStrongPassword } from "@/lib/server/security";

export const SESSION_COOKIE = "firsttake_session";
const SESSION_MAX_AGE_SEC = 30 * 24 * 60 * 60; // 30 days
const MAX_SESSIONS_PER_USER = 20;
const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const LOGIN_MAX_PER_IP_EMAIL = 8;
const LOGIN_MAX_PER_EMAIL = 12;
const LOGIN_MAX_PER_IP = 30;
const LOGIN_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const DUMMY_PASSWORD_HASH =
  "scrypt$00000000000000000000000000000000$00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000";

export const UserRoleSchema = z.enum(["owner", "member"]);
export type UserRole = z.infer<typeof UserRoleSchema>;

export const UserStatusSchema = z.enum(["active", "pending", "disabled"]);
export type UserStatus = z.infer<typeof UserStatusSchema>;

export const StoredUserSchema = z.object({
  id: z.string().min(1).regex(/^[a-zA-Z0-9_-]+$/),
  email: z.string().email(),
  name: z.string().min(1).max(80),
  role: UserRoleSchema,
  status: UserStatusSchema.default("active"),
  passwordHash: z.string().min(10),
  monthlyCaptionMinutesLimit: z.number().int().min(1).max(10000),
  monthlyAiRequestsLimit: z.number().int().min(1).max(10000).default(150),
  storageLimitBytes: z.number().int().min(1024 * 1024),
  maxVideoSeconds: z.number().int().min(30).max(3600).default(180),
  onboardingDone: z.boolean().default(false),
  preferredFormat: z.enum(["reel", "youtube"]).nullable().default(null),
  preferredLanguage: z.string().max(16).nullable().default(null),
  isDemo: z.boolean().default(false),
  createdAtIso: z.string(),
  lastLoginAtIso: z.string().nullable().default(null),
});
export type StoredUser = z.infer<typeof StoredUserSchema>;
export type PublicUser = Omit<StoredUser, "passwordHash">;

export const InviteRecordSchema = z.object({
  code: z.string().min(12),
  createdBy: z.string().min(1),
  emailHint: z.string().optional(),
  monthlyCaptionMinutesLimit: z.number().int().min(1).max(10000).default(15),
  monthlyAiRequestsLimit: z.number().int().min(1).max(10000).default(40),
  storageLimitBytes: z.number().int().min(1024 * 1024).default(1024 * 1024 * 1024),
  createdAtIso: z.string(),
  expiresAtIso: z.string(),
  usedBy: z.string().optional(),
  usedAtIso: z.string().optional(),
});
export type InviteRecord = z.infer<typeof InviteRecordSchema>;

function getAuthDir(): string {
  const dir = path.join(getDataRoot(), "auth");
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  return dir;
}

function getSetupCodePath(): string {
  return path.join(getAuthDir(), ".setup-code");
}

function rowToStoredUser(row: Record<string, unknown>): StoredUser {
  return {
    id: String(row.id),
    email: String(row.email),
    name: String(row.name),
    role: row.role === "owner" ? "owner" : "member",
    status: (row.status === "pending" || row.status === "disabled" ? row.status : "active") as UserStatus,
    passwordHash: String(row.password_hash),
    monthlyCaptionMinutesLimit: Number(row.monthly_caption_minutes_limit) || 15,
    monthlyAiRequestsLimit: Number(row.monthly_ai_requests_limit) || 40,
    storageLimitBytes: Number(row.storage_limit_bytes) || 1024 * 1024 * 1024,
    maxVideoSeconds: Number(row.max_video_seconds) || (row.role === "owner" ? 600 : 180),
    onboardingDone: Number(row.onboarding_done) === 1,
    preferredFormat:
      row.preferred_format === "reel" || row.preferred_format === "youtube"
        ? row.preferred_format
        : null,
    preferredLanguage: typeof row.preferred_language === "string" ? row.preferred_language : null,
    isDemo: Number(row.is_demo) === 1,
    createdAtIso: String(row.created_at_iso),
    lastLoginAtIso: typeof row.last_login_at_iso === "string" ? row.last_login_at_iso : null,
  };
}

function toPublicUser(u: StoredUser): PublicUser {
  const { passwordHash: _omit, ...rest } = u;
  void _omit;
  return rest;
}

/**
 * Generates (or reads) a one-time owner setup code stored on disk with 0600 perms
 * when no users exist and FIRSTTAKE_ADMIN_SETUP_TOKEN is not configured.
 * Printed strictly to the local server terminal so remote visitors cannot claim ownership.
 */
export function getOrCreateOneTimeSetupCode(): string | null {
  if (hasAnyUsers()) return null;
  const envToken = process.env.FIRSTTAKE_ADMIN_SETUP_TOKEN?.trim();
  if (envToken) return envToken;
  const p = getSetupCodePath();
  if (fs.existsSync(p)) {
    const existing = fs.readFileSync(p, "utf8").trim();
    if (existing.length >= 12) return existing;
  }
  const code = crypto.randomBytes(12).toString("base64url");
  writeFileAtomic(p, code);
  try {
    fs.chmodSync(p, 0o600);
  } catch {
    // Non-fatal on non-POSIX fs.
  }
  console.log(`\n[firsttake] One-time owner setup code: ${code}\n`);
  return code;
}

export function clearOneTimeSetupCode(): void {
  try {
    fs.rmSync(getSetupCodePath(), { force: true });
  } catch {
    // Ignore cleanup error.
  }
}

export function getUserBrandPath(userId: string): string {
  const safe = userId.replace(/[^a-zA-Z0-9_-]/g, "_");
  return path.join(getDataRoot(), "brands", `${safe}.json`);
}

export function getUserBrand(user: Pick<PublicUser, "id" | "role">): BrandKit {
  const kv = getUserKv<unknown>(user.id, "brand");
  if (kv) {
    const parsed = BrandKitSchema.safeParse(kv);
    if (parsed.success) return parsed.data;
  }
  return user.role === "owner" ? getGlobalBrand() : DEFAULT_BRAND_KIT;
}

export function saveUserBrand(userId: string, brand: BrandKit): BrandKit {
  const parsed = BrandKitSchema.parse(brand);
  setUserKv(userId, "brand", parsed);
  return parsed;
}

export function readUserDictionary(user: Pick<PublicUser, "id" | "role">): Record<string, string> {
  const kv = getUserKv<unknown>(user.id, "dictionary");
  let raw: unknown = kv;
  if (!raw && user.role === "owner" && fs.existsSync(getDictionaryPath())) {
    try {
      raw = JSON.parse(fs.readFileSync(getDictionaryPath(), "utf8"));
    } catch {
      raw = null;
    }
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
    if (typeof v === "string" && k.trim() && v.trim()) out[k.trim()] = v.trim();
  }
  return out;
}

export function writeUserDictionary(userId: string, dict: Record<string, string>): void {
  setUserKv(userId, "dictionary", dict);
}

export function readUsers(): StoredUser[] {
  const rows = getDb()
    .prepare("SELECT * FROM users ORDER BY created_at_iso ASC")
    .all() as Array<Record<string, unknown>>;
  return rows.map(rowToStoredUser);
}

export function hasAnyUsers(): boolean {
  const row = getDb().prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number };
  return row.n > 0;
}

export function hasOwnerUser(): boolean {
  const row = getDb()
    .prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'owner'")
    .get() as { n: number };
  return row.n > 0;
}

export function readInvites(): InviteRecord[] {
  const rows = getDb()
    .prepare("SELECT * FROM invites ORDER BY created_at_iso DESC")
    .all() as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    code: String(r.code),
    createdBy: String(r.created_by),
    ...(typeof r.email_hint === "string" ? { emailHint: r.email_hint } : {}),
    monthlyCaptionMinutesLimit: Number(r.monthly_caption_minutes_limit) || 15,
    monthlyAiRequestsLimit: Number(r.monthly_ai_requests_limit) || 40,
    storageLimitBytes: Number(r.storage_limit_bytes) || 1024 * 1024 * 1024,
    createdAtIso: String(r.created_at_iso),
    expiresAtIso: String(r.expires_at_iso),
    ...(typeof r.used_by === "string" ? { usedBy: r.used_by } : {}),
    ...(typeof r.used_at_iso === "string" ? { usedAtIso: r.used_at_iso } : {}),
  }));
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const hash = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString("hex");
  return `scrypt$${salt}$${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, hex] = parts;
  if (!salt || !hex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 });
    const expected = Buffer.from(hex, "hex");
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function verifyPasswordAsync(password: string, stored: string): Promise<boolean> {
  return new Promise((resolve) => {
    const parts = stored.split("$");
    if (parts.length !== 3 || parts[0] !== "scrypt") {
      resolve(false);
      return;
    }
    const [, salt, hex] = parts;
    if (!salt || !hex) {
      resolve(false);
      return;
    }
    crypto.scrypt(password, salt, 64, { N: 16384, r: 8, p: 1 }, (err, derived) => {
      if (err) {
        resolve(false);
        return;
      }
      try {
        const expected = Buffer.from(hex, "hex");
        if (derived.length !== expected.length) {
          resolve(false);
          return;
        }
        resolve(crypto.timingSafeEqual(derived, expected));
      } catch {
        resolve(false);
      }
    });
  });
}

function hashSessionToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

function pruneExpiredSessions(): void {
  getDb()
    .prepare("DELETE FROM sessions WHERE expires_at_iso <= ?")
    .run(new Date().toISOString());
}

export function createSession(userId: string): { rawToken: string; expiresAtIso: string } {
  const db = getDb();
  pruneExpiredSessions();
  const rawToken = crypto.randomBytes(32).toString("base64url");
  const nowIso = new Date().toISOString();
  const expiresAtIso = new Date(Date.now() + SESSION_MAX_AGE_SEC * 1000).toISOString();
  db.prepare(
    "INSERT INTO sessions (token_hash, user_id, created_at_iso, expires_at_iso) VALUES (?, ?, ?, ?)",
  ).run(hashSessionToken(rawToken), userId, nowIso, expiresAtIso);

  // Enforce per-user session cap cleanly.
  db.prepare(
    `DELETE FROM sessions WHERE user_id = ? AND token_hash NOT IN (
      SELECT token_hash FROM sessions WHERE user_id = ? ORDER BY created_at_iso DESC LIMIT ?
    )`,
  ).run(userId, userId, MAX_SESSIONS_PER_USER);

  return { rawToken, expiresAtIso };
}

export function revokeSessionToken(rawToken: string | null): void {
  if (!rawToken) return;
  getDb().prepare("DELETE FROM sessions WHERE token_hash = ?").run(hashSessionToken(rawToken));
}

export function revokeAllUserSessions(userId: string): void {
  getDb().prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
}

export function extractSessionToken(req: Request): string | null {
  const cookieHeader = req.headers.get("cookie") || "";
  for (const part of cookieHeader.split(";")) {
    const trimmed = part.trim();
    if (!trimmed.startsWith(`${SESSION_COOKIE}=`)) continue;
    const val = trimmed.slice(SESSION_COOKIE.length + 1).trim();
    if (!val) return null;
    try {
      return decodeURIComponent(val);
    } catch {
      return null;
    }
  }
  return null;
}

export function isHttpsRequest(req: Request): boolean {
  if (process.env.FIRSTTAKE_FORCE_SECURE_COOKIE === "1") return true;
  if (req.url.startsWith("https://")) return true;
  const trustProxy =
    process.env.FIRSTTAKE_TRUST_PROXY === "1" || Boolean(req.headers.get("cf-ray"));
  if (trustProxy) {
    const proto = req.headers.get("x-forwarded-proto") || "";
    if (proto.toLowerCase().split(",")[0]?.trim() === "https") return true;
  }
  return false;
}

export function buildSessionCookieHeader(req: Request, rawToken: string): string {
  const secure = isHttpsRequest(req) ? "; Secure" : "";
  return `${SESSION_COOKIE}=${encodeURIComponent(rawToken)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_MAX_AGE_SEC}${secure}`;
}

export function buildClearSessionCookieHeader(req: Request): string {
  const secure = isHttpsRequest(req) ? "; Secure" : "";
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}

export function getUserFromRequest(req: Request): PublicUser | null {
  const raw = extractSessionToken(req);
  if (!raw) return null;
  const targetHash = hashSessionToken(raw);
  const nowIso = new Date().toISOString();
  const row = getDb()
    .prepare(
      `SELECT u.* FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at_iso > ? AND u.status = 'active'`,
    )
    .get(targetHash, nowIso) as Record<string, unknown> | undefined;
  return row ? toPublicUser(rowToStoredUser(row)) : null;
}

export function isOwnerOfProject(user: PublicUser, project: Project): boolean {
  if (project.ownerId) return project.ownerId === user.id;
  return user.role === "owner";
}

export function requireUser(req: Request): { user: PublicUser } | { response: NextResponse } {
  const csrfFail = assertSameOrigin(req);
  if (csrfFail) return { response: csrfFail };
  const user = getUserFromRequest(req);
  if (!user) {
    return {
      response: NextResponse.json(
        { error: "Please sign in to continue.", authRequired: true },
        { status: 401 },
      ),
    };
  }
  return { user };
}

export function requireOwner(req: Request): { user: PublicUser } | { response: NextResponse } {
  const auth = requireUser(req);
  if ("response" in auth) return auth;
  if (auth.user.role !== "owner") {
    return {
      response: NextResponse.json({ error: "Owner access required." }, { status: 403 }),
    };
  }
  return auth;
}

export function requireProjectAccess(
  req: Request,
  projectId: string,
): { user: PublicUser; project: Project } | { response: NextResponse } {
  const auth = requireUser(req);
  if ("response" in auth) return auth;
  let project: Project | null = null;
  try {
    project = readProject(projectId);
  } catch {
    return { response: NextResponse.json({ error: "Invalid project ID" }, { status: 400 }) };
  }
  if (!project || !isOwnerOfProject(auth.user, project)) {
    return { response: NextResponse.json({ error: "Project not found" }, { status: 404 }) };
  }
  return { user: auth.user, project };
}

export function createOwnerUser(input: {
  email: string;
  name: string;
  password: string;
}): PublicUser {
  const db = getDb();
  db.exec("BEGIN IMMEDIATE");
  try {
    const existing = db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number };
    if (existing.n > 0) {
      throw new Error("Owner account already exists. Sign in or create a member account.");
    }
    const email = input.email.trim().toLowerCase();
    const limitMin = Number(process.env.OWNER_CAPTION_MINUTES_LIMIT || 600);
    const limitAi = Number(process.env.OWNER_AI_REQUESTS_LIMIT || 1000);
    const limitGb = Number(process.env.OWNER_STORAGE_GB_LIMIT || 50);
    const id = `usr-${crypto.randomBytes(6).toString("hex")}`;
    const nowIso = new Date().toISOString();
    const user: StoredUser = {
      id,
      email,
      name: input.name.trim(),
      role: "owner",
      status: "active",
      passwordHash: hashPassword(input.password),
      monthlyCaptionMinutesLimit: Math.max(1, Math.min(10000, Math.round(limitMin))),
      monthlyAiRequestsLimit: Math.max(1, Math.min(10000, Math.round(limitAi))),
      storageLimitBytes: Math.round(Math.max(0.5, limitGb) * 1024 * 1024 * 1024),
      maxVideoSeconds: 600,
      onboardingDone: true,
      preferredFormat: null,
      preferredLanguage: null,
      isDemo: false,
      createdAtIso: nowIso,
      lastLoginAtIso: nowIso,
    };
    db.prepare(
      `INSERT INTO users (
        id, email, name, role, status, password_hash,
        monthly_caption_minutes_limit, monthly_ai_requests_limit,
        storage_limit_bytes, max_video_seconds, onboarding_done,
        is_demo, created_at_iso, last_login_at_iso
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      user.id,
      user.email,
      user.name,
      user.role,
      user.status,
      user.passwordHash,
      user.monthlyCaptionMinutesLimit,
      user.monthlyAiRequestsLimit,
      user.storageLimitBytes,
      user.maxVideoSeconds,
      1,
      0,
      user.createdAtIso,
      user.lastLoginAtIso,
    );
    db.exec("COMMIT");
    clearOneTimeSetupCode();
    return toPublicUser(user);
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function createInvite(input: {
  createdBy: string;
  emailHint?: string;
  monthlyCaptionMinutesLimit?: number;
  monthlyAiRequestsLimit?: number;
  storageLimitBytes?: number;
}): InviteRecord {
  const settings = getAppSettings();
  const invite: InviteRecord = InviteRecordSchema.parse({
    code: crypto.randomBytes(16).toString("base64url"),
    createdBy: input.createdBy,
    ...(input.emailHint?.trim() ? { emailHint: input.emailHint.trim().toLowerCase() } : {}),
    monthlyCaptionMinutesLimit:
      input.monthlyCaptionMinutesLimit ?? settings.memberCaptionMinutesPerMonth,
    monthlyAiRequestsLimit: input.monthlyAiRequestsLimit ?? settings.memberAiRequestsPerMonth,
    storageLimitBytes:
      input.storageLimitBytes ?? Math.round(settings.memberStorageGb * 1024 * 1024 * 1024),
    createdAtIso: new Date().toISOString(),
    expiresAtIso: new Date(Date.now() + INVITE_TTL_MS).toISOString(),
  });
  getDb()
    .prepare(
      `INSERT INTO invites (
        code, created_by, email_hint, monthly_caption_minutes_limit,
        monthly_ai_requests_limit, storage_limit_bytes, created_at_iso, expires_at_iso
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      invite.code,
      invite.createdBy,
      invite.emailHint ?? null,
      invite.monthlyCaptionMinutesLimit,
      invite.monthlyAiRequestsLimit,
      invite.storageLimitBytes,
      invite.createdAtIso,
      invite.expiresAtIso,
    );
  return invite;
}

export function revokeInvite(code: string): boolean {
  const res = getDb()
    .prepare("DELETE FROM invites WHERE code = ? AND used_by IS NULL")
    .run(code);
  return Number(res.changes) > 0;
}

export function registerWithInvite(input: {
  inviteCode: string;
  email: string;
  name: string;
  password: string;
}): PublicUser {
  const genericErr = "Invite code is invalid, expired, already used, or for another email.";
  const db = getDb();
  const settings = getAppSettings();
  db.exec("BEGIN IMMEDIATE");
  try {
    const email = input.email.trim().toLowerCase();
    const code = input.inviteCode.trim();
    const inv = db
      .prepare("SELECT * FROM invites WHERE code = ?")
      .get(code) as Record<string, unknown> | undefined;
    if (!inv || inv.used_by) throw new Error(genericErr);
    if (Date.parse(String(inv.expires_at_iso)) <= Date.now()) throw new Error(genericErr);
    if (typeof inv.email_hint === "string" && inv.email_hint !== email) throw new Error(genericErr);

    const dup = db.prepare("SELECT 1 FROM users WHERE email = ?").get(email);
    if (dup) throw new Error("Could not create account with that email.");

    const nowIso = new Date().toISOString();
    const id = `usr-${crypto.randomBytes(6).toString("hex")}`;
    const user: StoredUser = {
      id,
      email,
      name: input.name.trim(),
      role: "member",
      status: "active",
      passwordHash: hashPassword(input.password),
      monthlyCaptionMinutesLimit: Number(inv.monthly_caption_minutes_limit) || settings.memberCaptionMinutesPerMonth,
      monthlyAiRequestsLimit: Number(inv.monthly_ai_requests_limit) || settings.memberAiRequestsPerMonth,
      storageLimitBytes: Number(inv.storage_limit_bytes) || Math.round(settings.memberStorageGb * 1024 * 1024 * 1024),
      maxVideoSeconds: settings.memberMaxVideoSeconds,
      onboardingDone: false,
      preferredFormat: null,
      preferredLanguage: null,
      isDemo: false,
      createdAtIso: nowIso,
      lastLoginAtIso: nowIso,
    };

    const claim = db
      .prepare("UPDATE invites SET used_by = ?, used_at_iso = ? WHERE code = ? AND used_by IS NULL")
      .run(user.id, nowIso, code);
    if (Number(claim.changes) !== 1) throw new Error(genericErr);

    db.prepare(
      `INSERT INTO users (
        id, email, name, role, status, password_hash,
        monthly_caption_minutes_limit, monthly_ai_requests_limit,
        storage_limit_bytes, max_video_seconds, onboarding_done,
        is_demo, created_at_iso, last_login_at_iso
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      user.id,
      user.email,
      user.name,
      user.role,
      user.status,
      user.passwordHash,
      user.monthlyCaptionMinutesLimit,
      user.monthlyAiRequestsLimit,
      user.storageLimitBytes,
      user.maxVideoSeconds,
      0,
      0,
      nowIso,
      nowIso,
    );
    db.exec("COMMIT");
    return toPublicUser(user);
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function registerPublicUser(input: {
  name: string;
  email: string;
  password: string;
  inviteCode?: string;
}): { user: PublicUser; pending: boolean } {
  const settings = getAppSettings();
  if (!hasOwnerUser()) {
    throw new Error("Workspace setup is not finished yet. Please try again later.");
  }
  const cleanCode = input.inviteCode?.trim() || "";
  if (cleanCode) {
    return {
      user: registerWithInvite({
        inviteCode: cleanCode,
        email: input.email,
        name: input.name,
        password: input.password,
      }),
      pending: false,
    };
  }
  if (settings.signupsPaused) {
    throw new Error("New sign-ups are temporarily paused. Check back soon.");
  }
  if (settings.signupMode === "invite") {
    throw new Error("This studio is currently invite-only. Enter your invite code to join.");
  }

  const email = input.email.trim().toLowerCase();
  const pwCheck = validateStrongPassword(input.password, email);
  if (!pwCheck.ok) {
    throw new Error(pwCheck.error);
  }

  const db = getDb();
  const dup = db.prepare("SELECT 1 FROM users WHERE email = ?").get(email);
  if (dup) {
    throw new Error("Could not create account with that email.");
  }

  const status: UserStatus = settings.signupMode === "approval" ? "pending" : "active";
  const nowIso = new Date().toISOString();
  const user: StoredUser = {
    id: `usr-${crypto.randomBytes(6).toString("hex")}`,
    email,
    name: input.name.trim(),
    role: "member",
    status,
    passwordHash: hashPassword(input.password),
    monthlyCaptionMinutesLimit: settings.memberCaptionMinutesPerMonth,
    monthlyAiRequestsLimit: settings.memberAiRequestsPerMonth,
    storageLimitBytes: Math.round(settings.memberStorageGb * 1024 * 1024 * 1024),
    maxVideoSeconds: settings.memberMaxVideoSeconds,
    onboardingDone: false,
    preferredFormat: null,
    preferredLanguage: null,
    isDemo: false,
    createdAtIso: nowIso,
    lastLoginAtIso: status === "active" ? nowIso : null,
  };

  db.prepare(
    `INSERT INTO users (
      id, email, name, role, status, password_hash,
      monthly_caption_minutes_limit, monthly_ai_requests_limit,
      storage_limit_bytes, max_video_seconds, onboarding_done,
      is_demo, created_at_iso, last_login_at_iso
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    user.id,
    user.email,
    user.name,
    user.role,
    user.status,
    user.passwordHash,
    user.monthlyCaptionMinutesLimit,
    user.monthlyAiRequestsLimit,
    user.storageLimitBytes,
    user.maxVideoSeconds,
    0,
    0,
    nowIso,
    user.lastLoginAtIso,
  );
  return { user: toPublicUser(user), pending: status === "pending" };
}

export function updateUserOnboarding(
  userId: string,
  input: {
    onboardingDone: boolean;
    preferredFormat?: "reel" | "youtube" | null;
    preferredLanguage?: string | null;
  },
): PublicUser | null {
  const db = getDb();
  db.prepare(
    `UPDATE users SET
      onboarding_done = ?,
      preferred_format = COALESCE(?, preferred_format),
      preferred_language = COALESCE(?, preferred_language)
     WHERE id = ?`,
  ).run(
    input.onboardingDone ? 1 : 0,
    input.preferredFormat ?? null,
    input.preferredLanguage ?? null,
    userId,
  );
  const row = db.prepare("SELECT * FROM users WHERE id = ?").get(userId) as
    | Record<string, unknown>
    | undefined;
  return row ? toPublicUser(rowToStoredUser(row)) : null;
}

export function authenticateUser(emailRaw: string, password: string): PublicUser | null {
  const email = emailRaw.trim().toLowerCase();
  const row = getDb()
    .prepare("SELECT * FROM users WHERE email = ?")
    .get(email) as Record<string, unknown> | undefined;
  if (!row) {
    verifyPassword(password, DUMMY_PASSWORD_HASH);
    return null;
  }
  const user = rowToStoredUser(row);
  if (!verifyPassword(password, user.passwordHash)) return null;
  if (user.status !== "active") return null;
  getDb()
    .prepare("UPDATE users SET last_login_at_iso = ? WHERE id = ?")
    .run(new Date().toISOString(), user.id);
  return toPublicUser(user);
}

export async function authenticateUserAsync(
  emailRaw: string,
  password: string,
): Promise<{ user: PublicUser | null; statusReason?: "pending" | "disabled" }> {
  const email = emailRaw.trim().toLowerCase();
  const row = getDb()
    .prepare("SELECT * FROM users WHERE email = ?")
    .get(email) as Record<string, unknown> | undefined;
  if (!row) {
    await verifyPasswordAsync(password, DUMMY_PASSWORD_HASH);
    return { user: null };
  }
  const user = rowToStoredUser(row);
  const ok = await verifyPasswordAsync(password, user.passwordHash);
  if (!ok) return { user: null };
  if (user.status === "pending") return { user: null, statusReason: "pending" };
  if (user.status === "disabled") return { user: null, statusReason: "disabled" };
  getDb()
    .prepare("UPDATE users SET last_login_at_iso = ? WHERE id = ?")
    .run(new Date().toISOString(), user.id);
  return { user: toPublicUser(user) };
}

// --- Persistent SQLite rate limiting (survives restarts) ---
function pruneRateTable(now: number): void {
  const cutoff = now - LOGIN_WINDOW_MS;
  getDb().prepare("DELETE FROM rate_limits WHERE ts_ms < ?").run(cutoff);
}

export function checkLoginRateLimit(
  key: string,
  maxAttempts = LOGIN_MAX_PER_IP_EMAIL,
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const db = getDb();
  const cutoff = now - LOGIN_WINDOW_MS;
  db.prepare("DELETE FROM rate_limits WHERE ts_ms < ?").run(cutoff);
  const row = db
    .prepare("SELECT COUNT(*) AS n, MIN(ts_ms) AS oldest FROM rate_limits WHERE rate_key = ?")
    .get(key) as { n: number; oldest: number | null };
  if (Number(row.n) >= maxAttempts && row.oldest !== null) {
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((LOGIN_WINDOW_MS - (now - Number(row.oldest))) / 1000)),
    };
  }
  return { allowed: true, retryAfterSec: 0 };
}

export function checkMultiLoginRateLimit(
  ip: string,
  email: string,
): { allowed: boolean; retryAfterSec: number } {
  const checks = [
    checkLoginRateLimit(`ip:${ip}`, LOGIN_MAX_PER_IP),
    checkLoginRateLimit(`email:${email}`, LOGIN_MAX_PER_EMAIL),
    checkLoginRateLimit(`ipe:${ip}:${email}`, LOGIN_MAX_PER_IP_EMAIL),
  ];
  for (const c of checks) {
    if (!c.allowed) return c;
  }
  return { allowed: true, retryAfterSec: 0 };
}

export function recordFailedLogin(key: string): void {
  const now = Date.now();
  pruneRateTable(now);
  getDb().prepare("INSERT INTO rate_limits (rate_key, ts_ms) VALUES (?, ?)").run(key, now);
}

export function recordMultiFailedLogin(ip: string, email: string): void {
  recordFailedLogin(`ip:${ip}`);
  recordFailedLogin(`email:${email}`);
  recordFailedLogin(`ipe:${ip}:${email}`);
}

export function clearFailedLogins(key: string): void {
  getDb().prepare("DELETE FROM rate_limits WHERE rate_key = ?").run(key);
}

export function clearMultiFailedLogins(ip: string, email: string): void {
  clearFailedLogins(`ipe:${ip}:${email}`);
  clearFailedLogins(`email:${email}`);
}

export function getClientIp(req: Request): string {
  const trustProxy = process.env.FIRSTTAKE_TRUST_PROXY === "1";
  if (trustProxy || req.headers.get("cf-ray")) {
    const cf = req.headers.get("cf-connecting-ip")?.trim();
    if (cf) return cf;
  }
  if (trustProxy) {
    const fwd = req.headers.get("x-forwarded-for");
    if (fwd) {
      const parts = fwd
        .split(",")
        .map((p) => p.trim())
        .filter(Boolean);
      if (parts.length > 0) return parts[parts.length - 1]!;
    }
    const real = req.headers.get("x-real-ip")?.trim();
    if (real) return real;
  }
  return "local";
}

// --- Monthly caption minute, global daily/monthly cap, AI request & disk storage quotas ---
const reservationGlobal = globalThis as typeof globalThis & {
  __firsttakeCaptionReservations?: Map<string, number>;
};

function getCaptionReservations(): Map<string, number> {
  if (!reservationGlobal.__firsttakeCaptionReservations) {
    reservationGlobal.__firsttakeCaptionReservations = new Map();
  }
  return reservationGlobal.__firsttakeCaptionReservations;
}

export function getReservedCaptionSeconds(userId: string): number {
  let sum = 0;
  for (const [k, sec] of getCaptionReservations().entries()) {
    if (k.startsWith(`${userId}:`)) sum += sec;
  }
  return sum;
}

export function getGlobalReservedCaptionSeconds(): number {
  let sum = 0;
  for (const sec of getCaptionReservations().values()) {
    sum += sec;
  }
  return sum;
}

export function checkGlobalCaptionCap(extraSec: number): { ok: true } | { ok: false; error: string } {
  const settings = getAppSettings();
  if (settings.sarvamPaused) {
    return {
      ok: false,
      error: "Cloud captions are temporarily paused by the studio owner. You can still edit manually or export.",
    };
  }
  const reserved = getGlobalReservedCaptionSeconds();
  const dailyUsed = getGlobalDailyCaptionSeconds() + reserved + extraSec;
  if (dailyUsed / 60 > settings.globalDailyCaptionMinutesCap) {
    return {
      ok: false,
      error: "Today's shared caption limit has been reached. Please try again tomorrow (resets at 00:00 UTC).",
    };
  }
  const monthlyUsed = getGlobalMonthlyCaptionSeconds() + reserved + extraSec;
  if (monthlyUsed / 60 > settings.globalMonthlyCaptionMinutesCap) {
    return {
      ok: false,
      error: "This month's shared caption limit has been reached. Please check back next month.",
    };
  }
  return { ok: true };
}

export function reserveCaptionSeconds(
  user: PublicUser,
  estSec: number,
): { reservationId: string } | null {
  const cleanSec = Math.max(1, Number.isFinite(estSec) ? estSec : 60);
  const usage = getUserQuotaUsage(user);
  const reserved = getReservedCaptionSeconds(user.id);
  if ((usage.captionSecondsUsed + reserved + cleanSec) / 60 > usage.monthlyCaptionMinutesLimit) {
    return null;
  }
  const reservationId = `${user.id}:${crypto.randomBytes(6).toString("hex")}`;
  getCaptionReservations().set(reservationId, cleanSec);
  return { reservationId };
}

export function releaseCaptionReservation(reservationId: string): void {
  getCaptionReservations().delete(reservationId);
}

function dirBytes(dir: string): number {
  let total = 0;
  try {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) total += dirBytes(full);
      else if (entry.isFile()) total += fs.statSync(full).size;
    }
  } catch {
    return total;
  }
  return total;
}

export function computeUserStorageBytes(user: PublicUser): number {
  let total = 0;
  const projectsDir = getProjectsDir();
  if (fs.existsSync(projectsDir)) {
    for (const entry of fs.readdirSync(projectsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const p = readProject(entry.name);
      if (p && isOwnerOfProject(user, p)) {
        total += dirBytes(path.join(projectsDir, entry.name));
      }
    }
  }
  const trashDir = getTrashDir();
  if (fs.existsSync(trashDir)) {
    for (const entry of fs.readdirSync(trashDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const metaPath = path.join(trashDir, entry.name, ".trash-meta.json");
      if (!fs.existsSync(metaPath)) continue;
      try {
        const meta = JSON.parse(fs.readFileSync(metaPath, "utf8")) as { ownerId?: string };
        const owned = meta.ownerId ? meta.ownerId === user.id : user.role === "owner";
        if (owned) total += dirBytes(path.join(trashDir, entry.name));
      } catch {
        // Ignore unreadable metadata.
      }
    }
  }
  return total;
}

export interface QuotaSummary {
  month: string;
  captionSecondsUsed: number;
  captionMinutesUsed: number;
  monthlyCaptionMinutesLimit: number;
  aiRequestsUsed: number;
  monthlyAiRequestsLimit: number;
  storageBytesUsed: number;
  storageLimitBytes: number;
  maxVideoSeconds: number;
  exportsCount: number;
}

export function getUserQuotaUsage(user: PublicUser): QuotaSummary {
  const month = currentMonthKey();
  const row = getDb()
    .prepare(
      "SELECT caption_seconds_used, ai_requests_used, exports_count FROM usage_monthly WHERE user_id = ? AND month = ?",
    )
    .get(user.id, month) as
    | { caption_seconds_used: number; ai_requests_used: number; exports_count: number }
    | undefined;
  const secs = Number(row?.caption_seconds_used ?? 0);
  return {
    month,
    captionSecondsUsed: secs,
    captionMinutesUsed: Number((secs / 60).toFixed(1)),
    monthlyCaptionMinutesLimit: user.monthlyCaptionMinutesLimit,
    aiRequestsUsed: Number(row?.ai_requests_used ?? 0),
    monthlyAiRequestsLimit: user.monthlyAiRequestsLimit ?? 150,
    storageBytesUsed: computeUserStorageBytes(user),
    storageLimitBytes: user.storageLimitBytes,
    maxVideoSeconds: user.maxVideoSeconds ?? (user.role === "owner" ? 600 : 180),
    exportsCount: Number(row?.exports_count ?? 0),
  };
}

export function recordCaptionUsage(userId: string, seconds: number): void {
  if (!Number.isFinite(seconds) || seconds <= 0) return;
  const month = currentMonthKey();
  const nowIso = new Date().toISOString();
  getDb()
    .prepare(
      `INSERT INTO usage_monthly (user_id, month, caption_seconds_used, ai_requests_used, exports_count, updated_at_iso)
       VALUES (?, ?, ?, 0, 0, ?)
       ON CONFLICT(user_id, month) DO UPDATE SET
         caption_seconds_used = ROUND(caption_seconds_used + excluded.caption_seconds_used, 2),
         updated_at_iso = excluded.updated_at_iso`,
    )
    .run(userId, month, Number(seconds.toFixed(2)), nowIso);
  recordGlobalCaptionSeconds(seconds);
}

export function tryConsumeAiRequestQuota(user: PublicUser): boolean {
  const month = currentMonthKey();
  const nowIso = new Date().toISOString();
  const limit = user.monthlyAiRequestsLimit ?? 150;
  const db = getDb();
  db.exec("BEGIN IMMEDIATE");
  try {
    const row = db
      .prepare("SELECT ai_requests_used FROM usage_monthly WHERE user_id = ? AND month = ?")
      .get(user.id, month) as { ai_requests_used: number } | undefined;
    const used = Number(row?.ai_requests_used ?? 0);
    if (used >= limit) {
      db.exec("ROLLBACK");
      return false;
    }
    db.prepare(
      `INSERT INTO usage_monthly (user_id, month, caption_seconds_used, ai_requests_used, exports_count, updated_at_iso)
       VALUES (?, ?, 0, 1, 0, ?)
       ON CONFLICT(user_id, month) DO UPDATE SET
         ai_requests_used = ai_requests_used + 1,
         updated_at_iso = excluded.updated_at_iso`,
    ).run(user.id, month, nowIso);
    db.exec("COMMIT");
    return true;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function recordExportUsage(userId: string): void {
  const month = currentMonthKey();
  const nowIso = new Date().toISOString();
  getDb()
    .prepare(
      `INSERT INTO usage_monthly (user_id, month, caption_seconds_used, ai_requests_used, exports_count, updated_at_iso)
       VALUES (?, ?, 0, 0, 1, ?)
       ON CONFLICT(user_id, month) DO UPDATE SET
         exports_count = exports_count + 1,
         updated_at_iso = excluded.updated_at_iso`,
    )
    .run(userId, month, nowIso);
}

/** Permanently deletes a user account, all their projects, media, trash, sessions, kv, and usage rows. */
export function deleteUserAndAllData(userId: string): { deletedProjects: number } {
  const db = getDb();
  const target = readUsers().find((u) => u.id === userId);
  if (!target) throw new Error("Account not found.");
  if (target.role === "owner") {
    throw new Error("The owner account cannot be deleted from inside the app.");
  }

  let deletedProjects = 0;
  // Remove project directories owned by this user.
  const projects = listProjects().filter((p) => p.ownerId === userId);
  const projectsDir = getProjectsDir();
  for (const p of projects) {
    const dir = path.join(projectsDir, p.id);
    if (fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
      deletedProjects += 1;
    }
  }
  // Remove trashed directories owned by this user.
  const trashDir = getTrashDir();
  if (fs.existsSync(trashDir)) {
    for (const entry of fs.readdirSync(trashDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const metaPath = path.join(trashDir, entry.name, ".trash-meta.json");
      if (!fs.existsSync(metaPath)) continue;
      try {
        const meta = JSON.parse(fs.readFileSync(metaPath, "utf8")) as { ownerId?: string };
        if (meta.ownerId === userId) {
          fs.rmSync(path.join(trashDir, entry.name), { recursive: true, force: true });
          deletedProjects += 1;
        }
      } catch {
        // Skip unreadable metadata.
      }
    }
  }
  // Clean legacy per-user files if present.
  const safe = userId.replace(/[^a-zA-Z0-9_-]/g, "_");
  for (const legacy of [
    path.join(getDataRoot(), "brands", `${safe}.json`),
    path.join(getDataRoot(), "dictionaries", `${safe}.json`),
    path.join(getDataRoot(), "accuracy", `${safe}.json`),
    path.join(getDataRoot(), "tmp-imports", safe),
  ]) {
    try {
      fs.rmSync(legacy, { recursive: true, force: true });
    } catch {
      // Ignore missing files.
    }
  }

  db.exec("BEGIN IMMEDIATE");
  try {
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
    db.prepare("DELETE FROM projects WHERE owner_id = ?").run(userId);
    db.prepare("DELETE FROM jobs WHERE owner_id = ?").run(userId);
    db.prepare("DELETE FROM usage_monthly WHERE user_id = ?").run(userId);
    deleteUserKv(userId);
    db.prepare("DELETE FROM users WHERE id = ?").run(userId);
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  return { deletedProjects };
}

export function adminUpdateUser(
  userId: string,
  patch: {
    status?: UserStatus;
    monthlyCaptionMinutesLimit?: number;
    monthlyAiRequestsLimit?: number;
    storageLimitBytes?: number;
    maxVideoSeconds?: number;
  },
): PublicUser | null {
  const db = getDb();
  const row = db.prepare("SELECT * FROM users WHERE id = ?").get(userId) as
    | Record<string, unknown>
    | undefined;
  if (!row) return null;
  const user = rowToStoredUser(row);
  if (user.role === "owner" && patch.status === "disabled") {
    throw new Error("The owner account cannot be disabled.");
  }
  const nextStatus = patch.status ?? user.status;
  db.prepare(
    `UPDATE users SET
      status = ?,
      monthly_caption_minutes_limit = ?,
      monthly_ai_requests_limit = ?,
      storage_limit_bytes = ?,
      max_video_seconds = ?
     WHERE id = ?`,
  ).run(
    nextStatus,
    patch.monthlyCaptionMinutesLimit ?? user.monthlyCaptionMinutesLimit,
    patch.monthlyAiRequestsLimit ?? user.monthlyAiRequestsLimit,
    patch.storageLimitBytes ?? user.storageLimitBytes,
    patch.maxVideoSeconds ?? user.maxVideoSeconds,
    userId,
  );
  if (nextStatus !== "active") {
    revokeAllUserSessions(userId);
  }
  const updated = db.prepare("SELECT * FROM users WHERE id = ?").get(userId) as Record<
    string,
    unknown
  >;
  return toPublicUser(rowToStoredUser(updated));
}

export function adminResetUserPassword(userId: string): { tempPassword: string } {
  const db = getDb();
  const row = db.prepare("SELECT id, role FROM users WHERE id = ?").get(userId) as
    | { id: string; role: string }
    | undefined;
  if (!row) throw new Error("User not found.");
  const tempPassword = generateTempPassword();
  db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(
    hashPassword(tempPassword),
    userId,
  );
  revokeAllUserSessions(userId);
  return { tempPassword };
}

export interface AdminUserSummary extends PublicUser {
  projectCount: number;
  captionMinutesUsed: number;
  aiRequestsUsed: number;
  exportsCount: number;
  storageBytesUsed: number;
}

export function adminListUsers(): AdminUserSummary[] {
  const users = readUsers().map(toPublicUser);
  const allProjects = listProjects();
  return users.map((u) => {
    const usage = getUserQuotaUsage(u);
    const projectCount = allProjects.filter((p) => isOwnerOfProject(u, p)).length;
    return {
      ...u,
      projectCount,
      captionMinutesUsed: usage.captionMinutesUsed,
      aiRequestsUsed: usage.aiRequestsUsed,
      exportsCount: usage.exportsCount,
      storageBytesUsed: usage.storageBytesUsed,
    };
  });
}

export function formatFriendlyServiceError(err: unknown): { message: string; status: number } {
  const raw =
    err instanceof Error
      ? err.message
      : err && typeof err === "object" && typeof (err as { message?: unknown }).message === "string"
        ? String((err as { message: string }).message)
        : String(err);
  const code = (err as NodeJS.ErrnoException | null)?.code;
  if (code === "ENOSPC" || /ENOSPC|no space left on device/i.test(raw)) {
    return {
      message: "Server storage is full. Free up disk space or delete old exports and try again.",
      status: 507,
    };
  }
  if (/HTTP 402|insufficient.*credit|quota exceeded|payment required/i.test(raw)) {
    return {
      message: "Speech service credits are exhausted. Ask the workspace owner to top up.",
      status: 402,
    };
  }
  if (/HTTP 429|rate limit|too many requests/i.test(raw)) {
    return {
      message: "Too many requests right now. Wait a moment and try again.",
      status: 429,
    };
  }
  if (/fetch failed|ECONNRESET|ETIMEDOUT|ENOTFOUND|network|timed out|unreachable/i.test(raw)) {
    return {
      message: "Could not reach the speech service. Check your internet connection and retry.",
      status: 503,
    };
  }
  if (/SARVAM_API_KEY|api.?key/i.test(raw)) {
    return {
      message: "Speech service key is not configured on this server. Check your .env file.",
      status: 503,
    };
  }
  if (/cancelled|canceled/i.test(raw)) {
    return { message: "Cancelled.", status: 499 };
  }
  if (
    /^(No |Enter |Invalid |That |Selected |File |Unsupported |Storage |Monthly |Today's |This month's |Cloud captions |Upload |Chunk |Owner |Invite |Could not |Project |New sign-ups |This studio |Avoid |Use a password |Mix at least |Password must |Account |The owner |User not found)/.test(
      raw,
    )
  ) {
    return { message: raw, status: 400 };
  }
  return { message: "Something went wrong. Please try again.", status: 500 };
}

export function verifyOwnerSetupAccess(req: Request, provided: string): boolean {
  const envToken = process.env.FIRSTTAKE_ADMIN_SETUP_TOKEN?.trim();
  const clean = provided.trim();
  if (envToken) {
    const a = Buffer.from(clean);
    const b = Buffer.from(envToken);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  if (isDirectLoopbackRequest(req)) {
    return true;
  }
  const oneTime = getOrCreateOneTimeSetupCode();
  if (!oneTime || !clean) return false;
  const a = Buffer.from(clean);
  const b = Buffer.from(oneTime);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function verifyAdminSetupToken(provided: string): boolean {
  const expected = process.env.FIRSTTAKE_ADMIN_SETUP_TOKEN?.trim();
  if (!expected) return false;
  const a = Buffer.from(provided.trim());
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
