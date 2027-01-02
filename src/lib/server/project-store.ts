import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";
import { DEFAULT_BRAND_KIT, BrandKitSchema, type BrandKit } from "@/lib/schemas/brand";
import { EdlSchema, type Edl } from "@/lib/schemas/edl";
import {
  ProjectIdSchema,
  ProjectSchema,
  type ExportRecord,
  type Project,
  type ProjectFormat,
  type SourceMedia,
} from "@/lib/schemas/project";
import { TranscriptSchema, type Transcript } from "@/lib/schemas/transcript";
import type { AspectRatio } from "@/lib/framing";
import { minimalChildEnv } from "@/lib/server/child-env";
import { getDb } from "@/lib/server/db";

const execFileAsync = promisify(execFile);

export const TRASH_RETENTION_DAYS = 7;
export const TRASH_RETENTION_MS = TRASH_RETENTION_DAYS * 24 * 60 * 60 * 1000;

export function getDataRoot(): string {
  return path.resolve(process.cwd(), process.env.FIRSTTAKE_DATA_DIR || ".firsttake-data");
}
export function getProjectsDir(): string {
  return path.join(getDataRoot(), "projects");
}
export function getTrashDir(): string {
  return path.join(getDataRoot(), "trash");
}
export function getGlobalBrandPath(): string {
  return path.join(getDataRoot(), "brand.json");
}
export function getGlobalBrandAssetsDir(): string {
  return path.join(getDataRoot(), "brand-assets");
}
export function getDictionaryPath(): string {
  return path.join(getDataRoot(), "dictionary.json");
}

// Legacy snapshots kept for compatibility; prefer getters above so tests can swap FIRSTTAKE_DATA_DIR.
export const DATA_ROOT = getDataRoot();
export const PROJECTS_DIR = getProjectsDir();
export const GLOBAL_BRAND_PATH = getGlobalBrandPath();
export const GLOBAL_BRAND_ASSETS_DIR = getGlobalBrandAssetsDir();
export const MODELS_DIR = path.resolve(process.cwd(), process.env.FIRSTTAKE_MODELS_DIR || "models");

export const TrashMetaSchema = z.object({
  id: ProjectIdSchema,
  title: z.string(),
  deletedAtIso: z.string(),
  expiresAtIso: z.string(),
  bytes: z.number().int().min(0),
  ownerId: z.string().optional(),
});
export type TrashMeta = z.infer<typeof TrashMetaSchema>;

function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}

function getDirSizeBytes(dir: string): number {
  let total = 0;
  try {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) total += getDirSizeBytes(full);
      else if (entry.isFile()) total += fs.statSync(full).size;
    }
  } catch {
    return total;
  }
  return total;
}

function fsyncDirBestEffort(dir: string): void {
  let fd: number | null = null;
  try {
    fd = fs.openSync(dir, "r");
    fs.fsyncSync(fd);
  } catch {
    // Some filesystems do not support directory fsync.
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore close error on read-only dir fd.
      }
    }
  }
}

