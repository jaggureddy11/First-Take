import crypto from "node:crypto";

export interface JobState {
  id: string;
  projectId: string;
  kind: "transcribe" | "export";
  status: "running" | "done" | "error" | "cancelled";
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
}

const globalStore = globalThis as typeof globalThis & {
  __firsttakeJobs?: Map<string, InternalJob>;
};

function getJobsMap(): Map<string, InternalJob> {
  if (!globalStore.__firsttakeJobs) {
    globalStore.__firsttakeJobs = new Map();
  }
  return globalStore.__firsttakeJobs;
}

export function createJob(
  projectId: string,
  kind: "transcribe" | "export",
  initialStage: string,
): { id: string; signal: AbortSignal; update: (percent: number, stage: string) => void; complete: (result: unknown) => void; fail: (err: unknown) => void } {
  const id = `job-${crypto.randomBytes(5).toString("hex")}`;
  const controller = new AbortController();
  const job: InternalJob = {
    controller,
    state: {
      id,
      projectId,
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
  getJobsMap().set(id, job);

  return {
    id,
    signal: controller.signal,
    update: (percent, stage) => {
      if (job.state.status !== "running") return;
      job.state.percent = Math.max(0, Math.min(100, Math.round(percent)));
      job.state.stage = stage;
    },
    complete: (result) => {
      if (job.state.status === "cancelled") return;
      job.state.status = "done";
      job.state.percent = 100;
      job.state.stage = "Done";
      job.state.finishedAtMs = Date.now();
      job.state.result = result;
    },
    fail: (err) => {
      if (job.state.status === "cancelled" || controller.signal.aborted) {
        job.state.status = "cancelled";
        job.state.stage = "Cancelled";
      } else {
        job.state.status = "error";
        job.state.error = err instanceof Error ? err.message : String(err);
        job.state.stage = "Failed";
      }
      job.state.finishedAtMs = Date.now();
    },
  };
}

export function getJob(id: string): JobState | null {
  return getJobsMap().get(id)?.state ?? null;
}

export function cancelJob(id: string): boolean {
  const job = getJobsMap().get(id);
  if (!job || job.state.status !== "running") return false;
  job.state.status = "cancelled";
  job.state.stage = "Cancelled";
  job.state.finishedAtMs = Date.now();
  job.controller.abort();
  return true;
}
