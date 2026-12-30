import type {
  FinalizeSessionInput,
  FlushMetadata,
  RecoverableSessionSummary,
  StartSessionInput,
  Storage,
  StorageBudget,
} from "@/lib/providers/storage";
import type { Framing } from "@/lib/framing";
import type { RecordingSessionManifest } from "@/lib/schemas/recording";
import type {
  OpfsWorkerRequest,
  OpfsWorkerResponse,
} from "@/workers/opfs-writer.worker";

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
}

const LOW_QUOTA_THRESHOLD_BYTES = 500 * 1024 * 1024; // 500 MB warning threshold

export class OpfsStorage implements Storage {
  private worker: Worker | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, PendingCall>();

  private getWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(
      new URL("../workers/opfs-writer.worker.ts", import.meta.url),
      { type: "module" },
    );
    worker.onmessage = (event: MessageEvent<OpfsWorkerResponse>) => {
      const msg = event.data;
      const call = this.pending.get(msg.id);
      if (!call) return;
      this.pending.delete(msg.id);
      if (msg.ok) {
        call.resolve(msg.result);
      } else {
        call.reject(new Error(msg.error));
      }
    };
    worker.onerror = (event) => {
      const err = new Error(event.message || "OPFS storage worker crashed");
      for (const call of this.pending.values()) {
        call.reject(err);
      }
      this.pending.clear();
      this.worker = null;
    };
    this.worker = worker;
    return worker;
  }

  private call<T>(
    req: OpfsWorkerRequest extends infer R
      ? R extends { id: number }
        ? Omit<R, "id">
        : never
      : never,
    transfer?: Transferable[],
  ): Promise<T> {
    const id = this.nextId++;
    const worker = this.getWorker();
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, {
        resolve: resolve as (value: unknown) => void,
        reject,
      });
      const payload = { ...req, id } as OpfsWorkerRequest;
      if (transfer && transfer.length > 0) {
        worker.postMessage(payload, transfer);
      } else {
        worker.postMessage(payload);
      }
    });
  }

  async estimateBudget(): Promise<StorageBudget> {
    if (typeof navigator === "undefined" || !navigator.storage?.estimate) {
      return {
        usageBytes: 0,
        quotaBytes: 0,
        persisted: false,
        lowQuotaWarning: true,
      };
    }
    const [est, persisted] = await Promise.all([
      navigator.storage.estimate(),
      navigator.storage.persisted ? navigator.storage.persisted() : Promise.resolve(false),
    ]);
    const usageBytes = est.usage ?? 0;
    const quotaBytes = est.quota ?? 0;
    const remaining = Math.max(0, quotaBytes - usageBytes);
    return {
      usageBytes,
      quotaBytes,
      persisted,
      lowQuotaWarning: quotaBytes > 0 && remaining < LOW_QUOTA_THRESHOLD_BYTES,
    };
  }

  async requestPersistence(): Promise<boolean> {
    if (typeof navigator === "undefined" || !navigator.storage?.persist) {
      return false;
    }
    try {
      return await navigator.storage.persist();
    } catch {
      return false;
    }
  }

  async createSession(input: StartSessionInput): Promise<void> {
    await this.call<null>({ op: "create", payload: input });
  }

  async write(sessionId: string, chunk: Uint8Array, position?: number): Promise<number> {
    const copy = chunk.slice();
    return this.call<number>(
      { op: "write", sessionId, chunk: copy, position },
      [copy.buffer],
    );
  }

  async flush(sessionId: string, meta: FlushMetadata): Promise<RecordingSessionManifest> {
    return this.call<RecordingSessionManifest>({ op: "flush", sessionId, meta });
  }

  async finalize(
    sessionId: string,
    input: FinalizeSessionInput,
  ): Promise<RecordingSessionManifest> {
    return this.call<RecordingSessionManifest>({
      op: "finalize",
      sessionId,
      payload: input,
    });
  }

  async listSessions(): Promise<RecoverableSessionSummary[]> {
    return this.call<RecoverableSessionSummary[]>({ op: "list" });
  }

  async readSessionFile(
    sessionId: string,
  ): Promise<{ blob: Blob; manifest: RecordingSessionManifest }> {
    return this.call<{ blob: Blob; manifest: RecordingSessionManifest }>({
      op: "read",
      sessionId,
    });
  }

  async recoverSession(sessionId: string): Promise<RecoverableSessionSummary> {
    return this.call<RecoverableSessionSummary>({ op: "recover", sessionId });
  }

  async updateFraming(sessionId: string, framing: Framing): Promise<RecordingSessionManifest> {
    return this.call<RecordingSessionManifest>({ op: "updateFraming", sessionId, framing });
  }

  async deleteSession(sessionId: string): Promise<void> {
    await this.call<null>({ op: "delete", sessionId });
  }

  /** Abruptly terminates the worker (spike diagnostic for crash recovery testing). */
  terminateForCrashTest(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
      const err = new Error("Worker terminated (simulated crash)");
      for (const call of this.pending.values()) {
        call.reject(err);
      }
      this.pending.clear();
    }
  }
}

export const opfsStorage = new OpfsStorage();
