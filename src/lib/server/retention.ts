import fs from "node:fs";
import path from "node:path";
import type { Project } from "@/lib/schemas/project";
import { getDb } from "@/lib/server/db";
import { getAppSettings } from "@/lib/server/settings";
import { getProjectDir, getProjectExportsDir } from "@/lib/server/project-store";

const DAY_MS = 24 * 60 * 60 * 1000;
const PURGE_INTERVAL_MS = 10 * 60 * 1000;

const retGlobal = globalThis as typeof globalThis & {
  __firsttakeLastRetentionRunMs?: number;
};

export interface MediaRetentionInfo {
  retentionDays: number;
  expiresAtIso: string | null;
  daysRemaining: number | null;
  purged: boolean;
  exempt: boolean;
}

export function getMediaRetentionInfo(
  project: Pick<Project, "id" | "createdAtIso" | "mediaPurgedAtIso" | "sourceMedia">,
  role: "owner" | "member",
): MediaRetentionInfo {
  const settings = getAppSettings();
  const exempt = role === "owner" && !settings.applyRetentionToOwner;
  const purged = Boolean(project.mediaPurgedAtIso);
  if (exempt) {
    return {
      retentionDays: settings.mediaRetentionDays,
      expiresAtIso: null,
      daysRemaining: null,
      purged,
      exempt: true,
    };
  }
  const createdMs = Date.parse(project.createdAtIso);
  if (!Number.isFinite(createdMs)) {
    return {
      retentionDays: settings.mediaRetentionDays,
      expiresAtIso: null,
      daysRemaining: null,
      purged,
      exempt: false,
    };
  }
  const expMs = createdMs + settings.mediaRetentionDays * DAY_MS;
  const remaining = Math.max(0, Math.ceil((expMs - Date.now()) / DAY_MS));
  return {
    retentionDays: settings.mediaRetentionDays,
    expiresAtIso: new Date(expMs).toISOString(),
    daysRemaining: purged ? 0 : remaining,
    purged,
    exempt: false,
  };
}

function removeProjectMediaFiles(projectId: string): number {
  let freed = 0;
  try {
    const dir = getProjectDir(projectId);
    if (!fs.existsSync(dir)) return 0;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isFile() && /^source\.(mp4|webm|mov|mkv)$/i.test(entry.name)) {
        const p = path.join(dir, entry.name);
        try {
          freed += fs.statSync(p).size;
          fs.rmSync(p, { force: true });
        } catch {
          // Ignore racing delete.
        }
      }
      if (entry.isFile() && (entry.name.startsWith("waveform") || /\.upload.*\.tmp$/.test(entry.name))) {
        try {
          fs.rmSync(path.join(dir, entry.name), { force: true });
        } catch {
          // Ignore.
        }
      }
    }
    const exportsDir = getProjectExportsDir(projectId);
    if (fs.existsSync(exportsDir)) {
      for (const f of fs.readdirSync(exportsDir, { withFileTypes: true })) {
        if (!f.isFile()) continue;
        const p = path.join(exportsDir, f.name);
        try {
          freed += fs.statSync(p).size;
          fs.rmSync(p, { force: true });
        } catch {
          // Ignore.
        }
      }
    }
    // Also mark project.json so clients show a clear "Media expired after 7 days" state.
    const projJsonPath = path.join(dir, "project.json");
    if (fs.existsSync(projJsonPath)) {
      const raw = JSON.parse(fs.readFileSync(projJsonPath, "utf8")) as Record<string, unknown>;
      raw.mediaPurgedAtIso = new Date().toISOString();
      raw.updatedAtIso = raw.mediaPurgedAtIso;
      fs.writeFileSync(projJsonPath, JSON.stringify(raw, null, 2), "utf8");
    }
  } catch {
    // Non-fatal.
  }
  return freed;
}

/**
 * Deletes source/export media files older than settings.mediaRetentionDays for non-exempt users
 * while preserving metadata, transcript, and edit history. Never deletes the owner's local files
 * unless applyRetentionToOwner is explicitly enabled.
 */
export function purgeExpiredMedia(options?: { force?: boolean; nowMs?: number }): {
  purgedProjects: number;
  freedBytes: number;
} {
  const nowMs = options?.nowMs ?? Date.now();
  if (!options?.force && retGlobal.__firsttakeLastRetentionRunMs) {
    if (nowMs - retGlobal.__firsttakeLastRetentionRunMs < PURGE_INTERVAL_MS) {
      return { purgedProjects: 0, freedBytes: 0 };
    }
  }
  retGlobal.__firsttakeLastRetentionRunMs = nowMs;

  const settings = getAppSettings();
  const cutoffIso = new Date(nowMs - settings.mediaRetentionDays * DAY_MS).toISOString();
  const db = getDb();

  const rows = db
    .prepare(
      `SELECT p.id, p.owner_id, COALESCE(u.role, 'owner') AS owner_role
       FROM projects p
       LEFT JOIN users u ON u.id = p.owner_id
       WHERE p.media_purged_at_iso IS NULL
         AND p.trashed_at_iso IS NULL
         AND p.created_at_iso <= ?`,
    )
    .all(cutoffIso) as Array<{ id: string; owner_id: string | null; owner_role: string }>;

  let purgedProjects = 0;
  let freedBytes = 0;
  const nowIso = new Date(nowMs).toISOString();

  for (const row of rows) {
    if (row.owner_role === "owner" && !settings.applyRetentionToOwner) continue;
    freedBytes += removeProjectMediaFiles(row.id);
    db.prepare(
      "UPDATE projects SET media_purged_at_iso = ?, bytes = 0, updated_at_iso = ? WHERE id = ?",
    ).run(nowIso, nowIso, row.id);
    purgedProjects += 1;
  }

  return { purgedProjects, freedBytes };
}
