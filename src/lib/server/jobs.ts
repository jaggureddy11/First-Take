import crypto from "node:crypto";
import { getDb, getDbPath } from "@/lib/server/db";
import { logServerError } from "@/lib/server/security";

export type JobKind = "transcribe" | "export";
export type JobStatus = "queued" | "running" | "done" | "error" | "cancelled";

export interface JobState {
  id: string;
  projectId: string;
  ownerId: string | null;
  kind: JobKind;
  status: JobStatus;
  percent: number;
  stage: string;
  error: string | null;
  startedAtMs: number;
  finishedAtMs: number | null;
  result: unknown;
  retryCount?: number;
  retrySpec?: unknown;
  queuePosition?: number;
}

interface InternalJob {
  state: JobState;
  controller: AbortController;
  runner?: (handle: JobHandle) => Promise<void>;
}

export interface JobHandle {
  id: string;
  signal: AbortSignal;
  update: (percent: number, stage: string) => void;
  complete: (result: unknown) => void;
  fail: (err: unknown) => void;
}

type RecoveryFactory = (state: JobState) => ((handle: JobHandle) => Promise<void>) | null;

const MAX_CONCURRENCY: Record<JobKind, number> = {
  export: Math.max(1, Number(process.env.FIRSTTAKE_MAX_EXPORTS || 1)),
  transcribe: Math.max(1, Number(process.env.FIRSTTAKE_MAX_TRANSCRIBES || 2)),
};

export const MAX_ACTIVE_JOBS_PER_USER: Record<JobKind, number> = {
  export: Math.max(1, Number(process.env.FIRSTTAKE_MAX_EXPORTS_PER_USER || 2)),
  transcribe: Math.max(1, Number(process.env.FIRSTTAKE_MAX_TRANSCRIBES_PER_USER || 2)),
};

const globalStore = globalThis as typeof globalThis & {
  __firsttakeJobs?: Map<string, InternalJob>;
  __firsttakeJobsDbPath?: string;
  __firsttakeRecoveryFactories?: Partial<Record<JobKind, RecoveryFactory>>;
};

export function registerJobRecoveryHandler(kind: JobKind, factory: RecoveryFactory): void {
  if (!globalStore.__firsttakeRecoveryFactories) {
    globalStore.__firsttakeRecoveryFactories = {};
  }
  globalStore.__firsttakeRecoveryFactories[kind] = factory;
  if (globalStore.__firsttakeJobs && globalStore.__firsttakeJobsDbPath === getDbPath()) {
    let changed = false;
    for (const job of globalStore.__firsttakeJobs.values()) {
      if (
        job.state.kind === kind &&
        job.state.status === "queued" &&
        !job.runner &&
        job.state.retrySpec
      ) {
        const runner = factory(job.state);
        if (runner) {
          job.runner = runner;
          changed = true;
        }
      }
    }
    if (changed) {
      persistJobsToDb(globalStore.__firsttakeJobs);
      drainQueue(kind);
    }
  }
}

function saveJobRow(state: JobState): void {
  try {
    getDb()
      .prepare(
        `INSERT INTO jobs (
          id, project_id, owner_id, kind, status, percent, stage, error,
          started_at_ms, finished_at_ms, result_json, retry_count, retry_spec_json
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          status = excluded.status,
          percent = excluded.percent,
          stage = excluded.stage,
          error = excluded.error,
          finished_at_ms = excluded.finished_at_ms,
          result_json = excluded.result_json,
          retry_count = excluded.retry_count,
          retry_spec_json = excluded.retry_spec_json`,
      )
      .run(
        state.id,
        state.projectId,
        state.ownerId,
        state.kind,
        state.status,
        state.percent,
        state.stage,
        state.error,
        state.startedAtMs,
        state.finishedAtMs,
        state.result !== undefined && state.result !== null ? JSON.stringify(state.result) : null,
        state.retryCount ?? 0,
        state.retrySpec !== undefined && state.retrySpec !== null
          ? JSON.stringify(state.retrySpec)
          : null,
      );
  } catch {
    // Never crash active worker on persistence glitch.
  }
}

function persistJobsToDb(map: Map<string, InternalJob>): void {
  for (const job of map.values()) {
    saveJobRow(job.state);
  }
  try {
    getDb().exec(`
      DELETE FROM jobs WHERE id NOT IN (
        SELECT id FROM jobs ORDER BY started_at_ms DESC LIMIT 250
      )
    `);
  } catch {
    // Ignore cleanup error.
  }
}

