import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";
import { z } from "zod";
import {
  getDataRoot,
  getDictionaryPath,
  getProjectsDir,
  getTrashDir,
  readProject,
  writeJsonAtomic,
} from "@/lib/server/project-store";
import type { Project } from "@/lib/schemas/project";

export const SESSION_COOKIE = "firsttake_session";
const SESSION_MAX_AGE_SEC = 30 * 24 * 60 * 60; // 30 days
const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const LOGIN_MAX_ATTEMPTS = 8;
const LOGIN_WINDOW_MS = 15 * 60 * 1000; // 15 minutes

export const UserRoleSchema = z.enum(["owner", "member"]);
export type UserRole = z.infer<typeof UserRoleSchema>;

export const StoredUserSchema = z.object({
  id: z.string().min(1).regex(/^[a-zA-Z0-9_-]+$/),
  email: z.string().email(),
  name: z.string().min(1).max(80),
  role: UserRoleSchema,
  passwordHash: z.string().min(10),
  monthlyCaptionMinutesLimit: z.number().int().min(1).max(10000),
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
  storageLimitBytes: z.number().int().min(1024 * 1024).default(5 * 1024 * 1024 * 1024),
  createdAtIso: z.string(),
  expiresAtIso: z.string(),
  usedBy: z.string().optional(),
  usedAtIso: z.string().optional(),
});
export type InviteRecord = z.infer<typeof InviteRecordSchema>;

const UsageRecordSchema = z.object({
  captionSecondsUsed: z.number().min(0).default(0),
  exportsCount: z.number().int().min(0).default(0),
  updatedAtIso: z.string(),
});
type UsageRecord = z.infer<typeof UsageRecordSchema>;

function getAuthDir(): string {
  return path.join(getDataRoot(), "auth");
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
function getDictionariesDir(): string {
  return path.join(getDataRoot(), "dictionaries");
}
export function getUserBrandPath(userId: string): string {
  const safe = userId.replace(/[^a-zA-Z0-9_-]/g, "_");
  return path.join(getDataRoot(), "brands", `${safe}.json`);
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
      if (typeof v === "string" && k.trim() && v.trim()) out[k.trim()] = v.trim();
    }
    return out;
  } catch {
    return {};
  }
}

