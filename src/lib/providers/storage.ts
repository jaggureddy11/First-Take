import type { Framing } from "@/lib/framing";
import type {
  MediaFileMeta,
  PipelineId,
  RecordingSessionManifest,
  TrackEndReason,
} from "@/lib/schemas/recording";

export interface StorageBudget {
  usageBytes: number;
  quotaBytes: number;
  /** True only when browser granted persistent storage (not best-effort). */
  persisted: boolean;
  /** True when estimated quota appears severely constrained (e.g., Incognito). */
  lowQuotaWarning: boolean;
}

export interface RecoverableSessionSummary {
  manifest: RecordingSessionManifest;
  fileSizeBytes: number;
  recoverableBytes: number;
  discardedTailBytes: number;
  completeFragments: number;
  canPlay: boolean;
}

export interface StartSessionInput {
  sessionId: string;
  pipeline: PipelineId;
  file: MediaFileMeta;
  framing?: Framing;
}

export interface FlushMetadata {
  durationMs: number;
  droppedFrames: number;
  fragmentsDelta: number;
}

export interface FinalizeSessionInput {
  status: "finalized" | "recovered" | "interrupted";
  endReason: TrackEndReason;
  endedTrackKind: "video" | "audio" | null;
  endedTrackLabel: string | null;
  durationMs: number;
  droppedFrames: number;
}

/**
 * Provider interface for recording chunk & session persistence.
 * Phase 0 implements this with OPFS (`FileSystemSyncAccessHandle` in a Worker).
 */
export interface Storage {
  estimateBudget(): Promise<StorageBudget>;
  requestPersistence(): Promise<boolean>;
  createSession(input: StartSessionInput): Promise<void>;
  write(sessionId: string, chunk: Uint8Array, position?: number): Promise<number>;
  flush(sessionId: string, meta: FlushMetadata): Promise<RecordingSessionManifest>;
  finalize(
    sessionId: string,
    input: FinalizeSessionInput,
  ): Promise<RecordingSessionManifest>;
  listSessions(): Promise<RecoverableSessionSummary[]>;
  readSessionFile(sessionId: string): Promise<{ blob: Blob; manifest: RecordingSessionManifest }>;
  recoverSession(sessionId: string): Promise<RecoverableSessionSummary>;
  updateFraming(sessionId: string, framing: Framing): Promise<RecordingSessionManifest>;
  deleteSession(sessionId: string): Promise<void>;
}
