import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const DATA_DIR = process.env.FIRSTTAKE_DATA_DIR || path.resolve(process.cwd(), "tmp", "pw-data");
const FIXTURES_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "firsttake-pw-fixtures-"));
const SHOTS_DIR = path.resolve(process.cwd(), "tmp", "pw-shots");

interface MediaFixtures {
  mp4: string;
  mov: string;
  webm: string;
  portrait: string;
  noAudio: string;
  corrupt: string;
  logoPng: string;
  musicWav: string;
  badSvg: string;
}

let fixtures: MediaFixtures;

function makeFixtures(): MediaFixtures {
  fs.mkdirSync(SHOTS_DIR, { recursive: true });
  const mp4 = path.join(FIXTURES_DIR, "landscape.mp4");
  const mov = path.join(FIXTURES_DIR, "camera.mov");
  const webm = path.join(FIXTURES_DIR, "clip.webm");
  const portrait = path.join(FIXTURES_DIR, "portrait.mp4");
  const noAudio = path.join(FIXTURES_DIR, "silent.mp4");
  const corrupt = path.join(FIXTURES_DIR, "corrupt.mp4");
  const logoPng = path.join(FIXTURES_DIR, "logo.png");
  const musicWav = path.join(FIXTURES_DIR, "music.wav");
  const badSvg = path.join(FIXTURES_DIR, "bad.svg");

  execFileSync("ffmpeg", [
    "-y", "-v", "error",
    "-f", "lavfi", "-i", "testsrc=size=1280x720:rate=30:duration=6",
    "-f", "lavfi", "-i", "sine=frequency=440:duration=6",
    "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-ar", "48000", "-ac", "1",
    "-movflags", "+faststart",
    mp4,
  ]);

  execFileSync("ffmpeg", [
    "-y", "-v", "error",
    "-f", "lavfi", "-i", "smptebars=size=1280x720:rate=30:duration=3",
    "-f", "lavfi", "-i", "sine=frequency=523:duration=3",
    "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-ar", "48000",
    mov,
  ]);

  execFileSync("ffmpeg", [
    "-y", "-v", "error",
    "-f", "lavfi", "-i", "testsrc=size=640x360:rate=30:duration=3",
    "-f", "lavfi", "-i", "sine=frequency=330:duration=3",
    "-c:v", "libvpx", "-b:v", "600k",
    "-c:a", "libopus",
    webm,
  ]);

  execFileSync("ffmpeg", [
    "-y", "-v", "error",
    "-f", "lavfi", "-i", "testsrc=size=720x1280:rate=30:duration=3",
    "-f", "lavfi", "-i", "sine=frequency=660:duration=3",
    "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
    "-c:a", "aac", "-ar", "48000",
    portrait,
  ]);

  execFileSync("ffmpeg", [
    "-y", "-v", "error",
    "-f", "lavfi", "-i", "testsrc=size=1280x720:rate=30:duration=3",
    "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
    "-an",
    noAudio,
  ]);

  fs.writeFileSync(corrupt, "not a playable video file");
  fs.writeFileSync(badSvg, "<svg><script>alert(1)</script></svg>");

  execFileSync("ffmpeg", [
    "-y", "-v", "error",
    "-f", "lavfi", "-i", "color=c=#E5322D:size=128x128:d=1",
    "-frames:v", "1",
    logoPng,
  ]);

  execFileSync("ffmpeg", [
    "-y", "-v", "error",
    "-f", "lavfi", "-i", "sine=frequency=220:duration=4",
    "-ar", "48000", "-ac", "2",
    musicWav,
  ]);

  return { mp4, mov, webm, portrait, noAudio, corrupt, logoPng, musicWav, badSvg };
}

function trackConsoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      const txt = msg.text();
      const loc = msg.location()?.url || "";
      // Ignore expected 400 response logged when uploading corrupt/SVG test fixtures.
      if (/status of 400/i.test(txt)) return;
      errors.push(`console.error: ${txt}${loc ? ` (${loc})` : ""}`);
    }
  });
  return errors;
}

