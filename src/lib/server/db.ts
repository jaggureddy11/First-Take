import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { getDataRoot } from "@/lib/server/project-store";

export const SCHEMA_VERSION = 1;

const dbGlobal = globalThis as typeof globalThis & {
  __firsttakeSqlite?: DatabaseSync;
  __firsttakeSqlitePath?: string;
};

export function getDbPath(): string {
  return path.join(getDataRoot(), "firsttake.sqlite");
}

function runMigrations(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at_iso TEXT NOT NULL
    );
  `);

  const applied = new Set<number>(
    (db.prepare("SELECT version FROM schema_migrations").all() as Array<{ version: number }>).map(
      (r) => Number(r.version),
    ),
  );

  if (!applied.has(1)) {
    db.exec("BEGIN IMMEDIATE");
    try {
      db.exec(`
        CREATE TABLE IF NOT EXISTS users (
          id TEXT PRIMARY KEY,
          email TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          role TEXT NOT NULL CHECK(role IN ('owner', 'member')),
          status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'pending', 'disabled')),
          password_hash TEXT NOT NULL,
          monthly_caption_minutes_limit INTEGER NOT NULL,
          monthly_ai_requests_limit INTEGER NOT NULL DEFAULT 150,
          storage_limit_bytes INTEGER NOT NULL,
          max_video_seconds INTEGER NOT NULL DEFAULT 180,
          onboarding_done INTEGER NOT NULL DEFAULT 0,
          preferred_format TEXT,
          preferred_language TEXT,
          is_demo INTEGER NOT NULL DEFAULT 0,
          created_at_iso TEXT NOT NULL,
          last_login_at_iso TEXT
        );

        CREATE TABLE IF NOT EXISTS sessions (
          token_hash TEXT PRIMARY KEY,
          user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          created_at_iso TEXT NOT NULL,
          expires_at_iso TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
        CREATE INDEX IF NOT EXISTS idx_sessions_exp ON sessions(expires_at_iso);

        CREATE TABLE IF NOT EXISTS invites (
          code TEXT PRIMARY KEY,
          created_by TEXT NOT NULL,
          email_hint TEXT,
          monthly_caption_minutes_limit INTEGER NOT NULL DEFAULT 15,
          monthly_ai_requests_limit INTEGER NOT NULL DEFAULT 40,
          storage_limit_bytes INTEGER NOT NULL,
          created_at_iso TEXT NOT NULL,
          expires_at_iso TEXT NOT NULL,
          used_by TEXT,
          used_at_iso TEXT
        );

        CREATE TABLE IF NOT EXISTS projects (
          id TEXT PRIMARY KEY,
          owner_id TEXT,
          title TEXT NOT NULL,
          format TEXT NOT NULL,
          status TEXT NOT NULL,
          source_duration_ms INTEGER NOT NULL DEFAULT 0,
          media_purged_at_iso TEXT,
          trashed_at_iso TEXT,
          trash_expires_at_iso TEXT,
          trash_bytes INTEGER NOT NULL DEFAULT 0,
          bytes INTEGER NOT NULL DEFAULT 0,
          created_at_iso TEXT NOT NULL,
          updated_at_iso TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_projects_owner ON projects(owner_id);
        CREATE INDEX IF NOT EXISTS idx_projects_updated ON projects(updated_at_iso DESC);

        CREATE TABLE IF NOT EXISTS jobs (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          owner_id TEXT,
          kind TEXT NOT NULL CHECK(kind IN ('transcribe', 'export')),
          status TEXT NOT NULL CHECK(status IN ('queued', 'running', 'done', 'error', 'cancelled')),
          percent INTEGER NOT NULL DEFAULT 0,
          stage TEXT NOT NULL DEFAULT '',
          error TEXT,
          started_at_ms INTEGER NOT NULL,
          finished_at_ms INTEGER,
          result_json TEXT,
          retry_count INTEGER NOT NULL DEFAULT 0,
          retry_spec_json TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_jobs_kind_status ON jobs(kind, status, started_at_ms);
        CREATE INDEX IF NOT EXISTS idx_jobs_owner ON jobs(owner_id);

        CREATE TABLE IF NOT EXISTS usage_monthly (
          user_id TEXT NOT NULL,
          month TEXT NOT NULL,
          caption_seconds_used REAL NOT NULL DEFAULT 0,
          ai_requests_used INTEGER NOT NULL DEFAULT 0,
          exports_count INTEGER NOT NULL DEFAULT 0,
          updated_at_iso TEXT NOT NULL,
          PRIMARY KEY (user_id, month)
        );

        CREATE TABLE IF NOT EXISTS usage_daily_global (
          day TEXT PRIMARY KEY,
          caption_seconds_used REAL NOT NULL DEFAULT 0,
          ai_requests_used INTEGER NOT NULL DEFAULT 0,
          updated_at_iso TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS settings (
          key TEXT PRIMARY KEY,
          value_json TEXT NOT NULL,
          updated_at_iso TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS rate_limits (
          rate_key TEXT NOT NULL,
          ts_ms INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_rate_limits_key_ts ON rate_limits(rate_key, ts_ms);

        CREATE TABLE IF NOT EXISTS error_logs (
          id TEXT PRIMARY KEY,
          scope TEXT NOT NULL,
          message TEXT NOT NULL,
          user_id TEXT,
          created_at_iso TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_error_logs_created ON error_logs(created_at_iso DESC);

        CREATE TABLE IF NOT EXISTS user_kv (
          user_id TEXT NOT NULL,
          namespace TEXT NOT NULL,
          value_json TEXT NOT NULL,
          updated_at_iso TEXT NOT NULL,
          PRIMARY KEY (user_id, namespace)
        );
      `);
      db.prepare(
        "INSERT INTO schema_migrations (version, name, applied_at_iso) VALUES (?, ?, ?)",
      ).run(1, "v1_initial_schema", new Date().toISOString());
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }
  }
}

function safeReadJson(filePath: string): unknown | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown;
  } catch {
    return null;
  }
}

function calcDirBytes(dir: string): number {
  let total = 0;
  try {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isSymbolicLink()) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) total += calcDirBytes(full);
      else if (e.isFile()) total += fs.statSync(full).size;
    }
  } catch {
    return total;
  }
  return total;
}

/**
 * Non-destructive one-time import from legacy JSON files into SQLite.
 * Original JSON files remain untouched on disk as a rollback safety net.
 */
export function importLegacyJsonIfNeeded(db: DatabaseSync, dataRoot: string): {
  imported: boolean;
  counts: Record<string, number>;
} {
  const userCountRow = db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number };
  const projCountRow = db.prepare("SELECT COUNT(*) AS n FROM projects").get() as { n: number };
  const jobsCountRow = db.prepare("SELECT COUNT(*) AS n FROM jobs").get() as { n: number };
  const counts = {
    users: 0,
    sessions: 0,
    invites: 0,
    usageMonthly: 0,
    projects: 0,
    jobs: 0,
    userKv: 0,
  };

  const legacyUsersPath = path.join(dataRoot, "auth", "users.json");
  const legacyProjectsDir = path.join(dataRoot, "projects");
  const legacyJobsPath = path.join(dataRoot, "jobs.json");
  const hasLegacyUsers = fs.existsSync(legacyUsersPath);
  const hasLegacyProjects =
    fs.existsSync(legacyProjectsDir) &&
    fs.readdirSync(legacyProjectsDir).some((n) => n.startsWith("proj-"));
  const hasLegacyJobs = fs.existsSync(legacyJobsPath);

  if (
    (userCountRow.n > 0 || !hasLegacyUsers) &&
    (projCountRow.n > 0 || !hasLegacyProjects) &&
    (jobsCountRow.n > 0 || !hasLegacyJobs)
  ) {
    return { imported: false, counts };
  }

  db.exec("BEGIN IMMEDIATE");
  try {
    const now = new Date().toISOString();

    if (userCountRow.n === 0 && hasLegacyUsers) {
      const users = safeReadJson(legacyUsersPath);
      if (Array.isArray(users)) {
        const stmt = db.prepare(`
          INSERT OR IGNORE INTO users (
            id, email, name, role, status, password_hash,
            monthly_caption_minutes_limit, monthly_ai_requests_limit,
            storage_limit_bytes, max_video_seconds, onboarding_done,
            created_at_iso
          ) VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, 1, ?)
        `);
        for (const u of users as Array<Record<string, unknown>>) {
          if (!u || typeof u.id !== "string" || typeof u.email !== "string" || typeof u.passwordHash !== "string") {
            continue;
          }
          const role = u.role === "owner" ? "owner" : "member";
          const res = stmt.run(
            u.id,
            u.email.toLowerCase(),
            typeof u.name === "string" ? u.name : "User",
            role,
            u.passwordHash,
            Number(u.monthlyCaptionMinutesLimit) || (role === "owner" ? 600 : 15),
            Number(u.monthlyAiRequestsLimit) || (role === "owner" ? 1000 : 40),
            Number(u.storageLimitBytes) || (role === "owner" ? 50 : 1) * 1024 * 1024 * 1024,
            role === "owner" ? 600 : 180,
            typeof u.createdAtIso === "string" ? u.createdAtIso : now,
          );
          if (res.changes > 0) counts.users += 1;
        }
      }

      const sessions = safeReadJson(path.join(dataRoot, "auth", "sessions.json"));
      if (Array.isArray(sessions)) {
        const stmt = db.prepare(`
          INSERT OR IGNORE INTO sessions (token_hash, user_id, created_at_iso, expires_at_iso)
          VALUES (?, ?, ?, ?)
        `);
        for (const s of sessions as Array<Record<string, unknown>>) {
          if (!s || typeof s.tokenHash !== "string" || typeof s.userId !== "string" || typeof s.expiresAtIso !== "string") {
            continue;
          }
          if (Date.parse(s.expiresAtIso) <= Date.now()) continue;
          const userExists = db.prepare("SELECT 1 FROM users WHERE id = ?").get(s.userId);
          if (!userExists) continue;
          const res = stmt.run(
            s.tokenHash,
            s.userId,
            typeof s.createdAtIso === "string" ? s.createdAtIso : now,
            s.expiresAtIso,
          );
          if (res.changes > 0) counts.sessions += 1;
        }
      }

      const invites = safeReadJson(path.join(dataRoot, "auth", "invites.json"));
      if (Array.isArray(invites)) {
        const stmt = db.prepare(`
          INSERT OR IGNORE INTO invites (
            code, created_by, email_hint, monthly_caption_minutes_limit,
            monthly_ai_requests_limit, storage_limit_bytes,
            created_at_iso, expires_at_iso, used_by, used_at_iso
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const inv of invites as Array<Record<string, unknown>>) {
          if (!inv || typeof inv.code !== "string" || typeof inv.createdBy !== "string") continue;
          const res = stmt.run(
            inv.code,
            inv.createdBy,
            typeof inv.emailHint === "string" ? inv.emailHint : null,
            Number(inv.monthlyCaptionMinutesLimit) || 15,
            Number(inv.monthlyAiRequestsLimit) || 40,
            Number(inv.storageLimitBytes) || 1024 * 1024 * 1024,
            typeof inv.createdAtIso === "string" ? inv.createdAtIso : now,
            typeof inv.expiresAtIso === "string" ? inv.expiresAtIso : now,
            typeof inv.usedBy === "string" ? inv.usedBy : null,
            typeof inv.usedAtIso === "string" ? inv.usedAtIso : null,
          );
          if (res.changes > 0) counts.invites += 1;
        }
      }

      const usage = safeReadJson(path.join(dataRoot, "auth", "usage.json"));
      if (usage && typeof usage === "object" && !Array.isArray(usage)) {
        const stmt = db.prepare(`
          INSERT OR IGNORE INTO usage_monthly (
            user_id, month, caption_seconds_used, ai_requests_used, exports_count, updated_at_iso
          ) VALUES (?, ?, ?, ?, ?, ?)
        `);
        for (const [k, v] of Object.entries(usage as Record<string, Record<string, unknown>>)) {
          const sep = k.lastIndexOf(":");
          if (sep <= 0 || !v || typeof v !== "object") continue;
          const userId = k.slice(0, sep);
          const month = k.slice(sep + 1);
          const res = stmt.run(
            userId,
            month,
            Number(v.captionSecondsUsed) || 0,
            Math.max(0, Math.round(Number(v.aiRequestsUsed) || 0)),
            Math.max(0, Math.round(Number(v.exportsCount) || 0)),
            typeof v.updatedAtIso === "string" ? v.updatedAtIso : now,
          );
          if (res.changes > 0) counts.usageMonthly += 1;
        }
      }
    }

    if (projCountRow.n === 0 && hasLegacyProjects) {
      const stmt = db.prepare(`
        INSERT OR IGNORE INTO projects (
          id, owner_id, title, format, status, source_duration_ms,
          bytes, created_at_iso, updated_at_iso
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const entry of fs.readdirSync(legacyProjectsDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const projDir = path.join(legacyProjectsDir, entry.name);
        const raw = safeReadJson(path.join(projDir, "project.json")) as Record<string, unknown> | null;
        if (!raw || typeof raw.id !== "string") continue;
        const src = (raw.sourceMedia && typeof raw.sourceMedia === "object"
          ? raw.sourceMedia
          : null) as Record<string, unknown> | null;
        const res = stmt.run(
          raw.id,
          typeof raw.ownerId === "string" ? raw.ownerId : null,
          typeof raw.title === "string" ? raw.title : raw.id,
          raw.format === "reel" ? "reel" : "youtube",
          typeof raw.status === "string" ? raw.status : "draft",
          Number(src?.durationMs) || 0,
          calcDirBytes(projDir),
          typeof raw.createdAtIso === "string" ? raw.createdAtIso : now,
          typeof raw.updatedAtIso === "string" ? raw.updatedAtIso : now,
        );
        if (res.changes > 0) counts.projects += 1;
      }

      const trashDir = path.join(dataRoot, "trash");
      if (fs.existsSync(trashDir)) {
        const tStmt = db.prepare(`
          INSERT OR IGNORE INTO projects (
            id, owner_id, title, format, status, source_duration_ms,
            trashed_at_iso, trash_expires_at_iso, trash_bytes, bytes,
            created_at_iso, updated_at_iso
          ) VALUES (?, ?, ?, 'reel', 'draft', 0, ?, ?, ?, ?, ?, ?)
        `);
        for (const entry of fs.readdirSync(trashDir, { withFileTypes: true })) {
          if (!entry.isDirectory()) continue;
          const tDir = path.join(trashDir, entry.name);
          const meta = safeReadJson(path.join(tDir, ".trash-meta.json")) as Record<string, unknown> | null;
          if (!meta || typeof meta.id !== "string") continue;
          const bytes = Number(meta.bytes) || calcDirBytes(tDir);
          const deleted = typeof meta.deletedAtIso === "string" ? meta.deletedAtIso : now;
          const expires = typeof meta.expiresAtIso === "string" ? meta.expiresAtIso : now;
          const res = tStmt.run(
            meta.id,
            typeof meta.ownerId === "string" ? meta.ownerId : null,
            typeof meta.title === "string" ? meta.title : meta.id,
            deleted,
            expires,
            bytes,
            bytes,
            deleted,
            deleted,
          );
          if (res.changes > 0) counts.projects += 1;
        }
      }
    }

    const jobsCount = (db.prepare("SELECT COUNT(*) AS n FROM jobs").get() as { n: number }).n;
    const legacyJobs = safeReadJson(path.join(dataRoot, "jobs.json"));
    if (jobsCount === 0 && Array.isArray(legacyJobs)) {
      const stmt = db.prepare(`
        INSERT OR IGNORE INTO jobs (
          id, project_id, owner_id, kind, status, percent, stage, error,
          started_at_ms, finished_at_ms, result_json, retry_count, retry_spec_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const j of legacyJobs as Array<Record<string, unknown>>) {
        if (!j || typeof j.id !== "string" || typeof j.projectId !== "string") continue;
        const kind = j.kind === "transcribe" ? "transcribe" : "export";
        const status =
          j.status === "queued" ||
          j.status === "running" ||
          j.status === "done" ||
          j.status === "error" ||
          j.status === "cancelled"
            ? j.status
            : "error";
        const res = stmt.run(
          j.id,
          j.projectId,
          typeof j.ownerId === "string" ? j.ownerId : null,
          kind,
          status,
          Math.max(0, Math.min(100, Math.round(Number(j.percent) || 0))),
          typeof j.stage === "string" ? j.stage : "",
          typeof j.error === "string" ? j.error : null,
          Number(j.startedAtMs) || Date.now(),
          typeof j.finishedAtMs === "number" ? j.finishedAtMs : null,
          j.result !== undefined && j.result !== null ? JSON.stringify(j.result) : null,
          Math.max(0, Math.round(Number(j.retryCount) || 0)),
          j.retrySpec !== undefined && j.retrySpec !== null ? JSON.stringify(j.retrySpec) : null,
        );
        if (res.changes > 0) counts.jobs += 1;
      }
    }

    // Import per-user kv files (dictionaries, brands, accuracy).
    const kvStmt = db.prepare(`
      INSERT OR IGNORE INTO user_kv (user_id, namespace, value_json, updated_at_iso)
      VALUES (?, ?, ?, ?)
    `);
    const kvDirs: Array<{ dir: string; ns: string }> = [
      { dir: path.join(dataRoot, "dictionaries"), ns: "dictionary" },
      { dir: path.join(dataRoot, "brands"), ns: "brand" },
      { dir: path.join(dataRoot, "accuracy"), ns: "accuracy" },
    ];
    for (const { dir, ns } of kvDirs) {
      if (!fs.existsSync(dir)) continue;
      for (const f of fs.readdirSync(dir)) {
        if (!f.endsWith(".json")) continue;
        const userId = f.slice(0, -5);
        const content = safeReadJson(path.join(dir, f));
        if (!content || typeof content !== "object") continue;
        const res = kvStmt.run(userId, ns, JSON.stringify(content), now);
        if (res.changes > 0) counts.userKv += 1;
      }
    }

    db.exec("COMMIT");
    return {
      imported: Object.values(counts).some((v) => v > 0),
      counts,
    };
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

export function getDb(): DatabaseSync {
  const dbPath = getDbPath();
  if (dbGlobal.__firsttakeSqlite && dbGlobal.__firsttakeSqlitePath === dbPath) {
    return dbGlobal.__firsttakeSqlite;
  }
  if (dbGlobal.__firsttakeSqlite) {
    try {
      dbGlobal.__firsttakeSqlite.close();
    } catch {
      // Ignore close error on data-dir swap in tests.
    }
    dbGlobal.__firsttakeSqlite = undefined;
    dbGlobal.__firsttakeSqlitePath = undefined;
  }

  const dataRoot = getDataRoot();
  fs.mkdirSync(dataRoot, { recursive: true, mode: 0o700 });

  const db = new DatabaseSync(dbPath, {
    enableForeignKeyConstraints: true,
    timeout: 5000,
    defensive: true,
  });
  db.exec("PRAGMA journal_mode = WAL;");
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec("PRAGMA synchronous = NORMAL;");

  try {
    fs.chmodSync(dbPath, 0o600);
  } catch {
    // Non-fatal on filesystems without POSIX chmod.
  }

  runMigrations(db);
  importLegacyJsonIfNeeded(db, dataRoot);

  dbGlobal.__firsttakeSqlite = db;
  dbGlobal.__firsttakeSqlitePath = dbPath;
  return db;
}

export function closeDb(): void {
  if (dbGlobal.__firsttakeSqlite) {
    try {
      dbGlobal.__firsttakeSqlite.close();
    } catch {
      // Ignore close errors.
    }
    dbGlobal.__firsttakeSqlite = undefined;
    dbGlobal.__firsttakeSqlitePath = undefined;
  }
}

export function getUserKv<T>(userId: string, namespace: string): T | null {
  const row = getDb()
    .prepare("SELECT value_json FROM user_kv WHERE user_id = ? AND namespace = ?")
    .get(userId, namespace) as { value_json: string } | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.value_json) as T;
  } catch {
    return null;
  }
}

export function setUserKv(userId: string, namespace: string, value: unknown): void {
  getDb()
    .prepare(
      `INSERT INTO user_kv (user_id, namespace, value_json, updated_at_iso)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id, namespace) DO UPDATE SET
         value_json = excluded.value_json,
         updated_at_iso = excluded.updated_at_iso`,
    )
    .run(userId, namespace, JSON.stringify(value), new Date().toISOString());
}

export function deleteUserKv(userId: string, namespace?: string): void {
  if (namespace) {
    getDb()
      .prepare("DELETE FROM user_kv WHERE user_id = ? AND namespace = ?")
      .run(userId, namespace);
  } else {
    getDb().prepare("DELETE FROM user_kv WHERE user_id = ?").run(userId);
  }
}