export function writeUserDictionary(userId: string, dict: Record<string, string>): void {
  writeJsonAtomic(getUserDictionaryPath(userId), dict);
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
  writeJsonAtomic(getUsersPath(), users);
}
function readSessions(): SessionRecord[] {
  const now = Date.now();
  return readJsonArray(getSessionsPath(), SessionRecordSchema).filter(
    (s) => Date.parse(s.expiresAtIso) > now,
  );
}
function saveSessions(sessions: SessionRecord[]): void {
  writeJsonAtomic(getSessionsPath(), sessions);
}
export function readInvites(): InviteRecord[] {
  return readJsonArray(getInvitesPath(), InviteRecordSchema);
}
function saveInvites(invites: InviteRecord[]): void {
  writeJsonAtomic(getInvitesPath(), invites);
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

function hashSessionToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export function createSession(userId: string): { rawToken: string; expiresAtIso: string } {
  const rawToken = crypto.randomBytes(32).toString("base64url");
  const expiresAtIso = new Date(Date.now() + SESSION_MAX_AGE_SEC * 1000).toISOString();
  const sessions = readSessions();
  sessions.push({
    tokenHash: hashSessionToken(rawToken),
    userId,
    createdAtIso: new Date().toISOString(),
    expiresAtIso,
  });
  saveSessions(sessions);
  return { rawToken, expiresAtIso };
}

export function revokeSessionToken(rawToken: string | null): void {
  if (!rawToken) return;
  const target = hashSessionToken(rawToken);
  const sessions = readSessions().filter((s) => s.tokenHash !== target);
  saveSessions(sessions);
}

export function extractSessionToken(req: Request): string | null {
  const cookieHeader = req.headers.get("cookie") || "";
  for (const part of cookieHeader.split(";")) {
    const trimmed = part.trim();
    if (!trimmed.startsWith(`${SESSION_COOKIE}=`)) continue;
    const val = trimmed.slice(SESSION_COOKIE.length + 1).trim();
    return val ? decodeURIComponent(val) : null;
  }
  return null;
}

export function isHttpsRequest(req: Request): boolean {
  const proto = req.headers.get("x-forwarded-proto") || "";
  if (proto.toLowerCase().split(",")[0]?.trim() === "https") return true;
  return req.url.startsWith("https://");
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
  if (hasAnyUsers()) {
    throw new Error("Owner account already exists. Registration is invite-only.");
  }
  const email = input.email.trim().toLowerCase();
  const limitMin = Number(process.env.OWNER_CAPTION_MINUTES_LIMIT || 600);
  const limitGb = Number(process.env.OWNER_STORAGE_GB_LIMIT || 50);
  const user: StoredUser = StoredUserSchema.parse({
    id: `usr-${crypto.randomBytes(6).toString("hex")}`,
    email,
    name: input.name.trim(),
    role: "owner",
    passwordHash: hashPassword(input.password),
    monthlyCaptionMinutesLimit: Math.max(1, Math.min(10000, Math.round(limitMin))),
    storageLimitBytes: Math.round(Math.max(0.5, limitGb) * 1024 * 1024 * 1024),
    createdAtIso: new Date().toISOString(),
  });
  saveUsers([user]);
  return toPublicUser(user);
}

export function createInvite(input: {
  createdBy: string;
  emailHint?: string;
  monthlyCaptionMinutesLimit?: number;
  storageLimitBytes?: number;
}): InviteRecord {
  const defaultMin = Number(process.env.DEFAULT_MEMBER_CAPTION_MINUTES || 60);
  const defaultGb = Number(process.env.DEFAULT_MEMBER_STORAGE_GB || 5);
  const invite: InviteRecord = InviteRecordSchema.parse({
    code: crypto.randomBytes(12).toString("base64url"),
    createdBy: input.createdBy,
    ...(input.emailHint?.trim() ? { emailHint: input.emailHint.trim().toLowerCase() } : {}),
    monthlyCaptionMinutesLimit: input.monthlyCaptionMinutesLimit ?? defaultMin,
    storageLimitBytes: input.storageLimitBytes ?? Math.round(defaultGb * 1024 * 1024 * 1024),
    createdAtIso: new Date().toISOString(),
    expiresAtIso: new Date(Date.now() + INVITE_TTL_MS).toISOString(),
  });
  const invites = readInvites();
  invites.push(invite);
  saveInvites(invites);
  return invite;
}

export function revokeInvite(code: string): boolean {
  const invites = readInvites();
  const next = invites.filter((i) => !(i.code === code && !i.usedBy));
  if (next.length === invites.length) return false;
  saveInvites(next);
  return true;
}

export function registerWithInvite(input: {
  inviteCode: string;
  email: string;
  name: string;
  password: string;
}): PublicUser {
  const email = input.email.trim().toLowerCase();
  const invites = readInvites();
  const idx = invites.findIndex((i) => i.code === input.inviteCode.trim());
  if (idx < 0) throw new Error("Invalid invite code.");
  const inv = invites[idx]!;
  if (inv.usedBy) throw new Error("This invite code has already been used.");
  if (Date.parse(inv.expiresAtIso) <= Date.now()) throw new Error("This invite code has expired.");
  if (inv.emailHint && inv.emailHint !== email) {
    throw new Error("This invite code is reserved for a different email address.");
  }

  const users = readUsers();
  if (users.some((u) => u.email === email)) {
    throw new Error("An account with this email already exists.");
  }

  const user: StoredUser = StoredUserSchema.parse({
    id: `usr-${crypto.randomBytes(6).toString("hex")}`,
    email,
    name: input.name.trim(),
    role: "member",
    passwordHash: hashPassword(input.password),
    monthlyCaptionMinutesLimit: inv.monthlyCaptionMinutesLimit,
    storageLimitBytes: inv.storageLimitBytes,
    createdAtIso: new Date().toISOString(),
  });
  users.push(user);
  saveUsers(users);

  invites[idx] = { ...inv, usedBy: user.id, usedAtIso: new Date().toISOString() };
  saveInvites(invites);
  return toPublicUser(user);
}

export function authenticateUser(emailRaw: string, password: string): PublicUser | null {
  const email = emailRaw.trim().toLowerCase();
  const user = readUsers().find((u) => u.email === email);
  if (!user) return null;
  if (!verifyPassword(password, user.passwordHash)) return null;
  return toPublicUser(user);
}

// --- Login rate limiting (per IP + email) ---
const rateGlobal = globalThis as typeof globalThis & {
  __firsttakeLoginAttempts?: Map<string, number[]>;
};

function getRateMap(): Map<string, number[]> {
  if (!rateGlobal.__firsttakeLoginAttempts) {
    rateGlobal.__firsttakeLoginAttempts = new Map();
  }
  return rateGlobal.__firsttakeLoginAttempts;
}

export function checkLoginRateLimit(key: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const map = getRateMap();
  const recent = (map.get(key) ?? []).filter((t) => now - t < LOGIN_WINDOW_MS);
  map.set(key, recent);
  if (recent.length >= LOGIN_MAX_ATTEMPTS) {
    const oldest = recent[0]!;
    return { allowed: false, retryAfterSec: Math.max(1, Math.ceil((LOGIN_WINDOW_MS - (now - oldest)) / 1000)) };
  }
  return { allowed: true, retryAfterSec: 0 };
}

export function recordFailedLogin(key: string): void {
  const map = getRateMap();
  const now = Date.now();
  const recent = (map.get(key) ?? []).filter((t) => now - t < LOGIN_WINDOW_MS);
  recent.push(now);
  map.set(key, recent);
}

export function clearFailedLogins(key: string): void {
  getRateMap().delete(key);
}

export function getClientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  if (fwd) return fwd.split(",")[0]!.trim();
  return req.headers.get("x-real-ip") || "local";
}

