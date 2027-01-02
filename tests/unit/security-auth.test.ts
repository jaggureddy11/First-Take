import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  authenticateUser,
  authenticateUserAsync,
  checkLoginRateLimit,
  checkMultiLoginRateLimit,
  createInvite,
  createOwnerUser,
  extractSessionToken,
  formatFriendlyServiceError,
  getClientIp,
  getOrCreateOneTimeSetupCode,
  getUserBrand,
  getUserQuotaUsage,
  hashPassword,
  isOwnerOfProject,
  readUserDictionary,
  recordCaptionUsage,
  recordFailedLogin,
  recordMultiFailedLogin,
  registerWithInvite,
  releaseCaptionReservation,
  reserveCaptionSeconds,
  tryConsumeAiRequestQuota,
  verifyOwnerSetupAccess,
  verifyPassword,
  writeUserDictionary,
} from "@/lib/server/auth";
import { assertSameOrigin, isDirectLoopbackRequest } from "@/lib/server/csrf";
import { SourceMediaSchema } from "@/lib/schemas/project";
import {
  createProject,
  getGlobalBrandAssetsDir,
  resolveSafeAssetPath,
  saveGlobalBrand,
  writeJsonAtomic,
} from "@/lib/server/project-store";
import { DEFAULT_BRAND_KIT } from "@/lib/schemas/brand";
import { detectMagicMime, sanitizeSvg } from "@/lib/server/upload-security";
import { getJob } from "@/lib/server/jobs";

