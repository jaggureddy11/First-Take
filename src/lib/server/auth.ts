import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { z } from "zod";
import { BrandKitSchema, DEFAULT_BRAND_KIT, type BrandKit } from "@/lib/schemas/brand";
import type { Project } from "@/lib/schemas/project";
import { assertSameOrigin, isDirectLoopbackRequest } from "@/lib/server/csrf";
import {
  getDataRoot,
  getDictionaryPath,
  getGlobalBrand,
  getProjectsDir,
  getTrashDir,
  readProject,
  writeFileAtomic,
  writeJsonAtomic,
} from "@/lib/server/project-store";

export const SESSION_COOKIE = "firsttake_session";
const SESSION_MAX_AGE_SEC = 30 * 24 * 60 * 60; // 30 days
const MAX_SESSIONS_PER_USER = 20;
const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const LOGIN_MAX_PER_IP_EMAIL = 8;
const LOGIN_MAX_PER_EMAIL = 12;
const LOGIN_MAX_PER_IP = 30;
const LOGIN_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const RATE_MAP_MAX_KEYS = 10_000;
const DUMMY_PASSWORD_HASH =
  "scrypt$00000000000000000000000000000000$00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000";

export const UserRoleSchema = z.enum(["owner", "member"]);
export type UserRole = z.infer<typeof UserRoleSchema>;

export const StoredUserSchema = z.object({
  id: z.string().min(1).regex(/^[a-zA-Z0-9_-]+$/),
  email: z.string().email(),
  name: z.string().min(1).max(80),
  role: UserRoleSchema,
  passwordHash: z.string().min(10),
  monthlyCaptionMinutesLimit: z.number().int().min(1).max(10000),
  monthlyAiRequestsLimit: z.number().int().min(1).max(10000).default(150),
  storageLimitBytes: z.number().int().min(1024 * 1024),
  createdAtIso: z.string(),
});
export type StoredUser = z.infer<typeof StoredUserSchema>;

export type PublicUser = Omit<StoredUser, "passwordHash">;

const SessionRecordSchema = z.object({
  tokenHash: z.string().min(16),
  userId: z.string().min(1),
  createdAtIso: z.string(),
  expiresAtIso: z.string(),
});
type SessionRecord = z.infer<typeof SessionRecordSchema>;

const InviteRecordSchema = z.object({
  code: z.string().min(12),
  createdBy: z.string().min(1),
  emailHint: z.string().optional(),
  monthlyCaptionMinutesLimit: z.number().int().min(1).max(10000).default(60),
  monthlyAiRequestsLimit: z.number().int().min(1).max(10000).default(150),
  storageLimitBytes: z.number().int().min(1024 * 1024).default(5 * 1024 * 1024 * 1024),
  createdAtIso: z.string(),
  expiresAtIso: z.string(),
  usedBy: z.string().optional(),
  usedAtIso: z.string().optional(),
});
export type InviteRecord = z.infer<typeof InviteRecordSchema>;

const UsageRecordSchema = z.object({
  captionSecondsUsed: z.number().min(0).default(0),
  aiRequestsUsed: z.number().int().min(0).default(0),
  exportsCount: z.number().int().min(0).default(0),
  updatedAtIso: z.string(),
});
type UsageRecord = z.infer<typeof UsageRecordSchema>;

function getAuthDir(): string {
  const dir = path.join(getDataRoot(), "auth");
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  return dir;
}
function getUsersPath(): string {
  return path.join(getAuthDir(), "users.json");
}
function getSessionsPath(): string {
  return path.join(getAuthDir(), "sessions.json");
}
function getInvitesPath(): string {
  return path.join(getAuthDir(), "invites.json");
}
function getUsagePath(): string {
  return path.join(getAuthDir(), "usage.json");
}
function getSetupCodePath(): string {
  return path.join(getAuthDir(), ".setup-code");
}
function getAuthLockPath(): string {
  return path.join(getAuthDir(), ".auth.lock");
}
function getDictionariesDir(): string {
  return path.join(getDataRoot(), "dictionaries");
}
export function getUserBrandPath(userId: string): string {
  const safe = userId.replace(/[^a-zA-Z0-9_-]/g, "_");
  return path.join(getDataRoot(), "brands", `${safe}.json`);
}

