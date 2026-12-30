import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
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

const execFileAsync = promisify(execFile);

export const DATA_ROOT = path.resolve(
  process.cwd(),
  process.env.FIRSTTAKE_DATA_DIR || ".firsttake-data",
);
export const PROJECTS_DIR = path.join(DATA_ROOT, "projects");
export const GLOBAL_BRAND_PATH = path.join(DATA_ROOT, "brand.json");
export const GLOBAL_BRAND_ASSETS_DIR = path.join(DATA_ROOT, "brand-assets");
export const MODELS_DIR = path.resolve(process.cwd(), process.env.FIRSTTAKE_MODELS_DIR || "models");

function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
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
  const resolved = path.resolve(PROJECTS_DIR, safeId);
  if (!resolved.startsWith(PROJECTS_DIR + path.sep)) {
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

function writeJsonAtomic(filePath: string, data: unknown): void {
  ensureDir(path.dirname(filePath));
  const tmp = `${filePath}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tmp, filePath);
}

export function getGlobalBrand(): BrandKit {
  try {
    if (!fs.existsSync(GLOBAL_BRAND_PATH)) return DEFAULT_BRAND_KIT;
    const raw = JSON.parse(fs.readFileSync(GLOBAL_BRAND_PATH, "utf8"));
    const parsed = BrandKitSchema.safeParse(raw);
    return parsed.success ? parsed.data : DEFAULT_BRAND_KIT;
  } catch {
    return DEFAULT_BRAND_KIT;
  }
}

export function saveGlobalBrand(brand: BrandKit): BrandKit {
  const parsed = BrandKitSchema.parse(brand);
  writeJsonAtomic(GLOBAL_BRAND_PATH, parsed);
  return parsed;
}

export function createProjectId(): string {
  const stamp = new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14);
  const rand = crypto.randomBytes(3).toString("hex");
  return `proj-${stamp}-${rand}`;
}

export function createProject(input: {
  title?: string;
  format: ProjectFormat;
  aspectRatio?: AspectRatio;
}): Project {
  ensureDir(PROJECTS_DIR);
  const id = createProjectId();
  const now = new Date().toISOString();
  const ratio: AspectRatio =
    input.aspectRatio ?? (input.format === "reel" ? "9:16" : "16:9");
  const defaultTitle =
    input.format === "reel"
      ? `Reel ${new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`
      : `YouTube ${new Date().toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`;

  const project: Project = ProjectSchema.parse({
    version: 1,
    id,
    title: input.title?.trim() || defaultTitle,
    format: input.format,
    status: "draft",
    framing: {
      aspectRatio: ratio,
      cropOffsetX: 0.5,
      cropOffsetY: 0.5,
      rotationDeg: 0,
    },
    brand: getGlobalBrand(),
    createdAtIso: now,
    updatedAtIso: now,
  });

  const dir = getProjectDir(id);
  ensureDir(dir);
  ensureDir(getProjectAssetsDir(id));
  ensureDir(getProjectExportsDir(id));

  // Copy any global brand assets into this project so new projects never 404 on inherited filenames.
  const syncedBrand = { ...project.brand };
  const slots = ["logo", "channelImage", "musicTrack", "sfxTrack"] as const;
  for (const slot of slots) {
    const asset = syncedBrand[slot];
    if (!asset) continue;
    const globalFile = path.join(GLOBAL_BRAND_ASSETS_DIR, sanitizeFilename(asset.filename));
    const localFile = path.join(getProjectAssetsDir(id), sanitizeFilename(asset.filename));
    if (fs.existsSync(globalFile)) {
      fs.copyFileSync(globalFile, localFile);
    } else if (!fs.existsSync(localFile)) {
      syncedBrand[slot] = null;
    }
  }
  const finalProject = ProjectSchema.parse({ ...project, brand: syncedBrand });
  writeJsonAtomic(path.join(dir, "project.json"), finalProject);
  return finalProject;
}

export function listProjects(): Project[] {
  if (!fs.existsSync(PROJECTS_DIR)) return [];
  const entries = fs.readdirSync(PROJECTS_DIR, { withFileTypes: true });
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
  return updated;
}

export function deleteProject(id: string): boolean {
  const dir = getProjectDir(id);
  if (!fs.existsSync(dir)) return false;
  fs.rmSync(dir, { recursive: true, force: true });
  return true;
}

export function getProjectSourcePath(id: string, filename = "source.mp4"): string {
  const safeName = sanitizeFilename(filename);
  const full = path.resolve(getProjectDir(id), safeName);
  if (!full.startsWith(getProjectDir(id) + path.sep)) {
    throw new Error("Path traversal blocked");
  }
  return full;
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
    const { stdout } = await execFileAsync("ffprobe", [
      "-v",
      "error",
      "-show_format",
      "-show_streams",
      "-of",
      "json",
      filePath,
    ]);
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
  const full = path.resolve(dir, sanitizeFilename(filename));
  if (!full.startsWith(dir + path.sep)) throw new Error("Path traversal blocked");
  return full;
}

export function resolveSafeExportPath(id: string, filename: string): string {
  const dir = getProjectExportsDir(id);
  const full = path.resolve(dir, sanitizeFilename(filename));
  if (!full.startsWith(dir + path.sep)) throw new Error("Path traversal blocked");
  return full;
}