// --- Monthly caption minute & disk storage quotas ---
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
    storageBytesUsed: computeUserStorageBytes(user),
    storageLimitBytes: user.storageLimitBytes,
    exportsCount: rec?.exportsCount ?? 0,
  };
}

export function recordCaptionUsage(userId: string, seconds: number): void {
  if (!Number.isFinite(seconds) || seconds <= 0) return;
  const month = currentMonthKey();
  const key = `${userId}:${month}`;
  const map = readUsageMap();
  const cur = map[key] ?? { captionSecondsUsed: 0, exportsCount: 0, updatedAtIso: new Date().toISOString() };
  map[key] = {
    ...cur,
    captionSecondsUsed: Number((cur.captionSecondsUsed + seconds).toFixed(2)),
    updatedAtIso: new Date().toISOString(),
  };
  writeJsonAtomic(getUsagePath(), map);
}

export function recordExportUsage(userId: string): void {
  const month = currentMonthKey();
  const key = `${userId}:${month}`;
  const map = readUsageMap();
  const cur = map[key] ?? { captionSecondsUsed: 0, exportsCount: 0, updatedAtIso: new Date().toISOString() };
  map[key] = {
    ...cur,
    exportsCount: cur.exportsCount + 1,
    updatedAtIso: new Date().toISOString(),
  };
  writeJsonAtomic(getUsagePath(), map);
}

/**
 * Turns low-level errors (ENOSPC, 402 credits, 429 rate limit, network loss)
 * into plain, actionable messages for creators.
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
    return { message: "Server storage is full. Free up space or delete old exports and try again.", status: 507 };
  }
  if (/HTTP 402|insufficient.*credit|quota exceeded|payment required/i.test(raw)) {
    return { message: "Caption credits are exhausted. Ask the workspace owner to top up.", status: 402 };
  }
  if (/HTTP 429|rate limit|too many requests/i.test(raw)) {
    return { message: "Too many requests right now. Wait a moment and try again.", status: 429 };
  }
  if (/fetch failed|ECONNRESET|ETIMEDOUT|ENOTFOUND|network|timed out/i.test(raw)) {
    return { message: "Network connection lost while reaching the speech service. Check your connection and retry.", status: 503 };
  }
  return { message: raw || "Something went wrong. Please try again.", status: 500 };
}

/** Verify token with constant-time comparison when FIRSTTAKE_ADMIN_SETUP_TOKEN is configured. */
export function verifyAdminSetupToken(provided: string): boolean {
  const expected = process.env.FIRSTTAKE_ADMIN_SETUP_TOKEN?.trim();
  if (!expected) return true;
  const a = Buffer.from(provided.trim());
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