function rowToJobState(row: Record<string, unknown>): JobState {
  let result: unknown = null;
  let retrySpec: unknown = undefined;
  try {
    if (typeof row.result_json === "string") result = JSON.parse(row.result_json);
  } catch {
    result = null;
  }
  try {
    if (typeof row.retry_spec_json === "string") retrySpec = JSON.parse(row.retry_spec_json);
  } catch {
    retrySpec = undefined;
  }
  return {
    id: String(row.id),
    projectId: String(row.project_id),
    ownerId: typeof row.owner_id === "string" ? row.owner_id : null,
    kind: row.kind === "transcribe" ? "transcribe" : "export",
    status: row.status as JobStatus,
    percent: Number(row.percent) || 0,
    stage: String(row.stage || ""),
    error: typeof row.error === "string" ? row.error : null,
    startedAtMs: Number(row.started_at_ms) || Date.now(),
    finishedAtMs: typeof row.finished_at_ms === "number" ? row.finished_at_ms : null,
    result,
    retryCount: Number(row.retry_count) || 0,
    ...(retrySpec !== undefined ? { retrySpec } : {}),
  };
}

function getJobsMap(): Map<string, InternalJob> {
  const dbPath = getDbPath();
  if (!globalStore.__firsttakeJobs || globalStore.__firsttakeJobsDbPath !== dbPath) {
    const map = new Map<string, InternalJob>();
    const db = getDb();
    const rows = db
      .prepare("SELECT * FROM jobs ORDER BY started_at_ms DESC LIMIT 250")
      .all() as Array<Record<string, unknown>>;

    let recovered = false;
    const kindsToDrain = new Set<JobKind>();
    for (const row of rows) {
      const item = rowToJobState(row);
      let runner: ((handle: JobHandle) => Promise<void>) | undefined;
      if (item.status === "queued" || item.status === "running") {
        const retries = item.retryCount ?? 0;
        const factory = globalStore.__firsttakeRecoveryFactories?.[item.kind];
        if (retries < 1 && item.retrySpec) {
          const maybeRunner = factory ? factory(item) : null;
          item.retryCount = retries + 1;
          item.status = "queued";
          item.stage = "Retrying after restart (1/1)…";
          item.error = null;
          runner = maybeRunner ?? undefined;
          recovered = true;
          if (runner) kindsToDrain.add(item.kind);
        } else {
          item.status = "error";
          item.stage = "Interrupted by restart";
          item.error =
            retries >= 1
              ? "Server restarted again while retrying this task. Click Retry."
              : "Server restarted while this task was running. Click Retry.";
          item.finishedAtMs = Date.now();
          recovered = true;
        }
      }
      map.set(item.id, { state: item, controller: new AbortController(), runner });
    }
    globalStore.__firsttakeJobs = map;
    globalStore.__firsttakeJobsDbPath = dbPath;
    if (recovered) persistJobsToDb(map);
    for (const k of kindsToDrain) drainQueue(k);
  }
  return globalStore.__firsttakeJobs;
}

function makeHandle(job: InternalJob, map: Map<string, InternalJob>): JobHandle {
  let lastPersist = 0;
  return {
    id: job.state.id,
    signal: job.controller.signal,
    update: (percent, stage) => {
      if (job.state.status !== "running") return;
      job.state.percent = Math.max(0, Math.min(100, Math.round(percent)));
      job.state.stage = stage;
      const now = Date.now();
      if (now - lastPersist > 1000) {
        lastPersist = now;
        saveJobRow(job.state);
      }
    },
    complete: (result) => {
      if (job.state.status === "cancelled") return;
      job.state.status = "done";
      job.state.percent = 100;
      job.state.stage = "Done";
      job.state.finishedAtMs = Date.now();
      job.state.result = result;
      saveJobRow(job.state);
    },
    fail: (err) => {
      if (job.state.status === "cancelled" || job.controller.signal.aborted) {
        job.state.status = "cancelled";
        job.state.stage = "Cancelled";
      } else {
        job.state.status = "error";
        job.state.error = err instanceof Error ? err.message : String(err);
        job.state.stage = "Failed";
        logServerError(`job:${job.state.kind}`, job.state.error, job.state.ownerId);
      }
      job.state.finishedAtMs = Date.now();
      saveJobRow(job.state);
      void map;
    },
  };
}