export function writeFileAtomic(filePath: string, data: Buffer | string): void {
  const dir = path.dirname(filePath);
  ensureDir(dir);
  const tmp = `${filePath}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  let fd: number | null = null;
  try {
    fd = fs.openSync(tmp, "w");
    if (typeof data === "string") {
      fs.writeFileSync(fd, data, "utf8");
    } else {
      fs.writeFileSync(fd, data);
    }
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    fs.renameSync(tmp, filePath);
    fsyncDirBestEffort(dir);
  } catch (err) {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore close error.
      }
    }
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}

export function writeJsonAtomic(filePath: string, data: unknown): void {
  writeFileAtomic(filePath, JSON.stringify(data, null, 2));
}

function assertValidProjectId(id: string): string {
  const parsed = ProjectIdSchema.safeParse(id);
  if (!parsed.success) {
    throw new Error(`Invalid project ID: ${id}`);
  }
  return parsed.data;
}

export function sanitizeFilename(name: string): string {
  const base = path.basename(name).replace(/[^a-zA-Z0-9._-]/g, "_");
  return base || "file";
}

export function getProjectDir(id: string): string {
  const safeId = assertValidProjectId(id);
  const projectsDir = getProjectsDir();
  const resolved = path.resolve(projectsDir, safeId);
  if (!resolved.startsWith(projectsDir + path.sep)) {
    throw new Error("Path traversal blocked");
  }
  return resolved;
}

export function getTrashProjectDir(id: string): string {
  const safeId = assertValidProjectId(id);
  const trashDir = getTrashDir();
  const resolved = path.resolve(trashDir, safeId);
  if (!resolved.startsWith(trashDir + path.sep)) {
    throw new Error("Path traversal blocked");
  }
  return resolved;
}

export function getProjectAssetsDir(id: string): string {
  return path.join(getProjectDir(id), "assets");
}

export function getProjectExportsDir(id: string): string {
  return path.join(getProjectDir(id), "exports");
}

export function getGlobalBrand(): BrandKit {
  try {
    const brandPath = getGlobalBrandPath();
    if (!fs.existsSync(brandPath)) return DEFAULT_BRAND_KIT;
    const raw = JSON.parse(fs.readFileSync(brandPath, "utf8"));
    const parsed = BrandKitSchema.safeParse(raw);
    return parsed.success ? parsed.data : DEFAULT_BRAND_KIT;
  } catch {
    return DEFAULT_BRAND_KIT;
  }
}

export function saveGlobalBrand(brand: BrandKit): BrandKit {
  const parsed = BrandKitSchema.parse(brand);
  writeJsonAtomic(getGlobalBrandPath(), parsed);
  return parsed;
}

export function createProjectId(): string {
  const stamp = new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14);
  const rand = crypto.randomBytes(3).toString("hex");
  return `proj-${stamp}-${rand}`;
}

function syncProjectIndexRow(
  project: Project,
  trashedMeta?: { deletedAtIso: string; expiresAtIso: string; bytes: number } | null,
): void {
  try {
    const db = getDb();
    let bytes = 0;
    try {
      const pDir = getProjectDir(project.id);
      if (fs.existsSync(pDir)) bytes = getDirSizeBytes(pDir);
    } catch {
      bytes = 0;
    }
    db.prepare(
      `INSERT INTO projects (
        id, owner_id, title, format, status, source_duration_ms,
        media_purged_at_iso, trashed_at_iso, trash_expires_at_iso, trash_bytes,
        bytes, created_at_iso, updated_at_iso
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        owner_id = excluded.owner_id,
        title = excluded.title,
        format = excluded.format,
        status = excluded.status,
        source_duration_ms = excluded.source_duration_ms,
        media_purged_at_iso = excluded.media_purged_at_iso,
        trashed_at_iso = excluded.trashed_at_iso,
        trash_expires_at_iso = excluded.trash_expires_at_iso,
        trash_bytes = excluded.trash_bytes,
        bytes = excluded.bytes,
        updated_at_iso = excluded.updated_at_iso`,
    ).run(
      project.id,
      project.ownerId ?? null,
      project.title,
      project.format,
      project.status,
      project.sourceMedia?.durationMs ?? 0,
      project.mediaPurgedAtIso ?? null,
      trashedMeta?.deletedAtIso ?? null,
      trashedMeta?.expiresAtIso ?? null,
      trashedMeta?.bytes ?? 0,
      trashedMeta ? trashedMeta.bytes : bytes,
      project.createdAtIso,
      project.updatedAtIso,
    );
  } catch {
    // Non-fatal index sync warning; project.json remains authoritative on disk.
  }
}

export function createProject(input: {
  title?: string;
  format: ProjectFormat;
  aspectRatio?: AspectRatio;
  ownerId?: string;
  brand?: BrandKit;
  allowGlobalAssets?: boolean;
}): Project {
  ensureDir(getProjectsDir());
  const id = createProjectId();
  const now = new Date().toISOString();
  const ratio: AspectRatio =
    input.aspectRatio ?? (input.format === "reel" ? "9:16" : "16:9");
  const defaultTitle =
    input.format === "reel"
      ? `Reel ${new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`
      : `YouTube ${new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`;

  const canUseGlobal = input.allowGlobalAssets ?? !input.ownerId;
  const project: Project = ProjectSchema.parse({
    version: 1,
    id,
    ...(input.ownerId ? { ownerId: input.ownerId } : {}),
    title: input.title?.trim() || defaultTitle,
    format: input.format,
    status: "draft",
    framing: {
      aspectRatio: ratio,
      cropOffsetX: 0.5,
      cropOffsetY: 0.5,
      rotationDeg: 0,
    },
    brand: input.brand ?? (canUseGlobal ? getGlobalBrand() : DEFAULT_BRAND_KIT),
    createdAtIso: now,
    updatedAtIso: now,
  });

  const dir = getProjectDir(id);
  ensureDir(dir);
  ensureDir(getProjectAssetsDir(id));
  ensureDir(getProjectExportsDir(id));

  // Only copy global brand assets for owner/single-user creation (never leak owner assets to members).
  const syncedBrand = { ...project.brand };
  const slots = ["logo", "channelImage", "musicTrack", "sfxTrack"] as const;
  for (const slot of slots) {
    const asset = syncedBrand[slot];
    if (!asset) continue;
    const globalFile = path.join(getGlobalBrandAssetsDir(), sanitizeFilename(asset.filename));
    const localFile = path.join(getProjectAssetsDir(id), sanitizeFilename(asset.filename));
    if (canUseGlobal && fs.existsSync(globalFile)) {
      fs.copyFileSync(globalFile, localFile);
    } else if (!fs.existsSync(localFile)) {
      syncedBrand[slot] = null;
    }
  }
  const finalProject = ProjectSchema.parse({ ...project, brand: syncedBrand });
  writeJsonAtomic(path.join(dir, "project.json"), finalProject);
  syncProjectIndexRow(finalProject, null);
  return finalProject;
}

export function listProjects(): Project[] {
  const projectsDir = getProjectsDir();
  if (!fs.existsSync(projectsDir)) return [];
  const entries = fs.readdirSync(projectsDir, { withFileTypes: true });
  const projects: Project[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const p = readProject(entry.name);
    if (p) projects.push(p);
  }
  projects.sort((a, b) => b.updatedAtIso.localeCompare(a.updatedAtIso));
  return projects;
}

export function readProject(id: string): Project | null {
  try {
    const filePath = path.join(getProjectDir(id), "project.json");
    if (!fs.existsSync(filePath)) return null;
    const raw = JSON.parse(fs.readFileSync(filePath, "utf8"));
    const parsed = ProjectSchema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function saveProject(project: Project): Project {
  const updated: Project = ProjectSchema.parse({
    ...project,
    updatedAtIso: new Date().toISOString(),
  });
  writeJsonAtomic(path.join(getProjectDir(updated.id), "project.json"), updated);
  syncProjectIndexRow(updated, null);
  return updated;
}

function moveDirSafe(src: string, dest: string): void {
  ensureDir(path.dirname(dest));
  try {
    fs.renameSync(src, dest);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "EXDEV") {
      fs.cpSync(src, dest, { recursive: true });
      fs.rmSync(src, { recursive: true, force: true });
    } else {
      throw err;
    }
  }
}

/**
 * Moves a project into the 7-day trash so accidental deletes can be restored.
 * Source recordings, edits, and exports are preserved intact until expiration.
 */
export function moveProjectToTrash(id: string, ownerId?: string): TrashMeta | null {
  const src = getProjectDir(id);
  if (!fs.existsSync(src)) return null;
  const project = readProject(id);
  const nowMs = Date.now();
  const meta: TrashMeta = TrashMetaSchema.parse({
    id: assertValidProjectId(id),
    title: project?.title || id,
    deletedAtIso: new Date(nowMs).toISOString(),
    expiresAtIso: new Date(nowMs + TRASH_RETENTION_MS).toISOString(),
    bytes: getDirSizeBytes(src),
    ...(ownerId ? { ownerId } : {}),
  });

  const dest = getTrashProjectDir(id);
  // Handle rare ID collision inside trash by clearing only the exact same ID if already expired/present.
  if (fs.existsSync(dest)) {
    fs.rmSync(dest, { recursive: true, force: true });
  }
  moveDirSafe(src, dest);
  writeJsonAtomic(path.join(dest, ".trash-meta.json"), meta);
  fsyncDirBestEffort(getProjectsDir());
  if (project) {
    syncProjectIndexRow(project, meta);
  }
  return meta;
}

/** Soft-delete alias: always routes through the 7-day trash. */
export function deleteProject(id: string): boolean {
  return moveProjectToTrash(id) !== null;
}

/**
 * Removes an incomplete project stub created during a rejected upload/import.
 * Never call this on established user projects — use moveProjectToTrash instead.
 */
export function discardIncompleteProject(id: string): boolean {
  const dir = getProjectDir(id);
  if (!fs.existsSync(dir)) return false;
  fs.rmSync(dir, { recursive: true, force: true });
  try {
    getDb().prepare("DELETE FROM projects WHERE id = ?").run(id);
  } catch {
    // Ignore index cleanup error.
  }
  return true;
}

export function purgeExpiredTrash(nowMs = Date.now()): number {
  const trashDir = getTrashDir();
  if (!fs.existsSync(trashDir)) return 0;
  let purged = 0;
  for (const entry of fs.readdirSync(trashDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (!ProjectIdSchema.safeParse(entry.name).success) continue;
    const itemDir = path.join(trashDir, entry.name);
    const metaPath = path.join(itemDir, ".trash-meta.json");
    if (!fs.existsSync(metaPath)) continue;
    try {
      const meta = TrashMetaSchema.safeParse(JSON.parse(fs.readFileSync(metaPath, "utf8")));
      if (!meta.success) continue;
      const expMs = Date.parse(meta.data.expiresAtIso);
      if (Number.isFinite(expMs) && nowMs >= expMs) {
        fs.rmSync(itemDir, { recursive: true, force: true });
        purged += 1;
      }
    } catch {
      // Never delete entries whose metadata cannot be safely parsed.
    }
  }
  return purged;
}

export function listTrashProjects(nowMs = Date.now()): TrashMeta[] {
  purgeExpiredTrash(nowMs);
  const trashDir = getTrashDir();
  if (!fs.existsSync(trashDir)) return [];
  const items: TrashMeta[] = [];
  for (const entry of fs.readdirSync(trashDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    if (!ProjectIdSchema.safeParse(entry.name).success) continue;
    const itemDir = path.join(trashDir, entry.name);
    const metaPath = path.join(itemDir, ".trash-meta.json");
    try {
      if (fs.existsSync(metaPath)) {
        const parsed = TrashMetaSchema.safeParse(JSON.parse(fs.readFileSync(metaPath, "utf8")));
        if (parsed.success) {
          items.push(parsed.data);
          continue;
        }
      }
      // Fallback if metadata was missing: never hide recoverable projects.
      const projPath = path.join(itemDir, "project.json");
      const rawTitle = fs.existsSync(projPath)
        ? String((JSON.parse(fs.readFileSync(projPath, "utf8")) as { title?: string }).title || entry.name)
        : entry.name;
      const stat = fs.statSync(itemDir);
      items.push({
        id: entry.name,
        title: rawTitle,
        deletedAtIso: stat.mtime.toISOString(),
        expiresAtIso: new Date(stat.mtimeMs + TRASH_RETENTION_MS).toISOString(),
        bytes: getDirSizeBytes(itemDir),
      });
    } catch {
      // Skip unreadable entry without deleting it.
    }
  }
  items.sort((a, b) => b.deletedAtIso.localeCompare(a.deletedAtIso));
  return items;
}

export function readTrashMeta(id: string): TrashMeta | null {
  try {
    const metaPath = path.join(getTrashProjectDir(id), ".trash-meta.json");
    if (!fs.existsSync(metaPath)) return null;
    const parsed = TrashMetaSchema.safeParse(JSON.parse(fs.readFileSync(metaPath, "utf8")));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function restoreProjectFromTrash(id: string): Project | null {
  const src = getTrashProjectDir(id);
  if (!fs.existsSync(src)) return null;
  const dest = getProjectDir(id);
  if (fs.existsSync(dest)) {
    throw new Error("A project with this ID already exists.");
  }
  moveDirSafe(src, dest);
  fs.rmSync(path.join(dest, ".trash-meta.json"), { force: true });
  fsyncDirBestEffort(getProjectsDir());
  const restored = readProject(id);
  if (restored) syncProjectIndexRow(restored, null);
  return restored;
}

export function permanentlyDeleteFromTrash(id: string): boolean {
  const dir = getTrashProjectDir(id);
  if (!fs.existsSync(dir)) return false;
  fs.rmSync(dir, { recursive: true, force: true });
  try {
    getDb().prepare("DELETE FROM projects WHERE id = ?").run(id);
  } catch {
    // Ignore index cleanup error.
  }
  return true;
}

function assertNoSymlinkInside(baseDir: string, fullPath: string): string {
  const resolvedBase = path.resolve(baseDir);
  const resolvedFull = path.resolve(fullPath);
  if (!resolvedFull.startsWith(resolvedBase + path.sep)) {
    throw new Error("Path traversal blocked");
  }
  if (fs.existsSync(resolvedFull)) {
    const st = fs.lstatSync(resolvedFull);
    if (st.isSymbolicLink()) {
      throw new Error("Path traversal blocked");
    }
    const realBase = fs.realpathSync(resolvedBase);
    const realFull = fs.realpathSync(resolvedFull);
    if (!realFull.startsWith(realBase + path.sep)) {
      throw new Error("Path traversal blocked");
    }
  }
  return resolvedFull;
}

export function getProjectSourcePath(id: string, filename = "source.mp4"): string {
  const dir = getProjectDir(id);
  const safeName = sanitizeFilename(filename);
  return assertNoSymlinkInside(dir, path.join(dir, safeName));
}

export function readTranscript(id: string): Transcript | null {
  try {
    const filePath = path.join(getProjectDir(id), "transcript.json");
    if (!fs.existsSync(filePath)) return null;
    const parsed = TranscriptSchema.safeParse(JSON.parse(fs.readFileSync(filePath, "utf8")));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function saveTranscript(id: string, transcript: Transcript): Transcript {
  const parsed = TranscriptSchema.parse(transcript);
  writeJsonAtomic(path.join(getProjectDir(id), "transcript.json"), parsed);
  const project = readProject(id);
  if (project) {
    saveProject({
      ...project,
      hasTranscript: true,
      status: project.status === "exported" ? "exported" : "captioned",
    });
  }
  return parsed;
}

export function readEdl(id: string): Edl | null {
  try {
    const filePath = path.join(getProjectDir(id), "edl.json");
    if (!fs.existsSync(filePath)) return null;
    const parsed = EdlSchema.safeParse(JSON.parse(fs.readFileSync(filePath, "utf8")));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function saveEdl(id: string, edl: Edl): Edl {
  const parsed = EdlSchema.parse({
    ...edl,
    updatedAtIso: new Date().toISOString(),
  });
  writeJsonAtomic(path.join(getProjectDir(id), "edl.json"), parsed);
  const project = readProject(id);
  if (project) {
    saveProject({
      ...project,
      hasEdl: true,
      status:
        project.status === "exported"
          ? "exported"
          : parsed.events.length > 0 || parsed.segments.some((s) => !s.enabled)
            ? "edited"
            : project.status,
    });
  }
  return parsed;
}

export function appendExportRecord(id: string, record: ExportRecord): Project | null {
  const project = readProject(id);
  if (!project) return null;
  return saveProject({
    ...project,
    status: "exported",
    exports: [record, ...project.exports],
  });
}

export async function probeMediaFile(filePath: string): Promise<Partial<SourceMedia>> {
  try {
    const { stdout } = await execFileAsync(
      "ffprobe",
      [
        "-v",
        "error",
        "-protocol_whitelist",
        "file",
        "-show_format",
        "-show_streams",
        "-of",
        "json",
        filePath,
      ],
      { env: minimalChildEnv() },
    );
    const data = JSON.parse(stdout) as {
      format?: { duration?: string; size?: string };
      streams?: Array<{
        codec_type?: string;
        codec_name?: string;
        width?: number;
        height?: number;
        avg_frame_rate?: string;
        r_frame_rate?: string;
        sample_rate?: string;
        channels?: number;
        duration?: string;
      }>;
    };
    const v = data.streams?.find((s) => s.codec_type === "video");
    const a = data.streams?.find((s) => s.codec_type === "audio");
    const parseRate = (rate?: string): number => {
      if (!rate) return 30;
      const parts = rate.split("/").map(Number);
      if (parts.length === 2 && parts[0]! > 0 && parts[1]! > 0) {
        return Number((parts[0]! / parts[1]!).toFixed(2));
      }
      return Number(rate) || 30;
    };
    const durSec = Number(data.format?.duration || v?.duration || a?.duration || 0);
    return {
      durationMs: Math.round(durSec * 1000),
      width: v?.width && v.width > 0 ? v.width : 1280,
      height: v?.height && v.height > 0 ? v.height : 720,
      frameRate: parseRate(v?.avg_frame_rate || v?.r_frame_rate),
      videoCodec: v?.codec_name || "h264",
      audioCodec: a?.codec_name || null,
      sampleRate: a?.sample_rate ? Number(a.sample_rate) : null,
      channels: a?.channels ?? null,
    };
  } catch {
    return {};
  }
}

export function resolveSafeAssetPath(id: string, filename: string): string {
  const dir = getProjectAssetsDir(id);
  return assertNoSymlinkInside(dir, path.join(dir, sanitizeFilename(filename)));
}

export function resolveSafeExportPath(id: string, filename: string): string {
  const dir = getProjectExportsDir(id);
  return assertNoSymlinkInside(dir, path.join(dir, sanitizeFilename(filename)));
}
