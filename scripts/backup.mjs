import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

function parseArgs(argv) {
  const out = { dataDir: process.env.FIRSTTAKE_DATA_DIR || ".firsttake-data", outDir: "backups", keep: 14 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--data-dir" && argv[i + 1]) out.dataDir = argv[++i];
    else if (a === "--out" && argv[i + 1]) out.outDir = argv[++i];
    else if (a === "--keep" && argv[i + 1]) out.keep = Math.max(1, Number(argv[++i]) || 14);
  }
  return out;
}

function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  const fd = fs.openSync(filePath, "r");
  const buf = Buffer.allocUnsafe(1024 * 1024);
  try {
    let bytesRead = 0;
    while ((bytesRead = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(buf.subarray(0, bytesRead));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest("hex");
}

function countFiles(dir) {
  let n = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.endsWith(".tmp")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) n += countFiles(full);
    else if (entry.isFile()) n += 1;
  }
  return n;
}

export function runBackup({ dataDir, outDir, keep = 14 }) {
  const resolvedData = path.resolve(dataDir);
  const resolvedOut = path.resolve(outDir);
  if (!fs.existsSync(resolvedData)) {
    throw new Error(`Data directory does not exist: ${resolvedData}`);
  }
  fs.mkdirSync(resolvedOut, { recursive: true });

  const stamp = new Date().toISOString().replace(/[-:.]/g, "").slice(0, 15) + "Z";
  const baseName = `firsttake-backup-${stamp}`;
  const archivePath = path.join(resolvedOut, `${baseName}.tar.gz`);
  const tmpArchivePath = `${archivePath}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  const checksumPath = `${archivePath}.sha256`;

  // Flush WAL into the main SQLite file before archiving so backups stay consistent.
  const sqlitePath = path.join(resolvedData, "firsttake.sqlite");
  if (fs.existsSync(sqlitePath)) {
    try {
      const db = new DatabaseSync(sqlitePath, { timeout: 5000 });
      db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
      db.close();
    } catch {
      // Best-effort checkpoint; WAL files are still included inside the tar archive.
    }
  }

  try {
    execFileSync(
      "tar",
      ["--exclude=*.tmp", "--exclude=*.sqlite-shm", "-czf", tmpArchivePath, "-C", resolvedData, "."],
      { stdio: "pipe" },
    );
    fs.renameSync(tmpArchivePath, archivePath);
  } catch (err) {
    fs.rmSync(tmpArchivePath, { force: true });
    throw err;
  }

  const digest = sha256File(archivePath);
  const sizeBytes = fs.statSync(archivePath).size;
  const fileCount = countFiles(resolvedData);
  fs.writeFileSync(checksumPath, `${digest}  ${path.basename(archivePath)}\n`, "utf8");

  // Prune only old backups created by this script inside resolvedOut.
  const backups = fs
    .readdirSync(resolvedOut)
    .filter((n) => /^firsttake-backup-\d{8}T\d{6}Z\.tar\.gz$/.test(n))
    .sort()
    .reverse();
  for (const old of backups.slice(keep)) {
    fs.rmSync(path.join(resolvedOut, old), { force: true });
    fs.rmSync(path.join(resolvedOut, `${old}.sha256`), { force: true });
  }

  return { archivePath, checksumPath, sha256: digest, sizeBytes, fileCount };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const opts = parseArgs(process.argv.slice(2));
  const res = runBackup(opts);
  console.log(
    JSON.stringify(
      {
        ok: true,
        archive: res.archivePath,
        checksum: res.checksumPath,
        sha256: res.sha256,
        bytes: res.sizeBytes,
        files: res.fileCount,
      },
      null,
      2,
    ),
  );
}
