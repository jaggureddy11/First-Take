import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  adminResetUserPassword,
  adminUpdateUser,
  authenticateUser,
  authenticateUserAsync,
  checkGlobalCaptionCap,
  checkMultiLoginRateLimit,
  createOwnerUser,
  deleteUserAndAllData,
  getUserQuotaUsage,
  hashPassword,
  readUsers,
  recordCaptionUsage,
  recordMultiFailedLogin,
  registerPublicUser,
} from "@/lib/server/auth";
import { closeDb, getDb } from "@/lib/server/db";
import { enqueueJob, getJob } from "@/lib/server/jobs";
import { createProject, getProjectDir, readProject } from "@/lib/server/project-store";
import { getMediaRetentionInfo, purgeExpiredMedia } from "@/lib/server/retention";
import {
  getTurnstileSiteKey,
  listRecentErrors,
  logServerError,
  scrubErrorMessage,
  validateStrongPassword,
  verifyTurnstile,
} from "@/lib/server/security";
import { updateAppSettings } from "@/lib/server/settings";

describe("PUBLIC_LAUNCH §1 SQLite backend, caps, retention, security & admin", () => {
  let tmpRoot = "";
  let prevDataDir: string | undefined;
  let prevSiteKey: string | undefined;
  let prevSecretKey: string | undefined;

  beforeEach(() => {
    prevDataDir = process.env.FIRSTTAKE_DATA_DIR;
    prevSiteKey = process.env.TURNSTILE_SITE_KEY;
    prevSecretKey = process.env.TURNSTILE_SECRET_KEY;
    delete process.env.TURNSTILE_SITE_KEY;
    delete process.env.TURNSTILE_SECRET_KEY;
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "firsttake-pub-"));
    process.env.FIRSTTAKE_DATA_DIR = path.join(tmpRoot, "data");
    closeDb();
  });

  afterEach(() => {
    closeDb();
    vi.restoreAllMocks();
    if (prevDataDir === undefined) delete process.env.FIRSTTAKE_DATA_DIR;
    else process.env.FIRSTTAKE_DATA_DIR = prevDataDir;
    if (prevSiteKey === undefined) delete process.env.TURNSTILE_SITE_KEY;
    else process.env.TURNSTILE_SITE_KEY = prevSiteKey;
    if (prevSecretKey === undefined) delete process.env.TURNSTILE_SECRET_KEY;
    else process.env.TURNSTILE_SECRET_KEY = prevSecretKey;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("migrates legacy JSON files cleanly into SQLite with backup & rollback", () => {
    const dataDir = path.join(tmpRoot, "data");
    fs.mkdirSync(path.join(dataDir, "auth"), { recursive: true });
    fs.mkdirSync(path.join(dataDir, "projects", "proj-legacy-1"), { recursive: true });
    fs.writeFileSync(
      path.join(dataDir, "auth", "users.json"),
      JSON.stringify([
        {
          id: "usr-legacy",
          email: "legacy@example.com",
          name: "Legacy Owner",
          role: "owner",
          passwordHash: hashPassword("Legacy-Pass-2027!"),
          monthlyCaptionMinutesLimit: 600,
          monthlyAiRequestsLimit: 1000,
          storageLimitBytes: 50 * 1024 * 1024 * 1024,
          createdAtIso: "2027-01-01T00:00:00.000Z",
        },
      ]),
    );
    fs.writeFileSync(
      path.join(dataDir, "projects", "proj-legacy-1", "project.json"),
      JSON.stringify({
        version: 1,
        id: "proj-legacy-1",
        ownerId: "usr-legacy",
        title: "Legacy Reel",
        format: "reel",
        status: "draft",
        framing: { aspectRatio: "9:16", cropOffsetX: 0.5, cropOffsetY: 0.5, rotationDeg: 0 },
        createdAtIso: "2027-01-01T00:00:00.000Z",
        updatedAtIso: "2027-01-01T00:00:00.000Z",
      }),
    );

    const out = execFileSync(
      process.execPath,
      ["scripts/migrate-json-to-sqlite.mjs", "--data-dir", dataDir],
      { encoding: "utf8" },
    );
    const parsed = JSON.parse(out) as { ok: boolean; actual: { users: number; projects: number }; backupArchive: string };
    expect(parsed.ok).toBe(true);
    expect(parsed.actual.users).toBe(1);
    expect(parsed.actual.projects).toBe(1);
    expect(fs.existsSync(parsed.backupArchive)).toBe(true);
    // Legacy JSON stays intact on disk for rollback.
    expect(fs.existsSync(path.join(dataDir, "auth", "users.json"))).toBe(true);

    // App reads migrated user from SQLite seamlessly.
    expect(readUsers()).toHaveLength(1);
    expect(authenticateUser("legacy@example.com", "Legacy-Pass-2027!")?.id).toBe("usr-legacy");

    // Rollback moves SQLite aside cleanly.
    closeDb();
    const rbOut = execFileSync(
      process.execPath,
      ["scripts/migrate-json-to-sqlite.mjs", "--data-dir", dataDir, "--rollback"],
      { encoding: "utf8" },
    );
    expect(JSON.parse(rbOut).ok).toBe(true);
    expect(fs.existsSync(path.join(dataDir, "firsttake.sqlite"))).toBe(false);
  });

  it("enforces strong passwords and optional Turnstile verification", async () => {
    expect(validateStrongPassword("short1").ok).toBe(false);
    expect(validateStrongPassword("password123").ok).toBe(false);
    expect(validateStrongPassword("aaaaaaaaaaaa").ok).toBe(false);
    expect(validateStrongPassword("abcdefghijkl").ok).toBe(false);
    expect(validateStrongPassword("myname-rocks-99", "myname@example.com").ok).toBe(false);
    expect(validateStrongPassword("Studio-Light-42", "creator@example.com").ok).toBe(true);

    // Turnstile is off when env keys are unset.
    expect(getTurnstileSiteKey()).toBeNull();
    expect(await verifyTurnstile(undefined, "203.0.113.10")).toBe(true);

    // Turnstile enforces siteverify when configured.
    process.env.TURNSTILE_SITE_KEY = "1x00000000000000000000AA";
    process.env.TURNSTILE_SECRET_KEY = "1x0000000000000000000000000000000AA";
    expect(getTurnstileSiteKey()).toBe("1x00000000000000000000AA");
    expect(await verifyTurnstile("", "203.0.113.10")).toBe(false);
    vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ success: true }), { status: 200 }),
    );
    expect(await verifyTurnstile("dummy-token", "203.0.113.10")).toBe(true);
  });

  it("supports open, approval, and invite sign-up modes plus pause switch", async () => {
    createOwnerUser({ email: "owner@example.com", name: "Owner", password: "Owner-Studio-2027!" });

    // Open mode (default) creates active member with 15 min & 3-min clip defaults.
    const openReg = registerPublicUser({
      name: "Visitor One",
      email: "v1@example.com",
      password: "Strong-Pass-101!",
    });
    expect(openReg.pending).toBe(false);
    expect(openReg.user.monthlyCaptionMinutesLimit).toBe(15);
    expect(openReg.user.maxVideoSeconds).toBe(180);

    // Approval mode creates pending user who cannot sign in until approved.
    updateAppSettings({ signupMode: "approval" });
    const appReg = registerPublicUser({
      name: "Visitor Two",
      email: "v2@example.com",
      password: "Strong-Pass-202!",
    });
    expect(appReg.pending).toBe(true);
    expect((await authenticateUserAsync("v2@example.com", "Strong-Pass-202!")).statusReason).toBe("pending");
    adminUpdateUser(appReg.user.id, { status: "active" });
    expect((await authenticateUserAsync("v2@example.com", "Strong-Pass-202!")).user?.id).toBe(appReg.user.id);

    // Invite mode rejects code-less registration.
    updateAppSettings({ signupMode: "invite" });
    expect(() =>
      registerPublicUser({ name: "V3", email: "v3@example.com", password: "Strong-Pass-303!" }),
    ).toThrow(/invite-only/i);

    // Pause switch blocks sign-ups cleanly.
    updateAppSettings({ signupMode: "open", signupsPaused: true });
    expect(() =>
      registerPublicUser({ name: "V4", email: "v4@example.com", password: "Strong-Pass-404!" }),
    ).toThrow(/paused/i);
  });

  it("persists rate limits in SQLite across DB reopen and enforces global credit caps", () => {
    for (let i = 0; i < 8; i++) {
      recordMultiFailedLogin("203.0.113.9", "victim@example.com");
    }
    expect(checkMultiLoginRateLimit("203.0.113.9", "victim@example.com").allowed).toBe(false);
    closeDb();
    expect(checkMultiLoginRateLimit("203.0.113.9", "victim@example.com").allowed).toBe(false);

    updateAppSettings({ globalDailyCaptionMinutesCap: 2, globalMonthlyCaptionMinutesCap: 5, sarvamPaused: false });
    expect(checkGlobalCaptionCap(60).ok).toBe(true);
    recordCaptionUsage("usr-test", 120);
    expect(checkGlobalCaptionCap(10).ok).toBe(false);

    updateAppSettings({ sarvamPaused: true });
    expect(checkGlobalCaptionCap(1).ok).toBe(false);
  });

  it("purges member media after 7 days while exempting owner, and supports delete-account + admin reset", async () => {
    const owner = createOwnerUser({ email: "owner@example.com", name: "Owner", password: "Owner-Studio-2027!" });
    const { user: member } = registerPublicUser({
      name: "Member",
      email: "member@example.com",
      password: "Studio-Pass-999!",
    });

    const ownerProj = createProject({ title: "Owner Old", format: "reel", ownerId: owner.id });
    const memberProj = createProject({ title: "Member Old", format: "reel", ownerId: member.id });
    fs.writeFileSync(path.join(getProjectDir(ownerProj.id), "source.mp4"), Buffer.alloc(1024));
    fs.writeFileSync(path.join(getProjectDir(memberProj.id), "source.mp4"), Buffer.alloc(2048));

    const eightDaysAgoIso = new Date(Date.now() - 8 * 86400 * 1000).toISOString();
    getDb().prepare("UPDATE projects SET created_at_iso = ? WHERE id IN (?, ?)").run(eightDaysAgoIso, ownerProj.id, memberProj.id);

    const retOwner = getMediaRetentionInfo({ ...ownerProj, createdAtIso: eightDaysAgoIso }, "owner");
    const retMember = getMediaRetentionInfo({ ...memberProj, createdAtIso: eightDaysAgoIso }, "member");
    expect(retOwner.exempt).toBe(true);
    expect(retMember.daysRemaining).toBe(0);

    const purged = purgeExpiredMedia({ force: true });
    expect(purged.purgedProjects).toBe(1);
    expect(fs.existsSync(path.join(getProjectDir(ownerProj.id), "source.mp4"))).toBe(true);
    expect(fs.existsSync(path.join(getProjectDir(memberProj.id), "source.mp4"))).toBe(false);
    expect(readProject(memberProj.id)?.mediaPurgedAtIso).toBeTruthy();

    // Admin password reset generates strong temp password and revokes sessions.
    const { tempPassword } = adminResetUserPassword(member.id);
    expect(tempPassword.length).toBeGreaterThanOrEqual(12);
    expect((await authenticateUserAsync("member@example.com", "Studio-Pass-999!")).user).toBeNull();
    expect((await authenticateUserAsync("member@example.com", tempPassword)).user?.id).toBe(member.id);

    // Owner cannot be deleted; member delete removes projects + usage + user row.
    expect(() => deleteUserAndAllData(owner.id)).toThrow(/owner/i);
    const delRes = deleteUserAndAllData(member.id);
    expect(delRes.deletedProjects).toBe(1);
    expect(fs.existsSync(getProjectDir(memberProj.id))).toBe(false);
    expect(getUserQuotaUsage(owner).storageBytesUsed).toBeGreaterThan(0);

    // Error log scrubbing removes secret keys and host paths.
    logServerError("test", "Failed sk_secret12345 at /Users/apple/secret.env Bearer abcdef", owner.id);
    const logged = listRecentErrors(5)[0]!;
    expect(logged.message).not.toContain("sk_secret12345");
    expect(logged.message).not.toContain("/Users/apple");
    expect(scrubErrorMessage("ok\nline2")).toBe("ok line2");

    // Job queue reports queuePosition properly when concurrency is 1.
    let releaseFirst!: () => void;
    const j1 = enqueueJob("p1", "export", "Working", async () => {
      await new Promise<void>((r) => {
        releaseFirst = r;
      });
    }, owner.id);
    const j2 = enqueueJob("p2", "export", "Waiting", async () => {}, member.id);
    expect(j1.status).toBe("running");
    expect(getJob(j2.id)?.queuePosition).toBeGreaterThanOrEqual(1);
    releaseFirst();
  });
});