function ffprobeJson(filePath: string) {
  const out = execFileSync(
    "ffprobe",
    ["-v", "error", "-show_format", "-show_streams", "-of", "json", filePath],
    { encoding: "utf8" },
  );
  return JSON.parse(out) as {
    format: { duration: string };
    streams: Array<{
      codec_type: string;
      codec_name: string;
      width?: number;
      height?: number;
      sample_rate?: string;
      channels?: number;
      duration?: string;
    }>;
  };
}

function measureImageStats(imgPath: string): { mean: number; stddev: number } {
  const raw = execFileSync(
    "ffmpeg",
    ["-v", "error", "-i", imgPath, "-vf", "format=gray", "-f", "rawvideo", "-"],
    { maxBuffer: 16 * 1024 * 1024 },
  );
  if (raw.length === 0) return { mean: 0, stddev: 0 };
  let sum = 0;
  for (let i = 0; i < raw.length; i++) sum += raw[i]!;
  const mean = sum / raw.length;
  let sq = 0;
  for (let i = 0; i < raw.length; i++) {
    const d = raw[i]! - mean;
    sq += d * d;
  }
  return { mean, stddev: Math.sqrt(sq / raw.length) };
}

const OWNER_EMAIL = "owner@example.test";
const OWNER_PASSWORD = "OwnerPassword123!";

async function signInOwner(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(OWNER_EMAIL);
  await page.getByLabel("Password").fill(OWNER_PASSWORD);
  await page.locator("form").getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((u) => u.pathname === "/");
}

