import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createProject,
  deleteProject,
  getProjectDir,
  listProjects,
  listTrashProjects,
  moveProjectToTrash,
  permanentlyDeleteFromTrash,
  purgeExpiredTrash,
  readProject,
  restoreProjectFromTrash,
  TRASH_RETENTION_MS,
  writeJsonAtomic,
} from "@/lib/server/project-store";

describe("project-store data safety (isolated temp dir)", () => {
  let tmpRoot = "";
  let prevDataDir: string | undefined;

  beforeEach(() => {
    prevDataDir = process.env.FIRSTTAKE_DATA_DIR;
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "firsttake-store-test-"));
    process.env.FIRSTTAKE_DATA_DIR = path.join(tmpRoot, "data");
  });

  afterEach(() => {
    if (prevDataDir === undefined) delete process.env.FIRSTTAKE_DATA_DIR;
    else process.env.FIRSTTAKE_DATA_DIR = prevDataDir;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  it("writes JSON atomically without leaving .tmp files", () => {
    const file = path.join(tmpRoot, "data", "nested", "sample.json");
    writeJsonAtomic(file, { ok: true, count: 3 });
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({ ok: true, count: 3 });
    const dirEntries = fs.readdirSync(path.dirname(file));
    expect(dirEntries).toEqual(["sample.json"]);
  });

  it("moves deleted projects to 7-day trash and restores them intact", () => {
    const project = createProject({ title: "Protected Take", format: "reel" });
    const markerFile = path.join(getProjectDir(project.id), "source.mp4");
    fs.writeFileSync(markerFile, Buffer.from("immutable-video-bytes"));

    expect(deleteProject(project.id)).toBe(true);
    expect(listProjects()).toHaveLength(0);
    expect(readProject(project.id)).toBeNull();

    const trashed = listTrashProjects();
    expect(trashed).toHaveLength(1);
    expect(trashed[0]!.id).toBe(project.id);
    expect(trashed[0]!.title).toBe("Protected Take");
    const expiresMs = Date.parse(trashed[0]!.expiresAtIso) - Date.parse(trashed[0]!.deletedAtIso);
    expect(expiresMs).toBe(TRASH_RETENTION_MS);

    const restored = restoreProjectFromTrash(project.id);
    expect(restored?.title).toBe("Protected Take");
    expect(listProjects()).toHaveLength(1);
    expect(listTrashProjects()).toHaveLength(0);
    expect(fs.readFileSync(markerFile, "utf8")).toBe("immutable-video-bytes");
  });

  it("purges only expired (>7 days) trash entries and keeps active projects untouched", () => {
    const active = createProject({ title: "Keep Active", format: "youtube" });
    const recent = createProject({ title: "Keep Recent Trash", format: "reel" });
    const old = createProject({ title: "Expire Old Trash", format: "reel" });

    moveProjectToTrash(recent.id);
    moveProjectToTrash(old.id);

    const futureAfter6Days = Date.now() + 6 * 24 * 60 * 60 * 1000;
    expect(purgeExpiredTrash(futureAfter6Days)).toBe(0);
    expect(listTrashProjects(futureAfter6Days)).toHaveLength(2);

    const futureAfter8Days = Date.now() + 8 * 24 * 60 * 60 * 1000;
    expect(purgeExpiredTrash(futureAfter8Days)).toBe(2);
    expect(listTrashProjects(futureAfter8Days)).toHaveLength(0);
    expect(readProject(active.id)?.title).toBe("Keep Active");
  });

  it("permanently deletes only from trash", () => {
    const p = createProject({ title: "Trash Only", format: "reel" });
    expect(permanentlyDeleteFromTrash(p.id)).toBe(false);
    expect(readProject(p.id)).not.toBeNull();
    moveProjectToTrash(p.id);
    expect(permanentlyDeleteFromTrash(p.id)).toBe(true);
    expect(listTrashProjects()).toHaveLength(0);
  });

  it("backs up and restores data via CLI with SHA-256 verification and refuses unsafe overwrites", () => {
    const p = createProject({ title: "Backup Target", format: "youtube" });
    const dataDir = path.join(tmpRoot, "data");
    const backupDir = path.join(tmpRoot, "backups");
    const restoreDir = path.join(tmpRoot, "restored");
    fs.writeFileSync(path.join(dataDir, "dictionary.json"), JSON.stringify({ hello: "world" }));

    const backupOut = JSON.parse(
      execFileSync(
        "node",
        ["scripts/backup.mjs", "--data-dir", dataDir, "--out", backupDir, "--keep", "5"],
        { encoding: "utf8" },
      ),
    ) as { ok: boolean; archive: string; checksum: string; files: number };
    expect(backupOut.ok).toBe(true);
    expect(fs.existsSync(backupOut.archive)).toBe(true);
    expect(fs.existsSync(backupOut.checksum)).toBe(true);

    const restoreOut = JSON.parse(
      execFileSync(
        "node",
        ["scripts/restore.mjs", "--archive", backupOut.archive, "--data-dir", restoreDir],
        { encoding: "utf8" },
      ),
    ) as { ok: boolean; jsonFilesVerified: number };
    expect(restoreOut.ok).toBe(true);
    expect(restoreOut.jsonFilesVerified).toBeGreaterThanOrEqual(2);
    const restoredProj = JSON.parse(
      fs.readFileSync(path.join(restoreDir, "projects", p.id, "project.json"), "utf8"),
    ) as { title: string };
    expect(restoredProj.title).toBe("Backup Target");
    expect(JSON.parse(fs.readFileSync(path.join(restoreDir, "dictionary.json"), "utf8"))).toEqual({
      hello: "world",
    });

    // Must refuse to overwrite non-empty target without --force.
    expect(() =>
      execFileSync("node", ["scripts/restore.mjs", "--archive", backupOut.archive, "--data-dir", restoreDir], {
        stdio: "pipe",
      }),
    ).toThrow();

    // Tampering with archive fails SHA-256 check.
    fs.appendFileSync(backupOut.archive, Buffer.from("corrupt"));
    expect(() =>
      execFileSync(
        "node",
        ["scripts/restore.mjs", "--archive", backupOut.archive, "--data-dir", path.join(tmpRoot, "restored2")],
        { stdio: "pipe" },
      ),
    ).toThrow();

    // Archive with path traversal entry must be rejected before extraction.
    const evilTar = path.join(tmpRoot, "evil.tar.gz");
    execFileSync(
      "python3",
      [
        "-c",
        `import io, tarfile; t=tarfile.open(${JSON.stringify(evilTar)}, "w:gz"); b=b"bad"; i=tarfile.TarInfo("../evil.txt"); i.size=len(b); t.addfile(i, io.BytesIO(b)); t.close()`,
      ],
      { stdio: "pipe" },
    );
    expect(() =>
      execFileSync(
        "node",
        ["scripts/restore.mjs", "--archive", evilTar, "--data-dir", path.join(tmpRoot, "restored3"), "--allow-unsigned"],
        { stdio: "pipe" },
      ),
    ).toThrow();
  });
});
