import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cleanStaleTempFiles, getDiskHealth } from "@/lib/server/disk-health";
import { getJob, registerJobRecoveryHandler } from "@/lib/server/jobs";
import { createProject, readProject, writeJsonAtomic } from "@/lib/server/project-store";

describe("LAUNCH §6 reliability: disk cleanup & one-time job restart retry", () => {
  let tmpRoot = "";
  let prevDataDir: string | undefined;

  beforeEach(() => {
    prevDataDir = process.env.FIRSTTAKE_DATA_DIR;
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "firsttake-rel-test-"));
    process.env.FIRSTTAKE_DATA_DIR = path.join(tmpRoot, "data");
  });

  afterEach(() => {
    if (prevDataDir === undefined) delete process.env.FIRSTTAKE_DATA_DIR;
    else process.env.FIRSTTAKE_DATA_DIR = prevDataDir;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("reports real disk health and cleans ONLY stale temporary files (never projects)", () => {
    const health = getDiskHealth();
    expect(health.totalBytes).toBeGreaterThan(0);
    expect(health.freeBytes).toBeGreaterThanOrEqual(0);
    expect(typeof health.lowDisk).toBe("boolean");

    const proj = createProject({ title: "Keep Me Safe", format: "reel" });
    const oldTmpImport = path.join(tmpRoot, "data", "tmp-imports", "usr-1", "stale-up");
    const oldProjUpload = path.join(tmpRoot, "data", "projects", proj.id, "uploads", "abandoned");
    const freshTmpImport = path.join(tmpRoot, "data", "tmp-imports", "usr-1", "fresh-up");
    fs.mkdirSync(oldTmpImport, { recursive: true });
    fs.mkdirSync(oldProjUpload, { recursive: true });
    fs.mkdirSync(freshTmpImport, { recursive: true });
    fs.writeFileSync(path.join(oldTmpImport, "chunk-0"), Buffer.alloc(1024));
    fs.writeFileSync(path.join(oldProjUpload, "chunk-0"), Buffer.alloc(512));
    fs.writeFileSync(path.join(freshTmpImport, "chunk-0"), Buffer.alloc(512));

    const twoDaysAgo = new Date(Date.now() - 48 * 60 * 60 * 1000);
    fs.utimesSync(oldProjUpload, twoDaysAgo, twoDaysAgo);
    fs.utimesSync(path.join(tmpRoot, "data", "tmp-imports", "usr-1"), twoDaysAgo, twoDaysAgo);
    // Keep freshTmpImport recent while making usr-1? Better put old directly under tmp-imports:
    const oldDirect = path.join(tmpRoot, "data", "tmp-imports", "old-direct");
    fs.mkdirSync(oldDirect, { recursive: true });
    fs.writeFileSync(path.join(oldDirect, "chunk-0"), Buffer.alloc(2048));
    fs.utimesSync(oldDirect, twoDaysAgo, twoDaysAgo);
    fs.utimesSync(path.join(tmpRoot, "data", "tmp-imports", "usr-1"), new Date(), new Date());

    const res = cleanStaleTempFiles(24 * 60 * 60 * 1000);
    expect(res.removedCount).toBeGreaterThanOrEqual(2);
    expect(fs.existsSync(oldDirect)).toBe(false);
    expect(fs.existsSync(oldProjUpload)).toBe(false);
    expect(fs.existsSync(freshTmpImport)).toBe(true);
    // Active project MUST still exist intact!
    expect(readProject(proj.id)?.title).toBe("Keep Me Safe");
  });

  it("retries an interrupted job once after restart, and stops after 1 retry", async () => {
    let called = 0;
    registerJobRecoveryHandler("transcribe", (state) => {
      if (state.projectId !== "proj-retry-test") return null;
      return async (handle) => {
        called += 1;
        handle.complete({ retried: true });
      };
    });

    const jobsPath = path.join(tmpRoot, "data", "jobs.json");
    writeJsonAtomic(jobsPath, [
      {
        id: "job-retry-1",
        projectId: "proj-retry-test",
        ownerId: "usr-1",
        kind: "transcribe",
        status: "running",
        percent: 30,
        stage: "Transcribing…",
        error: null,
        startedAtMs: Date.now() - 3000,
        finishedAtMs: null,
        result: null,
        retryCount: 0,
        retrySpec: { language: "en", tier: "accurate", customWords: [], applyDictionary: false },
      },
      {
        id: "job-retry-exhausted",
        projectId: "proj-retry-test",
        ownerId: "usr-1",
        kind: "transcribe",
        status: "running",
        percent: 50,
        stage: "Transcribing…",
        error: null,
        startedAtMs: Date.now() - 4000,
        finishedAtMs: null,
        result: null,
        retryCount: 1,
        retrySpec: { language: "en", tier: "accurate", customWords: [], applyDictionary: false },
      },
    ]);

    const first = getJob("job-retry-1");
    expect(first?.retryCount).toBe(1);
    const exhausted = getJob("job-retry-exhausted");
    expect(exhausted?.status).toBe("error");
    expect(exhausted?.error).toMatch(/retrying/i);

    await new Promise((r) => setTimeout(r, 40));
    expect(called).toBe(1);
    expect(getJob("job-retry-1")?.status).toBe("done");
  });
});
