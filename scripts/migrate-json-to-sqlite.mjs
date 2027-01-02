import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { runBackup } from "./backup.mjs";

function parseArgs(argv) {
  const opts = {
    dataDir: process.env.FIRSTTAKE_DATA_DIR || ".firsttake-data",
    skipBackup: false,
    rollback: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--data-dir" && argv[i + 1]) opts.dataDir = argv[++i];
    else if (a === "--skip-backup") opts.skipBackup = true;
    else if (a === "--rollback") opts.rollback = true;
  }
  return opts;
}

function readJsonSafe(p) {
  try {
    if (!fs.existsSync(p)) return null;
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return null;
  }
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const dataRoot = path.resolve(opts.dataDir);
  const dbPath = path.join(dataRoot, "firsttake.sqlite");

  if (opts.rollback) {
    if (!fs.existsSync(dbPath)) {
      console.log(JSON.stringify({ ok: true, rollback: "nothing-to-rollback" }));
      return;
    }
    const stamp = new Date().toISOString().replace(/[-:.]/g, "").slice(0, 15) + "Z";
    const dest = `${dbPath}.rollback-${stamp}`;
    fs.renameSync(dbPath, dest);
    for (const suf of ["-wal", "-shm"]) {
      if (fs.existsSync(dbPath + suf)) fs.rmSync(dbPath + suf, { force: true });
    }
    console.log(JSON.stringify({ ok: true, rolledBackTo: dest }));
    return;
  }

  let backup = null;
  if (!opts.skipBackup && fs.existsSync(dataRoot)) {
    backup = runBackup({ dataDir: dataRoot, outDir: path.join(path.dirname(dataRoot), "backups"), keep: 14 });
  }

  fs.mkdirSync(dataRoot, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(dbPath, { enableForeignKeyConstraints: true, timeout: 5000, defensive: true });
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");

  // Verify/create v1 schema.
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at_iso TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('owner','member')), status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','pending','disabled')), password_hash TEXT NOT NULL, monthly_caption_minutes_limit INTEGER NOT NULL, monthly_ai_requests_limit INTEGER NOT NULL DEFAULT 150, storage_limit_bytes INTEGER NOT NULL, max_video_seconds INTEGER NOT NULL DEFAULT 180, onboarding_done INTEGER NOT NULL DEFAULT 0, preferred_format TEXT, preferred_language TEXT, is_demo INTEGER NOT NULL DEFAULT 0, created_at_iso TEXT NOT NULL, last_login_at_iso TEXT);
    CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at_iso TEXT NOT NULL, expires_at_iso TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS invites (code TEXT PRIMARY KEY, created_by TEXT NOT NULL, email_hint TEXT, monthly_caption_minutes_limit INTEGER NOT NULL DEFAULT 15, monthly_ai_requests_limit INTEGER NOT NULL DEFAULT 40, storage_limit_bytes INTEGER NOT NULL, created_at_iso TEXT NOT NULL, expires_at_iso TEXT NOT NULL, used_by TEXT, used_at_iso TEXT);
    CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, owner_id TEXT, title TEXT NOT NULL, format TEXT NOT NULL, status TEXT NOT NULL, source_duration_ms INTEGER NOT NULL DEFAULT 0, media_purged_at_iso TEXT, trashed_at_iso TEXT, trash_expires_at_iso TEXT, trash_bytes INTEGER NOT NULL DEFAULT 0, bytes INTEGER NOT NULL DEFAULT 0, created_at_iso TEXT NOT NULL, updated_at_iso TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, project_id TEXT NOT NULL, owner_id TEXT, kind TEXT NOT NULL CHECK(kind IN ('transcribe','export')), status TEXT NOT NULL CHECK(status IN ('queued','running','done','error','cancelled')), percent INTEGER NOT NULL DEFAULT 0, stage TEXT NOT NULL DEFAULT '', error TEXT, started_at_ms INTEGER NOT NULL, finished_at_ms INTEGER, result_json TEXT, retry_count INTEGER NOT NULL DEFAULT 0, retry_spec_json TEXT);
    CREATE TABLE IF NOT EXISTS usage_monthly (user_id TEXT NOT NULL, month TEXT NOT NULL, caption_seconds_used REAL NOT NULL DEFAULT 0, ai_requests_used INTEGER NOT NULL DEFAULT 0, exports_count INTEGER NOT NULL DEFAULT 0, updated_at_iso TEXT NOT NULL, PRIMARY KEY (user_id, month));
    CREATE TABLE IF NOT EXISTS usage_daily_global (day TEXT PRIMARY KEY, caption_seconds_used REAL NOT NULL DEFAULT 0, ai_requests_used INTEGER NOT NULL DEFAULT 0, updated_at_iso TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL, updated_at_iso TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS rate_limits (rate_key TEXT NOT NULL, ts_ms INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS error_logs (id TEXT PRIMARY KEY, scope TEXT NOT NULL, message TEXT NOT NULL, user_id TEXT, created_at_iso TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS user_kv (user_id TEXT NOT NULL, namespace TEXT NOT NULL, value_json TEXT NOT NULL, updated_at_iso TEXT NOT NULL, PRIMARY KEY (user_id, namespace));
  `);

  const now = new Date().toISOString();
  db.prepare("INSERT OR IGNORE INTO schema_migrations (version, name, applied_at_iso) VALUES (1, 'v1_initial_schema', ?)").run(now);

  const expected = { users: 0, sessions: 0, invites: 0, usageMonthly: 0, projects: 0, jobs: 0 };
  db.exec("BEGIN IMMEDIATE");
  try {
    const users = readJsonSafe(path.join(dataRoot, "auth", "users.json"));
    if (Array.isArray(users)) {
      const stmt = db.prepare(`INSERT OR IGNORE INTO users (id, email, name, role, status, password_hash, monthly_caption_minutes_limit, monthly_ai_requests_limit, storage_limit_bytes, max_video_seconds, onboarding_done, created_at_iso) VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, 1, ?)`);
      for (const u of users) {
        if (!u?.id || !u?.email || !u?.passwordHash) continue;
        expected.users += 1;
        const role = u.role === "owner" ? "owner" : "member";
        stmt.run(u.id, u.email.toLowerCase(), u.name || "User", role, u.passwordHash, Number(u.monthlyCaptionMinutesLimit) || (role === "owner" ? 600 : 15), Number(u.monthlyAiRequestsLimit) || (role === "owner" ? 1000 : 40), Number(u.storageLimitBytes) || 1024 * 1024 * 1024, role === "owner" ? 600 : 180, u.createdAtIso || now);
      }
    }
    const sessions = readJsonSafe(path.join(dataRoot, "auth", "sessions.json"));
    if (Array.isArray(sessions)) {
      const stmt = db.prepare(`INSERT OR IGNORE INTO sessions (token_hash, user_id, created_at_iso, expires_at_iso) VALUES (?, ?, ?, ?)`);
      for (const s of sessions) {
        if (!s?.tokenHash || !s?.userId || !s?.expiresAtIso || Date.parse(s.expiresAtIso) <= Date.now()) continue;
        if (!db.prepare("SELECT 1 FROM users WHERE id = ?").get(s.userId)) continue;
        expected.sessions += 1;
        stmt.run(s.tokenHash, s.userId, s.createdAtIso || now, s.expiresAtIso);
      }
    }
    const invites = readJsonSafe(path.join(dataRoot, "auth", "invites.json"));
    if (Array.isArray(invites)) {
      const stmt = db.prepare(`INSERT OR IGNORE INTO invites (code, created_by, email_hint, monthly_caption_minutes_limit, monthly_ai_requests_limit, storage_limit_bytes, created_at_iso, expires_at_iso, used_by, used_at_iso) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      for (const inv of invites) {
        if (!inv?.code || !inv?.createdBy) continue;
        expected.invites += 1;
        stmt.run(inv.code, inv.createdBy, inv.emailHint || null, Number(inv.monthlyCaptionMinutesLimit) || 15, Number(inv.monthlyAiRequestsLimit) || 40, Number(inv.storageLimitBytes) || 1024 * 1024 * 1024, inv.createdAtIso || now, inv.expiresAtIso || now, inv.usedBy || null, inv.usedAtIso || null);
      }
    }
    const usage = readJsonSafe(path.join(dataRoot, "auth", "usage.json"));
    if (usage && typeof usage === "object" && !Array.isArray(usage)) {
      const stmt = db.prepare(`INSERT OR IGNORE INTO usage_monthly (user_id, month, caption_seconds_used, ai_requests_used, exports_count, updated_at_iso) VALUES (?, ?, ?, ?, ?, ?)`);
      for (const [k, v] of Object.entries(usage)) {
        const sep = k.lastIndexOf(":");
        if (sep <= 0 || !v) continue;
        expected.usageMonthly += 1;
        stmt.run(k.slice(0, sep), k.slice(sep + 1), Number(v.captionSecondsUsed) || 0, Math.round(Number(v.aiRequestsUsed) || 0), Math.round(Number(v.exportsCount) || 0), v.updatedAtIso || now);
      }
    }
    const pDir = path.join(dataRoot, "projects");
    if (fs.existsSync(pDir)) {
      const stmt = db.prepare(`INSERT OR IGNORE INTO projects (id, owner_id, title, format, status, source_duration_ms, bytes, created_at_iso, updated_at_iso) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`);
      for (const e of fs.readdirSync(pDir, { withFileTypes: true })) {
        if (!e.isDirectory()) continue;
        const p = readJsonSafe(path.join(pDir, e.name, "project.json"));
        if (!p?.id) continue;
        expected.projects += 1;
        stmt.run(p.id, p.ownerId || null, p.title || p.id, p.format === "reel" ? "reel" : "youtube", p.status || "draft", Number(p.sourceMedia?.durationMs) || 0, p.createdAtIso || now, p.updatedAtIso || now);
      }
    }
    const jobs = readJsonSafe(path.join(dataRoot, "jobs.json"));
    if (Array.isArray(jobs)) {
      const stmt = db.prepare(`INSERT OR IGNORE INTO jobs (id, project_id, owner_id, kind, status, percent, stage, error, started_at_ms, finished_at_ms, result_json, retry_count, retry_spec_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      for (const j of jobs) {
        if (!j?.id || !j?.projectId) continue;
        expected.jobs += 1;
        stmt.run(j.id, j.projectId, j.ownerId || null, j.kind === "transcribe" ? "transcribe" : "export", j.status || "error", Number(j.percent) || 0, j.stage || "", j.error || null, Number(j.startedAtMs) || Date.now(), typeof j.finishedAtMs === "number" ? j.finishedAtMs : null, j.result != null ? JSON.stringify(j.result) : null, Number(j.retryCount) || 0, j.retrySpec != null ? JSON.stringify(j.retrySpec) : null);
      }
    }
    db.exec("COMMIT");
  } catch (err) {
    db.exec("ROLLBACK");
    db.close();
    throw err;
  }

  const actual = {
    users: Number(db.prepare("SELECT COUNT(*) AS n FROM users").get().n),
    sessions: Number(db.prepare("SELECT COUNT(*) AS n FROM sessions").get().n),
    invites: Number(db.prepare("SELECT COUNT(*) AS n FROM invites").get().n),
    usageMonthly: Number(db.prepare("SELECT COUNT(*) AS n FROM usage_monthly").get().n),
    projects: Number(db.prepare("SELECT COUNT(*) AS n FROM projects").get().n),
    jobs: Number(db.prepare("SELECT COUNT(*) AS n FROM jobs").get().n),
  };
  db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
  db.close();
  try {
    fs.chmodSync(dbPath, 0o600);
  } catch {
    // Non-fatal.
  }

  const verified = Object.keys(expected).every((k) => actual[k] >= expected[k]);
  console.log(
    JSON.stringify(
      {
        ok: verified,
        dbPath,
        backupArchive: backup?.archivePath ?? null,
        expected,
        actual,
        legacyJsonKept: true,
      },
      null,
      2,
    ),
  );
  if (!verified) process.exit(1);
}

main();