function writeSecretJson(filePath: string, data: unknown): void {
  writeJsonAtomic(filePath, data);
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // Non-fatal on filesystems without POSIX chmod.
  }
}

function withAuthLock<T>(fn: () => T): T {
  const lockPath = getAuthLockPath();
  let fd: number | null = null;
  const deadline = Date.now() + 2000;
  while (fd === null) {
    try {
      fd = fs.openSync(lockPath, "wx", 0o600);
    } catch (err) {
      const e = err as NodeJS.ErrnoException;
      if (e.code === "EEXIST") {
        // Reclaim stale lock older than 10 seconds.
        try {
          const st = fs.statSync(lockPath);
          if (Date.now() - st.mtimeMs > 10_000) {
            fs.rmSync(lockPath, { force: true });
            continue;
          }
        } catch {
          continue;
        }
        if (Date.now() > deadline) {
          throw new Error("Account store busy. Please retry.");
        }
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
        continue;
      }
      throw err;
    }
  }
  try {
    return fn();
  } finally {
    try {
      fs.closeSync(fd);
    } catch {
      // Ignore close error.
    }
    try {
      fs.rmSync(lockPath, { force: true });
    } catch {
      // Ignore unlock error.
    }
  }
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
    // Ignore on non-POSIX fs.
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

export function getUserBrand(user: Pick<PublicUser, "id" | "role">): BrandKit {
  const userPath = getUserBrandPath(user.id);
  if (fs.existsSync(userPath)) {
    try {
      const parsed = BrandKitSchema.safeParse(JSON.parse(fs.readFileSync(userPath, "utf8")));
      if (parsed.success) return parsed.data;
    } catch {
      // Fall through cleanly.
    }
  }
  return user.role === "owner" ? getGlobalBrand() : DEFAULT_BRAND_KIT;
}

export function getUserDictionaryPath(userId: string): string {
  const safe = userId.replace(/[^a-zA-Z0-9_-]/g, "_");
  return path.join(getDictionariesDir(), `${safe}.json`);
}

export function readUserDictionary(user: Pick<PublicUser, "id" | "role">): Record<string, string> {
  const perUserPath = getUserDictionaryPath(user.id);
  const target = fs.existsSync(perUserPath)
    ? perUserPath
    : user.role === "owner" && fs.existsSync(getDictionaryPath())
      ? getDictionaryPath()
      : null;
  if (!target) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(target, "utf8")) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (k === "__proto__" || k === "constructor" || k === "prototype") continue;
      if (typeof v === "string" && k.trim() && v.trim()) out[k.trim()] = v.trim();
    }
    return out;
  } catch {
    return {};
  }
}

export function writeUserDictionary(userId: string, dict: Record<string, string>): void {
  writeSecretJson(getUserDictionaryPath(userId), dict);
}

function readJsonArray<T>(filePath: string, schema: z.ZodType<T>): T[] {
  try {
    if (!fs.existsSync(filePath)) return [];
    const raw = JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown;
    if (!Array.isArray(raw)) return [];
    const out: T[] = [];
    for (const item of raw) {
      const p = schema.safeParse(item);
      if (p.success) out.push(p.data);
    }
    return out;
  } catch {
    return [];
  }
}

export function readUsers(): StoredUser[] {
  return readJsonArray(getUsersPath(), StoredUserSchema);
}
export function hasAnyUsers(): boolean {
  return readUsers().length > 0;
}
function saveUsers(users: StoredUser[]): void {
  writeSecretJson(getUsersPath(), users);
}
function readSessions(): SessionRecord[] {
  const now = Date.now();
  return readJsonArray(getSessionsPath(), SessionRecordSchema).filter(
    (s) => Date.parse(s.expiresAtIso) > now,
  );
}
function saveSessions(sessions: SessionRecord[]): void {
  writeSecretJson(getSessionsPath(), sessions);
}
export function readInvites(): InviteRecord[] {
  return readJsonArray(getInvitesPath(), InviteRecordSchema);
}
function saveInvites(invites: InviteRecord[]): void {
  writeSecretJson(getInvitesPath(), invites);
}