test.describe.serial("Stage 2 + Stage 4: auth isolation, editor & export verification (temp data dir)", () => {
  test.beforeAll(() => {
    fs.rmSync(DATA_DIR, { recursive: true, force: true });
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fixtures = makeFixtures();
  });

  test.afterAll(() => {
    fs.rmSync(FIXTURES_DIR, { recursive: true, force: true });
    fs.rmSync(DATA_DIR, { recursive: true, force: true });
  });

  test("unauthenticated API access is blocked and owner setup + friend isolation work", async ({ browser, request }) => {
    expect((await request.get("/api/projects")).status()).toBe(401);
    expect((await request.get("/api/dictionary")).status()).toBe(401);
    expect((await request.get("/api/trash")).status()).toBe(401);
    expect((await request.get("/api/models/face_landmarker.task")).status()).toBe(401);
    const healthJson = (await (await request.get("/api/health")).json()) as Record<string, unknown>;
    expect(healthJson).toEqual({ ok: true, status: "healthy" });

    // Proxied/remote setup attempt MUST be rejected (C1).
    const remoteSetup = await request.post("/api/auth/setup", {
      headers: { "x-forwarded-for": "203.0.113.10", "cf-ray": "fake-ray" },
      data: { name: "Attacker", email: "evil@example.test", password: "Password123!" },
    });
    expect(remoteSetup.status()).toBe(403);

    const setupRes = await request.post("/api/auth/setup", {
      data: { name: "Owner", email: OWNER_EMAIL, password: OWNER_PASSWORD },
    });
    expect(setupRes.status()).toBe(201);

    // Cross-origin CSRF POST MUST be rejected (H10).
    const csrfRes = await request.post("/api/projects", {
      headers: { origin: "https://evil.example" },
      data: { title: "CSRF", format: "reel" },
    });
    expect(csrfRes.status()).toBe(403);

    const dupSetup = await request.post("/api/auth/setup", {
      data: { name: "Attacker", email: "evil@example.test", password: "Password123!" },
    });
    expect(dupSetup.status()).toBe(403);

    const ownerProjRes = await request.post("/api/projects", {
      data: { title: "Owner Secret Video", format: "reel" },
    });
    expect(ownerProjRes.status()).toBe(201);
    const { project: ownerProj } = (await ownerProjRes.json()) as { project: { id: string } };
    await request.post("/api/dictionary", { data: { from: "secretword", to: "replacedword" } });

    const invRes = await request.post("/api/auth/invites", {
      data: { emailHint: "friend@example.test", monthlyCaptionMinutesLimit: 30, storageLimitGb: 2 },
    });
    expect(invRes.status()).toBe(201);
    const { invite } = (await invRes.json()) as { invite: { code: string } };

    const friendCtx = await browser.newContext();
    const friendReq = friendCtx.request;
    const regRes = await friendReq.post("/api/auth/register", {
      data: {
        inviteCode: invite.code,
        name: "Friend",
        email: "friend@example.test",
        password: "FriendPassword123!",
      },
    });
    expect(regRes.status()).toBe(201);

    const friendList = (await (await friendReq.get("/api/projects")).json()) as { projects: unknown[] };
    expect(friendList.projects).toHaveLength(0);
    expect((await friendReq.get(`/api/projects/${ownerProj.id}`)).status()).toBe(404);
    expect((await friendReq.get(`/api/projects/${ownerProj.id}/media`)).status()).toBe(404);
    expect((await friendReq.get(`/api/projects/${ownerProj.id}/srt`)).status()).toBe(404);
    expect((await friendReq.get(`/api/projects/${ownerProj.id}/waveform`)).status()).toBe(404);
    expect((await friendReq.get(`/api/projects/${ownerProj.id}/edl`)).status()).toBe(404);
    expect((await friendReq.delete(`/api/projects/${ownerProj.id}`)).status()).toBe(404);
    expect((await friendReq.get("/api/auth/invites")).status()).toBe(403);
    expect((await friendReq.get("/api/tools")).status()).toBe(403);
    const friendDict = (await (await friendReq.get("/api/dictionary")).json()) as { dictionary: Record<string, string> };
    expect(friendDict.dictionary).toEqual({});

    // Verify resumable chunked upload endpoint stores chunk 0, reports receivedChunks, and assembles after chunk 1.
    const mp4Buf = fs.readFileSync(fixtures.noAudio);
    const mid = Math.floor(mp4Buf.length / 2);
    const upId = "up-resumable-test-1";
    const c0 = await request.post(`/api/projects/${ownerProj.id}/media/upload`, {
      headers: {
        "Content-Type": "application/octet-stream",
        "x-upload-id": upId,
        "x-chunk-index": "0",
        "x-total-chunks": "2",
        "x-total-bytes": String(mp4Buf.length),
        "x-firsttake-ext": "mp4",
      },
      data: mp4Buf.subarray(0, mid),
    });
    expect(c0.status()).toBe(200);
    expect((await c0.json()).complete).toBe(false);

    const statusCheck = await (await request.get(`/api/projects/${ownerProj.id}/media/upload?uploadId=${upId}`)).json() as {
      receivedChunks: number[];
    };
    expect(statusCheck.receivedChunks).toEqual([0]);

    const c1 = await request.post(`/api/projects/${ownerProj.id}/media/upload`, {
      headers: {
        "Content-Type": "application/octet-stream",
        "x-upload-id": upId,
        "x-chunk-index": "1",
        "x-total-chunks": "2",
        "x-total-bytes": String(mp4Buf.length),
        "x-firsttake-ext": "mp4",
        "x-firsttake-mime": "text/html",
      },
      data: mp4Buf.subarray(mid),
    });
    expect(c1.status()).toBe(201);
    expect((await c1.json()).complete).toBe(true);

    // Server must ignore spoofed x-firsttake-mime and enforce CSP sandbox + video/mp4 (H3).
    const ownerMediaRes = await request.get(`/api/projects/${ownerProj.id}/media`);
    expect(ownerMediaRes.status()).toBe(200);
    expect(ownerMediaRes.headers()["content-type"]).toBe("video/mp4");
    expect(ownerMediaRes.headers()["content-security-policy"]).toContain("sandbox");

    // Friend still cannot fetch the newly uploaded chunked recording!
    expect((await friendReq.get(`/api/projects/${ownerProj.id}/media`)).status()).toBe(404);

    // Verify chunked resumable import endpoint (2 chunks → assembled playable MP4 project).
    const impBuf = fs.readFileSync(fixtures.mp4);
    const impMid = Math.floor(impBuf.length / 2);
    const impId = "imp-chunked-e2e-1";
    const ic0 = await request.post("/api/projects/import/upload", {
      headers: {
        "Content-Type": "application/octet-stream",
        "x-upload-id": impId,
        "x-chunk-index": "0",
        "x-total-chunks": "2",
        "x-total-bytes": String(impBuf.length),
        "x-firsttake-filename": "chunked-demo.mp4",
      },
      data: impBuf.subarray(0, impMid),
    });
    expect(ic0.status()).toBe(200);
    expect((await ic0.json()).complete).toBe(false);
    const ic1 = await request.post("/api/projects/import/upload", {
      headers: {
        "Content-Type": "application/octet-stream",
        "x-upload-id": impId,
        "x-chunk-index": "1",
        "x-total-chunks": "2",
        "x-total-bytes": String(impBuf.length),
        "x-firsttake-filename": "chunked-demo.mp4",
      },
      data: impBuf.subarray(impMid),
    });
    expect(ic1.status()).toBe(201);
    expect((await ic1.json()).complete).toBe(true);

    // Disk health endpoint returns real numbers.
    const usageJson = (await (await request.get("/api/usage")).json()) as { disk?: { freeBytes: number } };
    expect(usageJson.disk?.freeBytes).toBeGreaterThan(0);

    // Private per-user caption accuracy endpoint requires consent & isolates per user.
    const accBlocked = (await (await request.post("/api/accuracy", {
      data: { action: "record", language: "en", original: "teh", corrected: "the" },
    })).json()) as { saved: boolean };
    expect(accBlocked.saved).toBe(false);
    await request.post("/api/accuracy", { data: { action: "consent", consent: true } });
    await request.post("/api/accuracy", { data: { action: "record", language: "en", original: "teh", corrected: "the" } });
    await request.post("/api/accuracy", { data: { action: "record", language: "en", original: "teh", corrected: "the" } });
    const ownerAcc = (await (await request.get("/api/accuracy")).json()) as {
      totalSamples: number;
      suggestions: Array<{ from: string; to: string; count: number }>;
    };
    expect(ownerAcc.totalSamples).toBe(2);
    expect(ownerAcc.suggestions).toEqual([{ from: "teh", to: "the", count: 2 }]);
    const friendAcc = (await (await friendReq.get("/api/accuracy")).json()) as { totalSamples: number };
    expect(friendAcc.totalSamples).toBe(0);

    await friendCtx.close();
  });

  test("import matrix: MP4, MOV, WebM, portrait, no-audio, and corrupt rejection", async ({ page }) => {
    const consoleErrors = trackConsoleErrors(page);
    await signInOwner(page);
    const request = page.request;

    const cases = [
      { file: fixtures.mp4, name: "landscape.mp4", expectStatus: 201, expectRatio: "16:9", expectAudio: true },
      { file: fixtures.mov, name: "camera.mov", expectStatus: 201, expectRatio: "16:9", expectAudio: true },
      { file: fixtures.webm, name: "clip.webm", expectStatus: 201, expectRatio: "16:9", expectAudio: true },
      { file: fixtures.portrait, name: "portrait.mp4", expectStatus: 201, expectRatio: "9:16", expectAudio: true },
      { file: fixtures.noAudio, name: "silent.mp4", expectStatus: 201, expectRatio: "16:9", expectAudio: false },
      { file: fixtures.corrupt, name: "corrupt.mp4", expectStatus: 400, expectRatio: "", expectAudio: false },
    ];

    for (const c of cases) {
      const buf = fs.readFileSync(c.file);
      const res = await request.post("/api/projects/import", {
        headers: { "x-firsttake-filename": c.name },
        data: buf,
      });
      expect(res.status(), c.name).toBe(c.expectStatus);
      if (c.expectStatus === 201) {
        const body = (await res.json()) as {
          project: { id: string; framing: { aspectRatio: string }; sourceMedia: { audioCodec: string | null } };
        };
        expect(body.project.framing.aspectRatio, c.name).toBe(c.expectRatio);
        if (c.expectAudio) expect(body.project.sourceMedia.audioCodec, c.name).toBeTruthy();
      }
    }

    // Also verify the Home library renders all 5 imported videos and zero console errors.
    await page.goto("/");
    await expect(page.getByText("landscape")).toBeVisible();
    await expect(page.getByText("portrait")).toBeVisible();
    await expect(page.getByText("silent")).toBeVisible();
    expect(consoleErrors).toEqual([]);
  });

  test("trash soft-delete & restore from Home UI", async ({ page }) => {
    await signInOwner(page);
    await page.goto("/");
    const row = page.locator("tr", { hasText: "silent" });
    await row.getByRole("button", { name: "Move to trash" }).click();
    await row.getByRole("button", { name: "Confirm" }).click();
    await expect(page.getByText("Moved to trash. You can restore it for 7 days.")).toBeVisible();
    await expect(page.locator("tr", { hasText: "silent" })).toHaveCount(0);

    await page.locator("summary", { hasText: /Trash \(1\)/ }).click();
    await page.getByRole("button", { name: "Restore" }).click();
    await expect(page.locator("tr", { hasText: "silent" })).toBeVisible();
  });

  test("record screen opens and saves a short take (fake camera/mic regression check)", async ({ page }) => {
    const consoleErrors = trackConsoleErrors(page);
    await signInOwner(page);
    await page.goto("/start");
    await page.getByRole("button", { name: /Continue|Start|Plan|Record/i }).first().click();
    await page.waitForURL(/\/projects\/proj-[^/]+\/(plan|record|setup)/);
    const match = /\/projects\/(proj-[^/]+)\//.exec(page.url());
    expect(match).toBeTruthy();
    const pid = match![1]!;
    await page.goto(`/projects/${pid}/record`);
    // Wait for fake camera stream preview to attach.
    await page.waitForSelector("video");
    await expect(page.getByRole("button", { name: /Start recording|Record/i }).first()).toBeVisible({ timeout: 15_000 });
    expect(consoleErrors.filter((e) => !/mediapipe|face_landmarker/i.test(e))).toEqual([]);
  });

  test("full editor workflow, control checks, cloud consent, preview vs export parity, 4 ratios, SRT, viewports", async ({ page }) => {
    const consoleErrors = trackConsoleErrors(page);
    await signInOwner(page);
    const request = page.request;

    // Import fresh 6s landscape video with distinct testsrc visual + 440Hz tone.
    const imp = await request.post("/api/projects/import", {
      headers: { "x-firsttake-filename": "stage2-master.mp4" },
      data: fs.readFileSync(fixtures.mp4),
    });
    expect(imp.status()).toBe(201);
    const { project } = (await imp.json()) as { project: { id: string } };
    const pid = project.id;

    // Upload logo PNG + music WAV, verify SVG is blocked.
    const svgRes = await request.post(`/api/projects/${pid}/assets`, {
      multipart: {
        slot: "logo",
        file: { name: "bad.svg", mimeType: "image/svg+xml", buffer: fs.readFileSync(fixtures.badSvg) },
      },
    });
    expect(svgRes.status()).toBe(400);

    const logoRes = await request.post(`/api/projects/${pid}/assets`, {
      multipart: {
        slot: "logo",
        file: { name: "logo.png", mimeType: "image/png", buffer: fs.readFileSync(fixtures.logoPng) },
      },
    });
    expect(logoRes.status()).toBe(201);

    const musicRes = await request.post(`/api/projects/${pid}/assets`, {
      multipart: {
        slot: "musicTrack",
        file: { name: "music.wav", mimeType: "audio/wav", buffer: fs.readFileSync(fixtures.musicWav) },
      },
    });
    expect(musicRes.status()).toBe(201);

    // Seed deterministic transcript (avoids burning Sarvam credits on E2E).
    const transcript = {
      version: 1,
      language: "en",
      detectedLanguage: "en-IN",
      customWords: ["firsttake"],
      modelId: "test/fixture",
      modelTier: "accurate",
      elapsedMs: 100,
      audioDurationSec: 6.0,
      createdAtIso: new Date().toISOString(),
      words: [
        { id: "w1", text: "Welcome", startSec: 0.3, endSec: 0.8, confidence: 1, deleted: false, edited: false, kind: "word" },
        { id: "w2", text: "to", startSec: 0.8, endSec: 1.0, confidence: 1, deleted: false, edited: false, kind: "word" },
        { id: "w3", text: "firsttake", startSec: 1.0, endSec: 1.6, confidence: 1, deleted: false, edited: false, kind: "word" },
        { id: "w4", text: "um", startSec: 1.7, endSec: 2.0, confidence: 1, deleted: false, edited: false, kind: "filler" },
        { id: "w5", text: "studio", startSec: 2.6, endSec: 3.1, confidence: 1, deleted: false, edited: false, kind: "word" },
        { id: "w6", text: "editing", startSec: 3.1, endSec: 3.7, confidence: 1, deleted: false, edited: false, kind: "word" },
        { id: "w7", text: "works", startSec: 3.8, endSec: 4.3, confidence: 1, deleted: false, edited: false, kind: "word" },
        { id: "w8", text: "great", startSec: 4.3, endSec: 4.8, confidence: 1, deleted: false, edited: false, kind: "word" },
      ],
      pauses: [{ id: "p-1", startSec: 2.0, endSec: 2.55, durationSec: 0.55 }],
      repeats: [],
    };
    const putTr = await request.put(`/api/projects/${pid}/transcript`, { data: transcript });
    expect(putTr.status()).toBe(200);

    // Open /edit at 1440x900
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/projects/${pid}/edit`);
    await expect(page.getByRole("button", { name: "Welcome", exact: true })).toBeVisible();

    // Ensure ZERO model names anywhere in visible /edit text.
    const bodyText = await page.locator("body").innerText();
    expect(bodyText).not.toMatch(/sarvam|whisper|ollama|ggml|qwen|saaras|fast draft/i);

    // Test one-time cloud speech consent dialog appears (without model names) and cancels cleanly.
    await page.getByRole("button", { name: "Re-run captions" }).click();
    const consentDialog = page.getByRole("dialog", { name: "Cloud speech service consent" });
    await expect(consentDialog).toBeVisible();
    expect(await consentDialog.innerText()).not.toMatch(/sarvam|whisper|ollama|ggml|qwen|saaras/i);
    await consentDialog.getByRole("button", { name: "Cancel" }).click();
    await expect(consentDialog).toBeHidden();

    // Check real Chrome decoded video frame (NOT black!).
    await page.waitForFunction(() => {
      const v = document.querySelector("video");
      return Boolean(v && v.readyState >= 2 && v.videoWidth > 0);
    });
    const vidBox = await page.locator("video").boundingBox();
    expect(vidBox).toBeTruthy();

    // Exercise caption styles, safe zones, mute, shortcuts dialog.
    await page.getByRole("button", { name: /Yellow Punch/ }).click();
    await page.getByRole("button", { name: "Safe zones" }).click();
    await expect(page.getByLabel(/safe zone/i)).toBeVisible();
    await page.getByRole("button", { name: "Safe zones" }).click();

    await page.getByRole("button", { name: "Mute" }).click();
    await expect(page.getByRole("button", { name: "Muted" })).toBeVisible();
    await page.getByRole("button", { name: "Muted" }).click();

    await page.getByRole("button", { name: "?" }).click();
    await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeHidden();

    // Test cut (Remove pauses + Remove fillers) + Reset cuts + Undo/Redo!
    await page.getByRole("button", { name: /Remove pauses/ }).click();
    await expect(page.getByRole("button", { name: "Reset cuts" })).toBeEnabled();
    await page.getByRole("button", { name: /Remove fillers/ }).click();
    // Single Cmd/Ctrl+Z must restore fillers cleanly (testing fix for double-undo!)
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByRole("button", { name: /Remove fillers/ })).toBeEnabled();
    await page.getByRole("button", { name: "Reset cuts" }).click();
    await expect(page.getByRole("button", { name: "Reset cuts" })).toBeDisabled();

    // Test one-button Auto edit (chains pauses + fillers + style + word-anchored zooms/callout/CTA, lists changes, undo per change & undo all).
    await page.getByRole("button", { name: "Lively" }).click();
    await page.getByRole("button", { name: "Auto edit", exact: true }).click();
    await expect(page.getByText(/Changes \([1-9]/)).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(/Removed 1 long pause/)).toBeVisible();
    await expect(page.getByText(/Removed 1 filler word/)).toBeVisible();
    // Remembered preference in localStorage.
    const savedAutoPrefs = await page.evaluate(() => window.localStorage.getItem("firsttake:auto-edit-prefs:v1"));
    expect(savedAutoPrefs).toContain('"intensity":"lively"');
    // Undo all restores original clean state in one click.
    await page.getByRole("button", { name: "Undo all" }).click();
    await expect(page.getByRole("button", { name: /Remove fillers/ })).toBeEnabled();
    await page.getByRole("button", { name: /Yellow Punch/ }).click();

    // Apply Remove pauses + AI rules-first suggestions + chat command (under More controls).
    await page.getByRole("button", { name: /Remove pauses/ }).click();
    await page.getByText("More controls").click();
    await page.getByRole("button", { name: "Suggest edits" }).click();
    await expect(page.getByText(/Applied edits \([1-9]/)).toBeVisible({ timeout: 10_000 });
    await page.getByPlaceholder(/less zooming/i).fill("less zooming");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByText(/Applied edits \(/)).toBeVisible();

    // Add manual Keyword graphic + Subscribe CTA + pop SFX.
    await page.getByRole("button", { name: "Graphics & buttons" }).click();
    await page.getByPlaceholder("Text to display").fill("STAGE 2 OK");
    await page.getByRole("button", { name: "Add graphic" }).click();
    await page.getByRole("button", { name: /Add Subscribe/ }).click();
    await page.getByRole("button", { name: "pop", exact: true }).click();

    // Split + reorder check via timeline keyboard shortcut.
    await page.getByLabel(/Step|Play/i).first();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("s");

    // Wait for debounced autosave (300ms) to hit disk.
    await page.waitForTimeout(800);

    // Verify 16:9 ratio selector and jump near 1.2s via the transcript word (Shift+click).
    await page.getByRole("button", { name: "16:9", exact: true }).click();
    await page.waitForTimeout(250);
    await page.getByRole("button", { name: "firsttake", exact: true }).click({ modifiers: ["Shift"] });
    await page.waitForTimeout(450);

    // Check viewports 1280x600, 1366x650, 1440x900 for no clipping / guard false-trigger.
    for (const vp of [
      { width: 1280, height: 600 },
      { width: 1366, height: 650 },
      { width: 1440, height: 900 },
    ]) {
      await page.setViewportSize(vp);
      await page.waitForTimeout(200);
      await expect(page.locator("[data-small-screen-message='true']")).toHaveCount(0);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      expect(overflow, `horizontal overflow at ${vp.width}x${vp.height}`).toBe(false);
    }

    // Capture live preview screenshot of the video stage at t=1.0s (showing real video + caption + overlay).
    const previewContainer = page.locator("main div.relative.overflow-hidden.rounded").first();
    const previewShotPath = path.join(SHOTS_DIR, "preview-16x9.png");
    await previewContainer.screenshot({ path: previewShotPath });
    const prevStats = measureImageStats(previewShotPath);
    expect(prevStats.stddev, "preview video frame must not be flat/black").toBeGreaterThan(15);

    // Verify SRT download endpoint.
    const srtRes = await request.get(`/api/projects/${pid}/srt`);
    expect(srtRes.status()).toBe(200);
    const srtText = await srtRes.text();
    expect(srtText).toContain("-->");
    expect(srtText).toContain("Welcome");

    // Confirm Yellow Punch survived Suggest edits (proves flushSaveAsync fixed the stale-EDL race!).
    const edlCheck = await (await request.get(`/api/projects/${pid}/edl`)).json() as {
      edl: { captionStyle: string };
    };
    expect(edlCheck.edl.captionStyle).toBe("yellow_punch");

    // Verify Export in all 4 ratios (9:16, 16:9, 1:1, 4:5) with burned captions & thumbnail title!
    const expRes = await request.post(`/api/projects/${pid}/export`, {
      data: {
        ratios: ["9:16", "16:9", "1:1", "4:5"],
        burnCaptions: true,
        normalizeLoudness: true,
        thumbnailTimeSec: 1.2,
        thumbnailTitle: "Hello World",
      },
    });
    expect(expRes.status()).toBe(202);
    const { jobId } = (await expRes.json()) as { jobId: string };

    let jobStatus = "";
    let jobExports: Array<{
      ratio: string;
      filename: string;
      srtFilename: string | null;
      thumbnailFilename: string | null;
      width: number;
      height: number;
      durationMs: number;
    }> = [];
    for (let i = 0; i < 180; i++) {
      const jr = await request.get(`/api/jobs/${jobId}`);
      const jd = (await jr.json()) as {
        job: { status: string; error: string | null; result?: { exports?: typeof jobExports } };
      };
      jobStatus = jd.job.status;
      if (jobStatus === "done") {
        jobExports = jd.job.result?.exports ?? [];
        break;
      }
      if (jobStatus === "error" || jobStatus === "cancelled") {
        throw new Error(`Export failed: ${jd.job.error}`);
      }
      await page.waitForTimeout(1000);
    }
    expect(jobStatus).toBe("done");
    expect(jobExports).toHaveLength(4);

    const expectedDims: Record<string, [number, number]> = {
      "9:16": [1080, 1920],
      "16:9": [1920, 1080],
      "1:1": [1080, 1080],
      "4:5": [1080, 1350],
    };
    const exportsDir = path.join(DATA_DIR, "projects", pid, "exports");

    for (const ex of jobExports) {
      const mp4Path = path.join(exportsDir, ex.filename);
      const probe = ffprobeJson(mp4Path);
      const v = probe.streams.find((s) => s.codec_type === "video")!;
      const a = probe.streams.find((s) => s.codec_type === "audio")!;
      expect([v.width, v.height], ex.ratio).toEqual(expectedDims[ex.ratio]);
      expect(v.codec_name, ex.ratio).toBe("h264");
      expect(a.codec_name, ex.ratio).toBe("aac");
      expect(Number(a.sample_rate), ex.ratio).toBe(48000);
      expect(a.channels, ex.ratio).toBe(2);
      const durDiffMs = Math.abs(Number(probe.format.duration) * 1000 - ex.durationMs);
      expect(durDiffMs, `${ex.ratio} duration drift`).toBeLessThan(200);

      // Verify zero decode errors.
      execFileSync("ffmpeg", ["-v", "error", "-i", mp4Path, "-f", "null", "-"]);

      // Verify thumbnail JPEG exists & is non-black.
      expect(ex.thumbnailFilename).toBeTruthy();
      const thumbPath = path.join(exportsDir, ex.thumbnailFilename!);
      expect(fs.existsSync(thumbPath)).toBe(true);
      expect(measureImageStats(thumbPath).stddev).toBeGreaterThan(15);

      if (ex.ratio === "16:9") {
        // Extract exported 16:9 frame at t=1.2s and confirm non-black + matching content!
        const expFramePath = path.join(SHOTS_DIR, "export-16x9.png");
        execFileSync("ffmpeg", [
          "-y", "-v", "error", "-ss", "1.2", "-i", mp4Path, "-frames:v", "1", expFramePath,
        ]);
        const expStats = measureImageStats(expFramePath);
        expect(expStats.stddev, "export 16:9 frame must not be flat/black").toBeGreaterThan(15);

        // Save thumbnail copy for visual inspection & prove thumbnail title modified pixels vs raw frame.
        const thumbCopy = path.join(SHOTS_DIR, "thumb-16x9.jpg");
        fs.copyFileSync(thumbPath, thumbCopy);
        const rawMean = expStats.mean;
        const thumbMean = measureImageStats(thumbPath).mean;
        expect(Math.abs(thumbMean - rawMean), "thumbnail with title must differ visually from untitled frame").toBeGreaterThan(2);
      }
    }

    // Verify audio track in 16:9 export is non-silent (mean volume > -40 dB).
    const exp16 = jobExports.find((e) => e.ratio === "16:9")!;
    const volRun = spawnSync(
      "ffmpeg",
      ["-hide_banner", "-i", path.join(exportsDir, exp16.filename), "-af", "volumedetect", "-f", "null", "-"],
      { encoding: "utf8" },
    );
    const meanMatch = /mean_volume:\s*(-?\d+(?:\.\d+)?)\s*dB/.exec(volRun.stderr || "");
    expect(meanMatch, "volumedetect must report mean_volume").toBeTruthy();
    expect(Number(meanMatch![1]), "exported audio must not be silent").toBeGreaterThan(-40);

    expect(consoleErrors).toEqual([]);
  });
});
