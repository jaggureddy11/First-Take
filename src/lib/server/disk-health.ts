import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { getDataRoot, getProjectsDir } from "@/lib/server/project-store";

export interface DiskHealth {
  freeBytes: number;
  totalBytes: number;
  freePct: number;
  lowDisk: boolean;
}

const LOW_DISK_FREE_BYTES = 2 * 1024 * 1024 * 1024; // 2 GiB
const LOW_DISK_FREE_PCT = 10;
const STALE_TEMP_MS = 24 * 60 * 60 * 1000; // 24 hours

export function getDiskHealth(): DiskHealth {
  const root = getDataRoot();
  if (!fs.existsSync(root)) {
    fs.mkdirSync(root, { recursive: true });
  }
  const st = fs.statfsSync(root);
  const blockSize = Number(st.bsize);
  const totalBytes = Math.max(1, Number(st.blocks) * blockSize);
  const freeBytes = Math.max(0, Number(st.bavail) * blockSize);
  const freePct = Number(((freeBytes / totalBytes) * 100).toFixed(1));
  return {
    freeBytes,
    totalBytes,
    freePct,
    lowDisk: freeBytes < LOW_DISK_FREE_BYTES || freePct < LOW_DISK_FREE_PCT,
  };
}

function dirBytes(target: string): number {
  let sum = 0;
  try {
    const st = fs.lstatSync(target);
    if (st.isSymbolicLink()) return 0;
    if (st.isFile()) return st.size;
    if (st.isDirectory()) {
      for (const e of fs.readdirSync(target, { withFileTypes: true })) {
        sum += dirBytes(path.join(target, e.name));
      }
    }
  } catch {
    return sum;
  }
  return sum;
}

/**
 * Deletes ONLY stale temporary files (os.tmpdir()/firsttake-*, <data>/tmp-imports/*,
 * abandoned project/uploads/*, and *.upload-*.tmp older than maxAgeMs).
 * NEVER deletes project folders, source media, exports, transcripts, trash, or auth files.
 */
export function cleanStaleTempFiles(maxAgeMs = STALE_TEMP_MS): {
  removedCount: number;
  freedBytes: number;
} {
  const now = Date.now();
  let removedCount = 0;
  let freedBytes = 0;

  const tryRemove = (full: string) => {
    try {
      const st = fs.lstatSync(full);
      if (st.isSymbolicLink()) return;
      if (now - st.mtimeMs < maxAgeMs) return;
      const bytes = dirBytes(full);
      fs.rmSync(full, { recursive: true, force: true });
      removedCount += 1;
      freedBytes += bytes;
    } catch {
      // Ignore racing removal.
    }
  };

  // 1. OS temp dirs created by ffmpeg / whisper / sarvam workers.
  try {
    const tmpRoot = os.tmpdir();
    for (const entry of fs.readdirSync(tmpRoot, { withFileTypes: true })) {
      if (
        entry.name.startsWith("firsttake-sarvam-") ||
        entry.name.startsWith("firsttake-whisper-") ||
        entry.name.startsWith("firsttake-export-")
      ) {
        tryRemove(path.join(tmpRoot, entry.name));
      }
    }
  } catch {
    // Non-fatal.
  }

  // 2. Stale chunked import uploads under <data>/tmp-imports/
  const tmpImportsDir = path.join(getDataRoot(), "tmp-imports");
  if (fs.existsSync(tmpImportsDir)) {
    try {
      for (const entry of fs.readdirSync(tmpImportsDir, { withFileTypes: true })) {
        tryRemove(path.join(tmpImportsDir, entry.name));
      }
    } catch {
      // Non-fatal.
    }
  }

  // 3. Stale abandoned recording upload chunks & *.upload-*.tmp ONLY (never project data!).
  const projectsDir = getProjectsDir();
  if (fs.existsSync(projectsDir)) {
    try {
      for (const proj of fs.readdirSync(projectsDir, { withFileTypes: true })) {
        if (!proj.isDirectory()) continue;
        const projPath = path.join(projectsDir, proj.name);
        const uploadsDir = path.join(projPath, "uploads");
        if (fs.existsSync(uploadsDir)) {
          for (const up of fs.readdirSync(uploadsDir, { withFileTypes: true })) {
            tryRemove(path.join(uploadsDir, up.name));
          }
        }
        for (const f of fs.readdirSync(projPath, { withFileTypes: true })) {
          if (f.isFile() && /\.upload.*\.tmp$/.test(f.name)) {
            tryRemove(path.join(projPath, f.name));
          }
        }
      }
    } catch {
      // Non-fatal.
    }
  }

  return { removedCount, freedBytes };
}