function toPublicUser(u: StoredUser): PublicUser {
  const { passwordHash: _omit, ...rest } = u;
  void _omit;
  return rest;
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

export function createSession(userId: string): { rawToken: string; expiresAtIso: string } {
  const rawToken = crypto.randomBytes(32).toString("base64url");
  const expiresAtIso = new Date(Date.now() + SESSION_MAX_AGE_SEC * 1000).toISOString();
  withAuthLock(() => {
    const sessions = readSessions();
    // Cap active sessions per user to prevent unbounded growth.
    const mine = sessions.filter((s) => s.userId === userId);
    const others = sessions.filter((s) => s.userId !== userId);
    mine.push({
      tokenHash: hashSessionToken(rawToken),
      userId,
      createdAtIso: new Date().toISOString(),
      expiresAtIso,
    });
    const cappedMine = mine.slice(-MAX_SESSIONS_PER_USER);
    saveSessions([...others, ...cappedMine]);
  });
  return { rawToken, expiresAtIso };
}

export function revokeSessionToken(rawToken: string | null): void {
  if (!rawToken) return;
  const target = hashSessionToken(rawToken);
  withAuthLock(() => {
    const sessions = readSessions().filter((s) => s.tokenHash !== target);
    saveSessions(sessions);
  });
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
  const session = readSessions().find((s) => s.tokenHash === targetHash);
  if (!session) return null;
  const user = readUsers().find((u) => u.id === session.userId);
  return user ? toPublicUser(user) : null;
}

export function isOwnerOfProject(user: PublicUser, project: Project): boolean {
  if (project.ownerId) return project.ownerId === user.id;
  // Legacy projects created before Stage 4 auth belong strictly to the owner account.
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
    // Return 404 for both missing and cross-user IDs so project existence is never leaked.
    return { response: NextResponse.json({ error: "Project not found" }, { status: 404 }) };
  }
  return { user: auth.user, project };
}

export function createOwnerUser(input: {
  email: string;
  name: string;
  password: string;
}): PublicUser {
  return withAuthLock(() => {
    if (hasAnyUsers()) {
      throw new Error("Owner account already exists. Registration is invite-only.");
    }
    const email = input.email.trim().toLowerCase();
    const limitMin = Number(process.env.OWNER_CAPTION_MINUTES_LIMIT || 600);
    const limitAi = Number(process.env.OWNER_AI_REQUESTS_LIMIT || 1000);
    const limitGb = Number(process.env.OWNER_STORAGE_GB_LIMIT || 50);
    const user: StoredUser = StoredUserSchema.parse({
      id: `usr-${crypto.randomBytes(6).toString("hex")}`,
      email,
      name: input.name.trim(),
      role: "owner",
      passwordHash: hashPassword(input.password),
      monthlyCaptionMinutesLimit: Math.max(1, Math.min(10000, Math.round(limitMin))),
      monthlyAiRequestsLimit: Math.max(1, Math.min(10000, Math.round(limitAi))),
      storageLimitBytes: Math.round(Math.max(0.5, limitGb) * 1024 * 1024 * 1024),
      createdAtIso: new Date().toISOString(),
    });
    saveUsers([user]);
    clearOneTimeSetupCode();
    return toPublicUser(user);
  });
}

