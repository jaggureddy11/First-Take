import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

function parseArgs(argv) {
  const out = {
    archive: "",
    dataDir: process.env.FIRSTTAKE_DATA_DIR || ".firsttake-data",
    force: false,
    allowUnsigned: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--archive" && argv[i + 1]) out.archive = argv[++i];
    else if (a === "--data-dir" && argv[i + 1]) out.dataDir = argv[++i];
    else if (a === "--force") out.force = true;
    else if (a === "--allow-unsigned") out.allowUnsigned = true;
    else if (!a.startsWith("--") && !out.archive) out.archive = a;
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

function assertNoSymlinksAndValidateJson(dir) {
  let count = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const st = fs.lstatSync(full);
    if (st.isSymbolicLink() || (!st.isDirectory() && !st.isFile())) {
      throw new Error(`Unsafe non-regular entry blocked in backup: ${entry.name}`);
    }
    if (st.isDirectory()) count += assertNoSymlinksAndValidateJson(full);
    else if (st.isFile() && entry.name.endsWith(".json")) {
      JSON.parse(fs.readFileSync(full, "utf8"));
      count += 1;
    }
  }
  return count;
}

export function runRestore({ archive, dataDir, force = false, allowUnsigned = false }) {
  if (!archive) {
    throw new Error(
      "Missing backup archive path. Usage: pnpm restore -- --archive <file.tar.gz> [--data-dir <dir>] [--force] [--allow-unsigned]",
    );
  }
  const resolvedArchive = path.resolve(archive);
  const resolvedData = path.resolve(dataDir);
  if (!fs.existsSync(resolvedArchive)) {
    throw new Error(`Archive not found: ${resolvedArchive}`);
  }

  // Require SHA-256 sidecar checksum unless --allow-unsigned is explicitly supplied.
  const checksumPath = `${resolvedArchive}.sha256`;
  if (fs.existsSync(checksumPath)) {
    const expected = fs.readFileSync(checksumPath, "utf8").trim().split(/\s+/)[0];
    const actual = sha256File(resolvedArchive);
    if (!expected || actual !== expected) {
      throw new Error(`Checksum mismatch! Expected ${expected}, got ${actual}. Refusing to restore.`);
    }
  } else if (!allowUnsigned) {
    throw new Error(
      `Missing checksum sidecar (${path.basename(checksumPath)}). Pass --allow-unsigned only if you trust this archive.`,
    );
  }

  // Inspect verbose tar listing to reject symlinks, hardlinks, device files, backslashes, and traversal.
  const verboseListing = execFileSync("tar", ["-tvzf", resolvedArchive], { encoding: "utf8" });
  const lines = verboseListing.split(/\r?\n/).filter(Boolean);
  for (const line of lines) {
    const typeChar = line[0];
    if (typeChar !== "-" && typeChar !== "d") {
      throw new Error(`Unsafe archive entry type blocked (${typeChar}): ${line}`);
    }
  }

  const listing = execFileSync("tar", ["-tzf", resolvedArchive], { encoding: "utf8" });
  const entries = listing.split(/\r?\n/).filter(Boolean);
  for (const entry of entries) {
    const normalized = path.posix.normalize(entry);
    if (
      entry.includes("\\") ||
      entry.startsWith("/") ||
      normalized.startsWith("../") ||
      normalized === ".." ||
      normalized.includes("/../")
    ) {
      throw new Error(`Unsafe archive entry blocked: ${entry}`);
    }
  }

  // Refuse to overwrite non-empty data dir unless --force is explicitly passed.
  const targetExistsAndNonEmpty =
    fs.existsSync(resolvedData) && fs.readdirSync(resolvedData).length > 0;
  if (targetExistsAndNonEmpty && !force) {
    throw new Error(
      `Target directory ${resolvedData} is not empty. Restore to a new --data-dir or pass --force (existing data will be moved aside safely).`,
    );
  }

  // Extract into a staging directory first, verify no symlinks, and validate every JSON file.
  const stagingDir = `${resolvedData}.restore-staging-${crypto.randomBytes(4).toString("hex")}`;
  let previousBackupDir = null;
  fs.mkdirSync(stagingDir, { recursive: true });
  try {
    execFileSync("tar", ["-xzf", resolvedArchive, "-C", stagingDir], { stdio: "pipe" });
    const jsonChecked = assertNoSymlinksAndValidateJson(stagingDir);

    if (targetExistsAndNonEmpty) {
      const stamp = new Date().toISOString().replace(/[-:.]/g, "").slice(0, 15) + "Z";
      previousBackupDir = `${resolvedData}.pre-restore-${stamp}`;
      fs.renameSync(resolvedData, previousBackupDir);
    } else if (fs.existsSync(resolvedData)) {
      fs.rmSync(resolvedData, { recursive: true, force: true });
    }
    fs.renameSync(stagingDir, resolvedData);
    return { restoredDir: resolvedData, previousBackupDir, jsonFilesVerified: jsonChecked };
  } catch (err) {
    fs.rmSync(stagingDir, { recursive: true, force: true });
    throw err;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const opts = parseArgs(process.argv.slice(2));
  const res = runRestore(opts);
  console.log(JSON.stringify({ ok: true, ...res }, null, 2));
}
