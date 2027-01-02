import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { getDataRoot, writeJsonAtomic } from "@/lib/server/project-store";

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

const MAX_CONCURRENCY: Record<JobKind, number> = {
  export: Math.max(1, Number(process.env.FIRSTTAKE_MAX_EXPORTS || 1)),
  transcribe: Math.max(1, Number(process.env.FIRSTTAKE_MAX_TRANSCRIBES || 2)),
};

function getJobsFilePath(): string {
  return path.join(getDataRoot(), "jobs.json");
}

const globalStore = globalThis as typeof globalThis & {
  __firsttakeJobs?: Map<string, InternalJob>;
  __firsttakeJobsLoadedFrom?: string;
};

function persistJobs(map: Map<string, InternalJob>): void {
  try {
    const items = Array.from(map.values())
      .map((j) => j.state)
      .sort((a, b) => b.startedAtMs - a.startedAtMs)
      .slice(0, 200);
    writeJsonAtomic(getJobsFilePath(), items);
  } catch {
    // Non-fatal persistence warning; avoid crashing active worker.
  }
}

function getJobsMap(): Map<string, InternalJob> {
  const dataRoot = getDataRoot();
  if (!globalStore.__firsttakeJobs || globalStore.__firsttakeJobsLoadedFrom !== dataRoot) {
    const map = new Map<string, InternalJob>();
    const p = getJobsFilePath();
    if (fs.existsSync(p)) {
      try {
        const list = JSON.parse(fs.readFileSync(p, "utf8")) as JobState[];
        let recovered = false;
        for (const item of Array.isArray(list) ? list : []) {
          if (item.status === "queued" || item.status === "running") {
            // Honest restart recovery: never let crashed jobs hang forever in "running".
            item.status = "error";
            item.stage = "Interrupted by restart";
            item.error = "Server restarted while this task was running. Click Retry.";
            item.finishedAtMs = Date.now();
            recovered = true;
          }
          map.set(item.id, { state: item, controller: new AbortController() });
        }
        if (recovered) persistJobs(map);
      } catch {
        // Ignore corrupt jobs history file without blocking startup.
      }
    }
    globalStore.__firsttakeJobs = map;
    globalStore.__firsttakeJobsLoadedFrom = dataRoot;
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
      if (now - lastPersist > 1200) {
        lastPersist = now;
        persistJobs(map);
      }
    },
    complete: (result) => {
      if (job.state.status === "cancelled") return;
      job.state.status = "done";
      job.state.percent = 100;
      job.state.stage = "Done";
      job.state.finishedAtMs = Date.now();
      job.state.result = result;
      persistJobs(map);
    },
    fail: (err) => {
      if (job.state.status === "cancelled" || job.controller.signal.aborted) {
        job.state.status = "cancelled";
        job.state.stage = "Cancelled";
      } else {
        job.state.status = "error";
        job.state.error = err instanceof Error ? err.message : String(err);
        job.state.stage = "Failed";
      }
      job.state.finishedAtMs = Date.now();
      persistJobs(map);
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
    persistJobs(map);

    const handle = makeHandle(next, map);
    void run(handle)
      .catch((err) => handle.fail(err))
      .finally(() => drainQueue(kind));
  }
}

export function enqueueJob(
  projectId: string,
  kind: JobKind,
  initialStage: string,
  runner: (handle: JobHandle) => Promise<void>,
  ownerId: string | null = null,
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
    },
  };
  map.set(id, job);
  persistJobs(map);
  drainQueue(kind);
  return { ...job.state };
}

/** Back-compat helper used by older callers if any remain. */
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
    },
  };
  map.set(id, job);
  persistJobs(map);
  return makeHandle(job, map);
}

export function getJob(id: string): JobState | null {
  return getJobsMap().get(id)?.state ?? null;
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
  persistJobs(map);
  drainQueue(kind);
  return true;
}

export function listQueueCounts(): { exportsRunning: number; exportsQueued: number; transcribesRunning: number; transcribesQueued: number } {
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