export function createInvite(input: {
  createdBy: string;
  emailHint?: string;
  monthlyCaptionMinutesLimit?: number;
  monthlyAiRequestsLimit?: number;
  storageLimitBytes?: number;
}): InviteRecord {
  const defaultMin = Number(process.env.DEFAULT_MEMBER_CAPTION_MINUTES || 60);
  const defaultAi = Number(process.env.DEFAULT_MEMBER_AI_REQUESTS || 150);
  const defaultGb = Number(process.env.DEFAULT_MEMBER_STORAGE_GB || 5);
  return withAuthLock(() => {
    const invite: InviteRecord = InviteRecordSchema.parse({
      code: crypto.randomBytes(16).toString("base64url"),
      createdBy: input.createdBy,
      ...(input.emailHint?.trim() ? { emailHint: input.emailHint.trim().toLowerCase() } : {}),
      monthlyCaptionMinutesLimit: input.monthlyCaptionMinutesLimit ?? defaultMin,
      monthlyAiRequestsLimit: input.monthlyAiRequestsLimit ?? defaultAi,
      storageLimitBytes: input.storageLimitBytes ?? Math.round(defaultGb * 1024 * 1024 * 1024),
      createdAtIso: new Date().toISOString(),
      expiresAtIso: new Date(Date.now() + INVITE_TTL_MS).toISOString(),
    });
    const invites = readInvites();
    invites.push(invite);
    saveInvites(invites);
    return invite;
  });
}

export function revokeInvite(code: string): boolean {
  return withAuthLock(() => {
    const invites = readInvites();
    const next = invites.filter((i) => !(i.code === code && !i.usedBy));
    if (next.length === invites.length) return false;
    saveInvites(next);
    return true;
  });
}

export function registerWithInvite(input: {
  inviteCode: string;
  email: string;
  name: string;
  password: string;
}): PublicUser {
  const genericErr = "Invite code is invalid, expired, already used, or for another email.";
  return withAuthLock(() => {
    const email = input.email.trim().toLowerCase();
    const invites = readInvites();
    const code = input.inviteCode.trim();
    const idx = invites.findIndex((i) => i.code === code);
    if (idx < 0) throw new Error(genericErr);
    const inv = invites[idx]!;
    if (inv.usedBy) throw new Error(genericErr);
    if (Date.parse(inv.expiresAtIso) <= Date.now()) throw new Error(genericErr);
    if (inv.emailHint && inv.emailHint !== email) throw new Error(genericErr);

    const users = readUsers();
    if (users.some((u) => u.email === email)) {
      throw new Error("Could not create account with that email.");
    }

    const user: StoredUser = StoredUserSchema.parse({
      id: `usr-${crypto.randomBytes(6).toString("hex")}`,
      email,
      name: input.name.trim(),
      role: "member",
      passwordHash: hashPassword(input.password),
      monthlyCaptionMinutesLimit: inv.monthlyCaptionMinutesLimit,
      monthlyAiRequestsLimit: inv.monthlyAiRequestsLimit,
      storageLimitBytes: inv.storageLimitBytes,
      createdAtIso: new Date().toISOString(),
    });
    // Mark invite used BEFORE writing user so a crash never leaves a reusable invite.
    const nextInvites = [...invites];
    nextInvites[idx] = { ...inv, usedBy: user.id, usedAtIso: new Date().toISOString() };
    saveInvites(nextInvites);
    try {
      users.push(user);
      saveUsers(users);
    } catch (err) {
      saveInvites(invites);
      throw err;
    }
    return toPublicUser(user);
  });
}

export function authenticateUser(emailRaw: string, password: string): PublicUser | null {
  const email = emailRaw.trim().toLowerCase();
  const user = readUsers().find((u) => u.email === email);
  if (!user) {
    verifyPassword(password, DUMMY_PASSWORD_HASH);
    return null;
  }
  if (!verifyPassword(password, user.passwordHash)) return null;
  return toPublicUser(user);
}

export async function authenticateUserAsync(emailRaw: string, password: string): Promise<PublicUser | null> {
  const email = emailRaw.trim().toLowerCase();
  const user = readUsers().find((u) => u.email === email);
  if (!user) {
    await verifyPasswordAsync(password, DUMMY_PASSWORD_HASH);
    return null;
  }
  const ok = await verifyPasswordAsync(password, user.passwordHash);
  return ok ? toPublicUser(user) : null;
}