describe("Stage 4 + LAUNCH §2 security hardening", () => {
  let tmpRoot = "";
  let prevDataDir: string | undefined;
  let prevSetupToken: string | undefined;
  let prevTrustProxy: string | undefined;

  beforeEach(() => {
    prevDataDir = process.env.FIRSTTAKE_DATA_DIR;
    prevSetupToken = process.env.FIRSTTAKE_ADMIN_SETUP_TOKEN;
    prevTrustProxy = process.env.FIRSTTAKE_TRUST_PROXY;
    delete process.env.FIRSTTAKE_ADMIN_SETUP_TOKEN;
    delete process.env.FIRSTTAKE_TRUST_PROXY;
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "firsttake-auth-test-"));
    process.env.FIRSTTAKE_DATA_DIR = path.join(tmpRoot, "data");
  });

  afterEach(() => {
    if (prevDataDir === undefined) delete process.env.FIRSTTAKE_DATA_DIR;
    else process.env.FIRSTTAKE_DATA_DIR = prevDataDir;
    if (prevSetupToken === undefined) delete process.env.FIRSTTAKE_ADMIN_SETUP_TOKEN;
    else process.env.FIRSTTAKE_ADMIN_SETUP_TOKEN = prevSetupToken;
    if (prevTrustProxy === undefined) delete process.env.FIRSTTAKE_TRUST_PROXY;
    else process.env.FIRSTTAKE_TRUST_PROXY = prevTrustProxy;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("hashes and verifies passwords with scrypt (sync & async)", async () => {
    const h = hashPassword("super-secret-pass");
    expect(h.startsWith("scrypt$")).toBe(true);
    expect(verifyPassword("super-secret-pass", h)).toBe(true);
    expect(verifyPassword("wrong-pass", h)).toBe(false);
    expect((await authenticateUserAsync("missing@example.com", "wrong-pass")).user).toBeNull();
  });

  it("blocks remote owner takeover (C1) and allows direct loopback or one-time code", () => {
    const localReq = new Request("http://127.0.0.1:3000/api/auth/setup", {
      method: "POST",
      headers: { host: "127.0.0.1:3000", "x-forwarded-for": "::ffff:127.0.0.1", "x-forwarded-proto": "http" },
    });
    expect(isDirectLoopbackRequest(localReq)).toBe(true);
    expect(verifyOwnerSetupAccess(localReq, "")).toBe(true);

    const httpsProxyReq = new Request("http://127.0.0.1:3000/api/auth/setup", {
      method: "POST",
      headers: { host: "127.0.0.1:3000", "x-forwarded-proto": "https" },
    });
    expect(isDirectLoopbackRequest(httpsProxyReq)).toBe(false);

    const remoteFwdReq = new Request("http://127.0.0.1:3000/api/auth/setup", {
      method: "POST",
      headers: { host: "127.0.0.1:3000", "x-forwarded-for": "203.0.113.5, 127.0.0.1" },
    });
    expect(isDirectLoopbackRequest(remoteFwdReq)).toBe(false);

    const proxiedReq = new Request("http://127.0.0.1:3000/api/auth/setup", {
      method: "POST",
      headers: { host: "demo.trycloudflare.com", "x-forwarded-for": "203.0.113.5", "cf-ray": "abc" },
    });
    expect(isDirectLoopbackRequest(proxiedReq)).toBe(false);
    expect(verifyOwnerSetupAccess(proxiedReq, "")).toBe(false);
    expect(verifyOwnerSetupAccess(proxiedReq, "wrong-code")).toBe(false);

    const code = getOrCreateOneTimeSetupCode();
    expect(code && code.length >= 12).toBe(true);
    expect(verifyOwnerSetupAccess(proxiedReq, code!)).toBe(true);

    // After owner is created, one-time code is deleted and setup never repeats.
    createOwnerUser({ email: "owner@example.com", name: "Owner", password: "password123" });
    expect(getOrCreateOneTimeSetupCode()).toBeNull();
  });

  it("prevents owner brand/asset leakage to invited members (H1) and isolates projects/dicts", () => {
    const owner = createOwnerUser({ email: "owner@example.com", name: "Owner", password: "password123" });
    // Seed owner's global brand + secret logo file.
    const assetDir = getGlobalBrandAssetsDir();
    fs.mkdirSync(assetDir, { recursive: true });
    fs.writeFileSync(path.join(assetDir, "logo-secret.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]));
    saveGlobalBrand({
      ...DEFAULT_BRAND_KIT,
      channelName: "Owner Secret Channel",
      logo: {
        filename: "logo-secret.png",
        originalName: "logo.png",
        mimeType: "image/png",
        bytes: 12,
        licenseNote: "Owner only",
      },
    });

    const invite = createInvite({ createdBy: owner.id, emailHint: "friend@example.com", monthlyCaptionMinutesLimit: 1 });
    expect(() =>
      registerWithInvite({ inviteCode: invite.code, email: "other@example.com", name: "Other", password: "password123" }),
    ).toThrow(/invalid|expired|used|another email/i);

    const friend = registerWithInvite({
      inviteCode: invite.code,
      email: "friend@example.com",
      name: "Friend",
      password: "password123",
    });
    expect(authenticateUser("friend@example.com", "password123")?.id).toBe(friend.id);
    expect(() =>
      registerWithInvite({ inviteCode: invite.code, email: "friend2@example.com", name: "Friend2", password: "password123" }),
    ).toThrow(/invalid|expired|used|another email/i);

    // Friend must NOT receive owner's brand kit or logo asset.
    expect(getUserBrand(friend).logo).toBeNull();
    expect(getUserBrand(friend).channelName).toBe(DEFAULT_BRAND_KIT.channelName);
    const friendProj = createProject({
      title: "Friend Private",
      format: "reel",
      ownerId: friend.id,
      brand: getUserBrand(friend),
      allowGlobalAssets: false,
    });
    expect(friendProj.brand.logo).toBeNull();
    expect(fs.existsSync(path.join(tmpRoot, "data", "projects", friendProj.id, "assets", "logo-secret.png"))).toBe(false);

    const ownerProj = createProject({ title: "Owner Private", format: "reel", ownerId: owner.id, allowGlobalAssets: true });
    expect(isOwnerOfProject(owner, ownerProj)).toBe(true);
    expect(isOwnerOfProject(friend, ownerProj)).toBe(false);

    writeUserDictionary(owner.id, { foo: "bar" });
    writeUserDictionary(friend.id, { baz: "qux" });
    expect(readUserDictionary(owner)).toEqual({ foo: "bar" });
    expect(readUserDictionary(friend)).toEqual({ baz: "qux" });

    // Caption reservation prevents concurrent over-quota bypass (H8).
    const r1 = reserveCaptionSeconds(friend, 45);
    expect(r1).not.toBeNull();
    expect(reserveCaptionSeconds(friend, 30)).toBeNull();
    releaseCaptionReservation(r1!.reservationId);
    recordCaptionUsage(friend.id, 60);
    expect(getUserQuotaUsage(friend).captionMinutesUsed).toBe(1);
    expect(getUserQuotaUsage(owner).captionMinutesUsed).toBe(0);

    // AI request quota enforced (H8).
    expect(tryConsumeAiRequestQuota(friend)).toBe(true);
    expect(getUserQuotaUsage(friend).aiRequestsUsed).toBe(1);
  });

  it("blocks CSRF cross-site origins (H10), spoofed IPs (H4), and malformed cookies (M3)", () => {
    const crossOrigin = new Request("http://127.0.0.1:3000/api/projects", {
      method: "POST",
      headers: { host: "127.0.0.1:3000", origin: "https://evil.example" },
    });
    expect(assertSameOrigin(crossOrigin)?.status).toBe(403);

    const crossSiteFetch = new Request("http://127.0.0.1:3000/api/projects", {
      method: "POST",
      headers: { host: "127.0.0.1:3000", "sec-fetch-site": "cross-site" },
    });
    expect(assertSameOrigin(crossSiteFetch)?.status).toBe(403);

    const sameOrigin = new Request("http://127.0.0.1:3000/api/projects", {
      method: "POST",
      headers: { host: "127.0.0.1:3000", origin: "http://127.0.0.1:3000" },
    });
    expect(assertSameOrigin(sameOrigin)).toBeNull();

    // Without FIRSTTAKE_TRUST_PROXY=1, spoofed X-Forwarded-For is ignored.
    const spoofed = new Request("http://127.0.0.1:3000/api/auth/login", {
      headers: { "x-forwarded-for": "1.2.3.4" },
    });
    expect(getClientIp(spoofed)).toBe("local");

    // Multi-key rate limit blocks spoofed IP rotation attacking the same email.
    const targetEmail = `target-${Date.now()}@example.com`;
    for (let i = 0; i < 12; i++) {
      recordMultiFailedLogin(`198.51.100.${i}`, targetEmail);
    }
    expect(checkMultiLoginRateLimit("203.0.113.99", targetEmail).allowed).toBe(false);

    // Malformed percent-encoding in cookie returns null instead of throwing URIError.
    const badCookieReq = new Request("http://127.0.0.1:3000/api/auth/me", {
      headers: { cookie: "firsttake_session=%E0%A4%A" },
    });
    expect(extractSessionToken(badCookieReq)).toBeNull();

    const key = `127.0.0.1:brute-${Date.now()}@example.com`;
    for (let i = 0; i < 8; i++) {
      expect(checkLoginRateLimit(key).allowed).toBe(true);
      recordFailedLogin(key);
    }
    expect(checkLoginRateLimit(key).allowed).toBe(false);
  });

  it("rejects non-video mimeType (H3), blocks symlinks (M2), and scrubs secret errors (M7)", () => {
    expect(
      SourceMediaSchema.safeParse({
        filename: "source.mp4",
        mimeType: "text/html",
        bytes: 100,
        durationMs: 1000,
        width: 1280,
        height: 720,
        frameRate: 30,
        videoCodec: "h264",
        uploadedAtIso: new Date().toISOString(),
      }).success,
    ).toBe(false);

    const p = createProject({ title: "Symlink test", format: "reel" });
    const secretFile = path.join(tmpRoot, "secret.txt");
    fs.writeFileSync(secretFile, "top-secret");
    const linkPath = path.join(tmpRoot, "data", "projects", p.id, "assets", "escape.png");
    fs.symlinkSync(secretFile, linkPath);
    expect(() => resolveSafeAssetPath(p.id, "escape.png")).toThrow(/traversal/i);

    const scrubbed = formatFriendlyServiceError(new Error("boom /Users/secret/path detail"));
    expect(scrubbed.message).toBe("Something went wrong. Please try again.");
    expect(scrubbed.message).not.toContain("/Users/secret");

    const keyErr = formatFriendlyServiceError(new Error("SARVAM_API_KEY missing"));
    expect(keyErr.status).toBe(503);
    expect(keyErr.message).not.toContain("SARVAM_API_KEY");
  });

  it("blocks symlink tar entries and unsigned archives in restore.mjs (H5)", () => {
    const symlinkTar = path.join(tmpRoot, "symlink.tar.gz");
    execFileSync(
      "python3",
      [
        "-c",
        `import tarfile; t=tarfile.open(${JSON.stringify(symlinkTar)}, "w:gz"); i=tarfile.TarInfo("evil"); i.type=tarfile.SYMTYPE; i.linkname="/etc/passwd"; t.addfile(i); t.close()`,
      ],
      { stdio: "pipe" },
    );
    expect(() =>
      execFileSync(
        "node",
        ["scripts/restore.mjs", "--archive", symlinkTar, "--data-dir", path.join(tmpRoot, "out1"), "--allow-unsigned"],
        { stdio: "pipe" },
      ),
    ).toThrow();

    // Missing checksum sidecar refused unless --allow-unsigned passed.
    const cleanTar = path.join(tmpRoot, "unsigned.tar.gz");
    execFileSync(
      "python3",
      [
        "-c",
        `import io, tarfile; t=tarfile.open(${JSON.stringify(cleanTar)}, "w:gz"); b=b"{}"; i=tarfile.TarInfo("a.json"); i.size=len(b); t.addfile(i, io.BytesIO(b)); t.close()`,
      ],
      { stdio: "pipe" },
    );
    expect(() =>
      execFileSync(
        "node",
        ["scripts/restore.mjs", "--archive", cleanTar, "--data-dir", path.join(tmpRoot, "out2")],
        { stdio: "pipe" },
      ),
    ).toThrow();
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