function drainQueue(kind: JobKind): void {
  const map = getJobsMap();
  const limit = MAX_CONCURRENCY[kind];
  let runningCount = 0;
  for (const j of map.values()) {
    if (j.state.kind === kind && j.state.status === "running") runningCount += 1;
  }
  if (runningCount >= limit) return;

  const queued = Array.from(map.values())
    .filter((j) => j.state.kind === kind && j.state.status === "queued" && j.runner)
    .sort((a, b) => a.state.startedAtMs - b.state.startedAtMs);

  for (const next of queued) {
    if (runningCount >= limit) break;
    runningCount += 1;
    next.state.status = "running";
    next.state.stage = next.state.kind === "export" ? "Starting export…" : "Starting captions…";
    const run = next.runner!;
    next.runner = undefined;
    saveJobRow(next.state);

    const handle = makeHandle(next, map);
    void run(handle)
      .catch((err) => handle.fail(err))
      .finally(() => drainQueue(kind));
  }
}

export function countUserActiveJobs(ownerId: string, kind: JobKind): number {
  let count = 0;
  for (const j of getJobsMap().values()) {
    if (
      j.state.ownerId === ownerId &&
      j.state.kind === kind &&
      (j.state.status === "queued" || j.state.status === "running")
    ) {
      count += 1;
    }
  }
  return count;
}

export function computeQueuePosition(state: JobState): number {
  if (state.status !== "queued") return 0;
  const ahead = Array.from(getJobsMap().values()).filter(
    (j) =>
      j.state.kind === state.kind &&
      (j.state.status === "running" ||
        (j.state.status === "queued" && j.state.startedAtMs < state.startedAtMs)),
  );
  return ahead.length + 1;
}

export function enqueueJob(
  projectId: string,
  kind: JobKind,
  initialStage: string,
  runner: (handle: JobHandle) => Promise<void>,
  ownerId: string | null = null,
  retrySpec?: unknown,
): JobState {
  const map = getJobsMap();
  const id = `job-${crypto.randomBytes(5).toString("hex")}`;
  const job: InternalJob = {
    controller: new AbortController(),
    runner,
    state: {
      id,
      projectId,
      ownerId,
      kind,
      status: "queued",
      percent: 0,
      stage: initialStage,
      error: null,
      startedAtMs: Date.now(),
      finishedAtMs: null,
      result: null,
      retryCount: 0,
      ...(retrySpec !== undefined ? { retrySpec } : {}),
    },
  };
  map.set(id, job);
  saveJobRow(job.state);
  drainQueue(kind);
  return { ...job.state, queuePosition: computeQueuePosition(job.state) };
}

export function createJob(
  projectId: string,
  kind: JobKind,
  initialStage: string,
  ownerId: string | null = null,
): JobHandle {
  const map = getJobsMap();
  const id = `job-${crypto.randomBytes(5).toString("hex")}`;
  const job: InternalJob = {
    controller: new AbortController(),
    state: {
      id,
      projectId,
      ownerId,
      kind,
      status: "running",
      percent: 0,
      stage: initialStage,
      error: null,
      startedAtMs: Date.now(),
      finishedAtMs: null,
      result: null,
      retryCount: 0,
    },
  };
  map.set(id, job);
  saveJobRow(job.state);
  return makeHandle(job, map);
}

export function getJob(id: string): JobState | null {
  const entry = getJobsMap().get(id);
  if (!entry) return null;
  return { ...entry.state, queuePosition: computeQueuePosition(entry.state) };
}

export function listRecentJobs(limit = 50): JobState[] {
  return Array.from(getJobsMap().values())
    .map((j) => ({ ...j.state, queuePosition: computeQueuePosition(j.state) }))
    .sort((a, b) => b.startedAtMs - a.startedAtMs)
    .slice(0, Math.max(1, Math.min(200, limit)));
}

export function cancelJob(id: string): boolean {
  const map = getJobsMap();
  const job = map.get(id);
  if (!job || (job.state.status !== "running" && job.state.status !== "queued")) return false;
  const kind = job.state.kind;
  job.state.status = "cancelled";
  job.state.stage = "Cancelled";
  job.state.finishedAtMs = Date.now();
  job.runner = undefined;
  job.controller.abort();
  saveJobRow(job.state);
  drainQueue(kind);
  return true;
}

export function listQueueCounts(): {
  exportsRunning: number;
  exportsQueued: number;
  transcribesRunning: number;
  transcribesQueued: number;
} {
  const map = getJobsMap();
  let exportsRunning = 0;
  let exportsQueued = 0;
  let transcribesRunning = 0;
  let transcribesQueued = 0;
  for (const j of map.values()) {
    if (j.state.kind === "export" && j.state.status === "running") exportsRunning += 1;
    if (j.state.kind === "export" && j.state.status === "queued") exportsQueued += 1;
    if (j.state.kind === "transcribe" && j.state.status === "running") transcribesRunning += 1;
    if (j.state.kind === "transcribe" && j.state.status === "queued") transcribesQueued += 1;
  }
  return { exportsRunning, exportsQueued, transcribesRunning, transcribesQueued };
}