// --- Bounded multi-key login rate limiting ---
const rateGlobal = globalThis as typeof globalThis & {
  __firsttakeLoginAttempts?: Map<string, number[]>;
};

function getRateMap(): Map<string, number[]> {
  if (!rateGlobal.__firsttakeLoginAttempts) {
    rateGlobal.__firsttakeLoginAttempts = new Map();
  }
  return rateGlobal.__firsttakeLoginAttempts;
}

function pruneRateMap(map: Map<string, number[]>, now: number): void {
  if (map.size < 500) return;
  for (const [k, ts] of map.entries()) {
    const kept = ts.filter((t) => now - t < LOGIN_WINDOW_MS);
    if (kept.length === 0) map.delete(k);
    else map.set(k, kept);
  }
  while (map.size > RATE_MAP_MAX_KEYS) {
    const firstKey = map.keys().next().value;
    if (!firstKey) break;
    map.delete(firstKey);
  }
}

export function checkLoginRateLimit(
  key: string,
  maxAttempts = LOGIN_MAX_PER_IP_EMAIL,
): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const map = getRateMap();
  pruneRateMap(map, now);
  const recent = (map.get(key) ?? []).filter((t) => now - t < LOGIN_WINDOW_MS);
  if (recent.length === 0) map.delete(key);
  else map.set(key, recent);
  if (recent.length >= maxAttempts) {
    const oldest = recent[0]!;
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((LOGIN_WINDOW_MS - (now - oldest)) / 1000)),
    };
  }
  return { allowed: true, retryAfterSec: 0 };
}

export function checkMultiLoginRateLimit(ip: string, email: string): { allowed: boolean; retryAfterSec: number } {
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
  const map = getRateMap();
  const now = Date.now();
  pruneRateMap(map, now);
  const recent = (map.get(key) ?? []).filter((t) => now - t < LOGIN_WINDOW_MS);
  recent.push(now);
  map.set(key, recent);
}

export function recordMultiFailedLogin(ip: string, email: string): void {
  recordFailedLogin(`ip:${ip}`);
  recordFailedLogin(`email:${email}`);
  recordFailedLogin(`ipe:${ip}:${email}`);
}

export function clearFailedLogins(key: string): void {
  getRateMap().delete(key);
}

export function clearMultiFailedLogins(ip: string, email: string): void {
  clearFailedLogins(`ipe:${ip}:${email}`);
  clearFailedLogins(`email:${email}`);
}

/**
 * Extracts client IP safely: only trusts proxy headers when FIRSTTAKE_TRUST_PROXY=1
 * (or running behind Cloudflare Quick Tunnel with cf-connecting-ip + cf-ray).
 */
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
      // Rightmost hop appended by the trusted reverse proxy.
      if (parts.length > 0) return parts[parts.length - 1]!;
    }
    const real = req.headers.get("x-real-ip")?.trim();
    if (real) return real;
  }
  return "local";
}

// --- Monthly caption minute, AI request & disk storage quotas + reservations ---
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

