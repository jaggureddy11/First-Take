import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { NextResponse } from "next/server";
import {
  GLOBAL_BRAND_ASSETS_DIR,
  getProjectAssetsDir,
  readProject,
  sanitizeFilename,
  saveGlobalBrand,
  saveProject,
} from "@/lib/server/project-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const ALLOWED_SLOTS = new Set(["logo", "channelImage", "musicTrack", "sfxTrack"]);
const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif"]);
const AUDIO_EXTS = new Set([".mp3", ".wav", ".m4a", ".ogg"]);
const MAX_ASSET_BYTES = 50 * 1024 * 1024; // 50 MB

export async function POST(req: Request, ctx: Ctx) {
  try {
    const { id } = await ctx.params;
    const project = readProject(id);
    if (!project) {
      return NextResponse.json({ error: "Project not found" }, { status: 404 });
    }

    const form = await req.formData();
    const slot = String(form.get("slot") || "");
    const licenseNote = String(form.get("licenseNote") || "User upload").slice(0, 240);
    const file = form.get("file");

    if (!ALLOWED_SLOTS.has(slot)) {
      return NextResponse.json({ error: "Invalid asset slot" }, { status: 400 });
    }
    if (!(file instanceof File)) {
      return NextResponse.json({ error: "Missing file" }, { status: 400 });
    }
    if (file.size === 0 || file.size > MAX_ASSET_BYTES) {
      return NextResponse.json({ error: "File must be between 1 byte and 50 MB" }, { status: 400 });
    }

    const ext = path.extname(sanitizeFilename(file.name)).toLowerCase();
    const isImageSlot = slot === "logo" || slot === "channelImage";
    if (isImageSlot && !IMAGE_EXTS.has(ext)) {
      return NextResponse.json(
        { error: "Upload a PNG, JPG, WebP, or GIF image (SVG is blocked for security)." },
        { status: 400 },
      );
    }
    if (!isImageSlot && !AUDIO_EXTS.has(ext)) {
      return NextResponse.json(
        { error: "Upload an MP3, WAV, M4A, or OGG audio file." },
        { status: 400 },
      );
    }

    const filename = `${slot}-${crypto.randomBytes(4).toString("hex")}${ext}`;
    const dir = getProjectAssetsDir(id);
    fs.mkdirSync(dir, { recursive: true });
    fs.mkdirSync(GLOBAL_BRAND_ASSETS_DIR, { recursive: true });
    const buf = Buffer.from(await file.arrayBuffer());
    fs.writeFileSync(path.join(dir, filename), buf);
    fs.writeFileSync(path.join(GLOBAL_BRAND_ASSETS_DIR, filename), buf);

    const asset = {
      filename,
      originalName: file.name,
      mimeType: isImageSlot ? `image/${ext === ".jpg" ? "jpeg" : ext.slice(1)}` : `audio/${ext.slice(1)}`,
      bytes: buf.length,
      licenseNote,
    };

    const nextBrand = {
      ...project.brand,
      [slot]: asset,
    };
    const updated = saveProject({ ...project, brand: nextBrand });
    saveGlobalBrand(nextBrand);

    return NextResponse.json({ project: updated, asset }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Asset upload failed" },
      { status: 500 },
    );
  }
}
