import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  authenticateUser,
  checkLoginRateLimit,
  createInvite,
  createOwnerUser,
  formatFriendlyServiceError,
  getUserQuotaUsage,
  hashPassword,
  isOwnerOfProject,
  readUserDictionary,
  recordCaptionUsage,
  recordFailedLogin,
  registerWithInvite,
  verifyPassword,
  writeUserDictionary,
} from "@/lib/server/auth";
import { createProject, writeJsonAtomic } from "@/lib/server/project-store";
import { detectMagicMime, sanitizeSvg } from "@/lib/server/upload-security";
import { getJob } from "@/lib/server/jobs";

describe("Stage 4 multi-user auth, tenant isolation, quotas, and hardening", () => {
  let tmpRoot = "";
  let prevDataDir: string | undefined;

  beforeEach(() => {
    prevDataDir = process.env.FIRSTTAKE_DATA_DIR;
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "firsttake-auth-test-"));
    process.env.FIRSTTAKE_DATA_DIR = path.join(tmpRoot, "data");
  });

  afterEach(() => {
    if (prevDataDir === undefined) delete process.env.FIRSTTAKE_DATA_DIR;
    else process.env.FIRSTTAKE_DATA_DIR = prevDataDir;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("hashes and verifies passwords with scrypt", () => {
    const h = hashPassword("super-secret-pass");
    expect(h.startsWith("scrypt$")).toBe(true);
    expect(verifyPassword("super-secret-pass", h)).toBe(true);
    expect(verifyPassword("wrong-pass", h)).toBe(false);
  });

  it("enforces owner-once setup, single-use invites, and strict project/dictionary isolation", () => {
    const owner = createOwnerUser({ email: "owner@example.com", name: "Owner", password: "password123" });
    expect(() =>
      createOwnerUser({ email: "evil@example.com", name: "Evil", password: "password123" }),
    ).toThrow(/already exists/i);

    const invite = createInvite({ createdBy: owner.id, emailHint: "friend@example.com", monthlyCaptionMinutesLimit: 30 });
    expect(() =>
      registerWithInvite({ inviteCode: invite.code, email: "other@example.com", name: "Other", password: "password123" }),
    ).toThrow(/different email/i);

    const friend = registerWithInvite({
      inviteCode: invite.code,
      email: "friend@example.com",
      name: "Friend",
      password: "password123",
    });
    expect(authenticateUser("friend@example.com", "password123")?.id).toBe(friend.id);
    expect(() =>
      registerWithInvite({ inviteCode: invite.code, email: "friend2@example.com", name: "Friend2", password: "password123" }),
    ).toThrow(/already been used/i);

    const ownerProj = createProject({ title: "Owner Private", format: "reel", ownerId: owner.id });
    const legacyProj = createProject({ title: "Legacy Owner", format: "youtube" });
    const friendProj = createProject({ title: "Friend Private", format: "reel", ownerId: friend.id });

    expect(isOwnerOfProject(owner, ownerProj)).toBe(true);
    expect(isOwnerOfProject(owner, legacyProj)).toBe(true);
    expect(isOwnerOfProject(friend, ownerProj)).toBe(false);
    expect(isOwnerOfProject(friend, legacyProj)).toBe(false);
    expect(isOwnerOfProject(friend, friendProj)).toBe(true);

    // Dictionaries are strictly per-user.
    writeUserDictionary(owner.id, { foo: "bar" });
    writeUserDictionary(friend.id, { baz: "qux" });
    expect(readUserDictionary(owner)).toEqual({ foo: "bar" });
    expect(readUserDictionary(friend)).toEqual({ baz: "qux" });

    // Caption usage tracks per-user per-month accurately.
    recordCaptionUsage(friend.id, 120);
    expect(getUserQuotaUsage(friend).captionMinutesUsed).toBe(2);
    expect(getUserQuotaUsage(owner).captionMinutesUsed).toBe(0);
  });

  it("rate-limits repeated failed logins", () => {
    const key = `127.0.0.1:brute-${Date.now()}@example.com`;
    for (let i = 0; i < 8; i++) {
      expect(checkLoginRateLimit(key).allowed).toBe(true);
      recordFailedLogin(key);
    }
    expect(checkLoginRateLimit(key).allowed).toBe(false);
  });

  it("sanitizes unsafe SVG payloads and checks upload magic bytes", () => {
    const evilSvg = `<!DOCTYPE svg [<!ENTITY xxe "bad">]><svg onload="alert(1)"><script>alert(2)</script><foreignObject><div>hi</div></foreignObject><image href="https://evil.test/x.png"/></svg>`;
    const clean = sanitizeSvg(evilSvg);
    expect(clean).not.toMatch(/<script|onload|foreignObject|ENTITY|https:\/\/evil/i);

    expect(detectMagicMime(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]))).toBe("png");
    expect(detectMagicMime(Buffer.from("not actually a png file at all"))).toBeNull();
  });

  it("maps disk full, exhausted credits, rate limit, and network errors cleanly", () => {
    expect(formatFriendlyServiceError({ message: "Sarvam STT HTTP 402 payment required" }).status).toBe(402);
    expect(formatFriendlyServiceError({ message: "Sarvam STT HTTP 429 rate limit" }).status).toBe(429);
    expect(formatFriendlyServiceError({ message: "fetch failed ECONNRESET" }).status).toBe(503);
    expect(formatFriendlyServiceError(Object.assign(new Error("ENOSPC"), { code: "ENOSPC" })).status).toBe(507);
  });

  it("recovers orphaned running jobs after server restart", () => {
    const jobsPath = path.join(tmpRoot, "data", "jobs.json");
    writeJsonAtomic(jobsPath, [
      {
        id: "job-crashed1",
        projectId: "proj-1",
        ownerId: "usr-1",
        kind: "export",
        status: "running",
        percent: 42,
        stage: "Encoding video…",
        error: null,
        startedAtMs: Date.now() - 5000,
        finishedAtMs: null,
        result: null,
      },
    ]);
    const recovered = getJob("job-crashed1");
    expect(recovered?.status).toBe("error");
    expect(recovered?.error).toMatch(/restarted/i);
  });
});