export function reserveCaptionSeconds(user: PublicUser, estSec: number): { reservationId: string } | null {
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

function currentMonthKey(): string {
  return new Date().toISOString().slice(0, 7); // YYYY-MM
}

function readUsageMap(): Record<string, UsageRecord> {
  try {
    const p = getUsagePath();
    if (!fs.existsSync(p)) return {};
    const raw = JSON.parse(fs.readFileSync(p, "utf8")) as Record<string, unknown>;
    const out: Record<string, UsageRecord> = {};
    for (const [k, v] of Object.entries(raw)) {
      const parsed = UsageRecordSchema.safeParse(v);
      if (parsed.success) out[k] = parsed.data;
    }
    return out;
  } catch {
    return {};
  }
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
  exportsCount: number;
}

export function getUserQuotaUsage(user: PublicUser): QuotaSummary {
  const month = currentMonthKey();
  const usageMap = readUsageMap();
  const rec = usageMap[`${user.id}:${month}`];
  const secs = rec?.captionSecondsUsed ?? 0;
  return {
    month,
    captionSecondsUsed: secs,
    captionMinutesUsed: Number((secs / 60).toFixed(1)),
    monthlyCaptionMinutesLimit: user.monthlyCaptionMinutesLimit,
    aiRequestsUsed: rec?.aiRequestsUsed ?? 0,
    monthlyAiRequestsLimit: user.monthlyAiRequestsLimit ?? 150,
    storageBytesUsed: computeUserStorageBytes(user),
    storageLimitBytes: user.storageLimitBytes,
    exportsCount: rec?.exportsCount ?? 0,
  };
}

export function recordCaptionUsage(userId: string, seconds: number): void {
  if (!Number.isFinite(seconds) || seconds <= 0) return;
  const month = currentMonthKey();
  const key = `${userId}:${month}`;
  withAuthLock(() => {
    const map = readUsageMap();
    const cur = map[key] ?? {
      captionSecondsUsed: 0,
      aiRequestsUsed: 0,
      exportsCount: 0,
      updatedAtIso: new Date().toISOString(),
    };
    map[key] = {
      ...cur,
      captionSecondsUsed: Number((cur.captionSecondsUsed + seconds).toFixed(2)),
      updatedAtIso: new Date().toISOString(),
    };
    writeSecretJson(getUsagePath(), map);
  });
}

export function tryConsumeAiRequestQuota(user: PublicUser): boolean {
  const month = currentMonthKey();
  const key = `${user.id}:${month}`;
  return withAuthLock(() => {
    const map = readUsageMap();
    const cur = map[key] ?? {
      captionSecondsUsed: 0,
      aiRequestsUsed: 0,
      exportsCount: 0,
      updatedAtIso: new Date().toISOString(),
    };
    const limit = user.monthlyAiRequestsLimit ?? 150;
    if (cur.aiRequestsUsed >= limit) return false;
    map[key] = {
      ...cur,
      aiRequestsUsed: cur.aiRequestsUsed + 1,
      updatedAtIso: new Date().toISOString(),
    };
    writeSecretJson(getUsagePath(), map);
    return true;
  });
}

export function recordExportUsage(userId: string): void {
  const month = currentMonthKey();
  const key = `${userId}:${month}`;
  withAuthLock(() => {
    const map = readUsageMap();
    const cur = map[key] ?? {
      captionSecondsUsed: 0,
      aiRequestsUsed: 0,
      exportsCount: 0,
      updatedAtIso: new Date().toISOString(),
    };
    map[key] = {
      ...cur,
      exportsCount: cur.exportsCount + 1,
      updatedAtIso: new Date().toISOString(),
    };
    writeSecretJson(getUsagePath(), map);
  });
}

/**
 * Turns low-level errors into plain, actionable messages without leaking
 * API keys, server paths, model IDs, or raw upstream response bodies.
 */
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
  if (/^(No |Enter |Invalid |That |Selected |File |Unsupported |Storage |Monthly |Upload |Chunk |Owner |Invite |Could not |Project )/.test(raw)) {
    return { message: raw, status: 400 };
  }
  return { message: "Something went wrong. Please try again.", status: 500 };
}

/**
 * Verifies owner setup authorization:
 * - If FIRSTTAKE_ADMIN_SETUP_TOKEN is set, ALWAYS require exact token match.
 * - Otherwise, allow direct loopback requests OR a valid one-time setup code printed
 *   to the local server terminal. NEVER allow unauthenticated remote owner takeover.
 */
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

/** Back-compat helper for unit tests checking token logic. */
export function verifyAdminSetupToken(provided: string): boolean {
  const expected = process.env.FIRSTTAKE_ADMIN_SETUP_TOKEN?.trim();
  if (!expected) return false;
  const a = Buffer.from(provided.trim());
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
