/// <reference lib="webworker" />

import { APP_CONFIG } from "@/lib/config/app";
import type { Framing } from "@/lib/framing";
import { scanFragmentedMp4 } from "@/lib/mp4-recovery";
import {
  RecordingSessionManifestSchema,
  type RecordingSessionManifest,
} from "@/lib/schemas/recording";
import type {
  FinalizeSessionInput,
  FlushMetadata,
  RecoverableSessionSummary,
  StartSessionInput,
} from "@/lib/providers/storage";

interface OpenSession {
  sessionId: string;
  dir: FileSystemDirectoryHandle;
  dataHandle: FileSystemSyncAccessHandle;
  manifest: RecordingSessionManifest;
  writeOffset: number;
}

export type OpfsWorkerRequest =
  | { id: number; op: "create"; payload: StartSessionInput }
  | { id: number; op: "write"; sessionId: string; chunk: Uint8Array; position?: number }
  | { id: number; op: "flush"; sessionId: string; meta: FlushMetadata }
  | { id: number; op: "finalize"; sessionId: string; payload: FinalizeSessionInput }
  | { id: number; op: "list" }
  | { id: number; op: "recover"; sessionId: string }
  | { id: number; op: "updateFraming"; sessionId: string; framing: Framing }
  | { id: number; op: "read"; sessionId: string }
  | { id: number; op: "delete"; sessionId: string };

export type OpfsWorkerResponse =
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; error: string };

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const openSessions = new Map<string, OpenSession>();

const MANIFEST_A = "manifest.a.json";
const MANIFEST_B = "manifest.b.json";

async function getRootDir(): Promise<FileSystemDirectoryHandle> {
  const opfs = await navigator.storage.getDirectory();
  return opfs.getDirectoryHandle(APP_CONFIG.opfsRootDir, { create: true });
}

async function writeTextSync(
  dir: FileSystemDirectoryHandle,
  filename: string,
  text: string,
): Promise<void> {
  const fh = await dir.getFileHandle(filename, { create: true });
  const sh = await fh.createSyncAccessHandle();
  try {
    const bytes = encoder.encode(text);
    sh.truncate(0);
    sh.write(bytes, { at: 0 });
    sh.flush();
  } finally {
    sh.close();
  }
}

/**
 * Double-buffered manifest checkpoint: alternates between manifest.a.json and
 * manifest.b.json with monotonic `sequence`, so a mid-write crash leaves the
 * previous valid checkpoint intact.
 */
async function persistManifest(
  dir: FileSystemDirectoryHandle,
  manifest: RecordingSessionManifest,
): Promise<void> {
  const target = manifest.sequence % 2 === 0 ? MANIFEST_A : MANIFEST_B;
  const serialized = JSON.stringify(manifest);
  await writeTextSync(dir, target, serialized);
}

async function tryReadManifestFile(
  dir: FileSystemDirectoryHandle,
  filename: string,
): Promise<RecordingSessionManifest | null> {
  try {
    const fh = await dir.getFileHandle(filename);
    const file = await fh.getFile();
    const raw = decoder.decode(await file.arrayBuffer());
    const parsed = RecordingSessionManifestSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

async function loadLatestManifest(
  dir: FileSystemDirectoryHandle,
): Promise<RecordingSessionManifest | null> {
  const a = await tryReadManifestFile(dir, MANIFEST_A);
  const b = await tryReadManifestFile(dir, MANIFEST_B);
  if (a && b) return a.sequence >= b.sequence ? a : b;
  return a ?? b;
}

function isMp4Filename(name: string): boolean {
  return name.toLowerCase().endsWith(".mp4");
}

async function inspectSession(
  dir: FileSystemDirectoryHandle,
  manifest: RecordingSessionManifest,
): Promise<RecoverableSessionSummary> {
  let fileSizeBytes = 0;
  let recoverableBytes = 0;
  let discardedTailBytes = 0;
  let completeFragments = manifest.flushedFragments;
  let canPlay = false;

  try {
    const fh = await dir.getFileHandle(manifest.file.filename);
    const file = await fh.getFile();
    fileSizeBytes = file.size;

    if (isMp4Filename(manifest.file.filename) && fileSizeBytes > 0) {
      // Only scan the box headers directly for sessions that were interrupted or
      // still marked `recording` (avoids loading huge clean files into RAM).
      if (manifest.status === "recording" || manifest.status === "interrupted") {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const scan = scanFragmentedMp4(bytes);
        recoverableBytes = scan.safeEndOffset;
        discardedTailBytes = scan.discardedTailBytes;
        completeFragments = scan.completeFragments;
        canPlay = scan.hasValidInitSegment && scan.completeFragments > 0;
      } else {
        recoverableBytes = fileSizeBytes;
        canPlay = fileSizeBytes > 0;
      }
    } else if (fileSizeBytes > 0) {
      recoverableBytes = fileSizeBytes;
      canPlay = true;
    }
  } catch {
    canPlay = false;
  }

  return {
    manifest,
    fileSizeBytes,
    recoverableBytes,
    discardedTailBytes,
    completeFragments,
    canPlay,
  };
}

async function handleCreate(payload: StartSessionInput): Promise<void> {
  const root = await getRootDir();
  const dir = await root.getDirectoryHandle(payload.sessionId, { create: true });
  const fh = await dir.getFileHandle(payload.file.filename, { create: true });
  const dataHandle = await fh.createSyncAccessHandle();
  dataHandle.truncate(0);
  dataHandle.flush();

  const now = new Date().toISOString();
  const manifest: RecordingSessionManifest = {
    version: 1,
    sessionId: payload.sessionId,
    pipeline: payload.pipeline,
    status: "recording",
    createdAtIso: now,
    updatedAtIso: now,
    sequence: 0,
    file: payload.file,
    flushedBytes: 0,
    flushedFragments: 0,
    durationMs: 0,
    droppedFrames: 0,
    endReason: null,
    endedTrackKind: null,
    endedTrackLabel: null,
    ...(payload.framing ? { framing: payload.framing } : {}),
  };

  await persistManifest(dir, manifest);
  openSessions.set(payload.sessionId, {
    sessionId: payload.sessionId,
    dir,
    dataHandle,
    manifest,
    writeOffset: 0,
  });
}

function handleWrite(
  sessionId: string,
  chunk: Uint8Array,
  position?: number,
): number {
  const session = openSessions.get(sessionId);
  if (!session) {
    throw new Error(`OPFS session not open: ${sessionId}`);
  }
  const at = position ?? session.writeOffset;
  const written = session.dataHandle.write(chunk, { at });
  const nextEnd = at + written;
  if (nextEnd > session.writeOffset) {
    session.writeOffset = nextEnd;
  }
  return written;
}

async function handleFlush(
  sessionId: string,
  meta: FlushMetadata,
): Promise<RecordingSessionManifest> {
  const session = openSessions.get(sessionId);
  if (!session) {
    throw new Error(`OPFS session not open: ${sessionId}`);
  }
  session.dataHandle.flush();
  const updated: RecordingSessionManifest = {
    ...session.manifest,
    updatedAtIso: new Date().toISOString(),
    sequence: session.manifest.sequence + 1,
    flushedBytes: session.dataHandle.getSize(),
    flushedFragments: session.manifest.flushedFragments + meta.fragmentsDelta,
    durationMs: Math.max(session.manifest.durationMs, meta.durationMs),
    droppedFrames: meta.droppedFrames,
  };
  await persistManifest(session.dir, updated);
  session.manifest = updated;
  return updated;
}

async function handleFinalize(
  sessionId: string,
  payload: FinalizeSessionInput,
): Promise<RecordingSessionManifest> {
  const session = openSessions.get(sessionId);
  if (!session) {
    throw new Error(`OPFS session not open: ${sessionId}`);
  }
  let size = 0;
  try {
    session.dataHandle.flush();
    size = session.dataHandle.getSize();
  } finally {
    session.dataHandle.close();
    openSessions.delete(sessionId);
  }

  const updated: RecordingSessionManifest = {
    ...session.manifest,
    status: payload.status,
    updatedAtIso: new Date().toISOString(),
    sequence: session.manifest.sequence + 1,
    flushedBytes: size,
    durationMs: Math.max(session.manifest.durationMs, payload.durationMs),
    droppedFrames: payload.droppedFrames,
    endReason: payload.endReason,
    endedTrackKind: payload.endedTrackKind,
    endedTrackLabel: payload.endedTrackLabel,
  };
  await persistManifest(session.dir, updated);
  return updated;
}

async function handleList(): Promise<RecoverableSessionSummary[]> {
  const root = await getRootDir();
  const items: RecoverableSessionSummary[] = [];
  for await (const [name, handle] of root.entries()) {
    if (handle.kind !== "directory") continue;
    // Skip actively open sessions in this worker so we don't lock-conflict.
    if (openSessions.has(name)) continue;
    const dir = handle as FileSystemDirectoryHandle;
    const manifest = await loadLatestManifest(dir);
    if (!manifest) continue;
    items.push(await inspectSession(dir, manifest));
  }
  items.sort((a, b) =>
    b.manifest.updatedAtIso.localeCompare(a.manifest.updatedAtIso),
  );
  return items;
}

async function handleRecover(
  sessionId: string,
): Promise<RecoverableSessionSummary> {
  const root = await getRootDir();
  const dir = await root.getDirectoryHandle(sessionId);
  const manifest = await loadLatestManifest(dir);
  if (!manifest) {
    throw new Error(`No valid manifest found for session ${sessionId}`);
  }

  const fh = await dir.getFileHandle(manifest.file.filename);
  const file = await fh.getFile();
  let safeEnd = file.size;
  let completeFragments = manifest.flushedFragments;
  let discardedTailBytes = 0;

  if (isMp4Filename(manifest.file.filename) && file.size > 0) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const scan = scanFragmentedMp4(bytes);
    if (!scan.hasValidInitSegment || scan.safeEndOffset === 0) {
      throw new Error(
        "Recording stopped before the MP4 header finished writing, so it cannot be recovered.",
      );
    }
    safeEnd = scan.safeEndOffset;
    completeFragments = scan.completeFragments;
    discardedTailBytes = scan.discardedTailBytes;

    if (discardedTailBytes > 0) {
      const sh = await fh.createSyncAccessHandle();
      try {
        sh.truncate(safeEnd);
        sh.flush();
      } finally {
        sh.close();
      }
    }
  }

  const updated: RecordingSessionManifest = {
    ...manifest,
    status: "recovered",
    updatedAtIso: new Date().toISOString(),
    sequence: manifest.sequence + 1,
    flushedBytes: safeEnd,
    flushedFragments: completeFragments,
    endReason: manifest.endReason ?? "crashed_or_unfinalized",
  };
  await persistManifest(dir, updated);

  return {
    manifest: updated,
    fileSizeBytes: safeEnd,
    recoverableBytes: safeEnd,
    discardedTailBytes,
    completeFragments,
    canPlay: safeEnd > 0,
  };
}

async function handleUpdateFraming(
  sessionId: string,
  framing: Framing,
): Promise<RecordingSessionManifest> {
  const root = await getRootDir();
  const dir = await root.getDirectoryHandle(sessionId);
  const manifest = await loadLatestManifest(dir);
  if (!manifest) {
    throw new Error(`No manifest found for session ${sessionId}`);
  }
  const updated: RecordingSessionManifest = {
    ...manifest,
    updatedAtIso: new Date().toISOString(),
    sequence: manifest.sequence + 1,
    framing,
  };
  await persistManifest(dir, updated);
  return updated;
}

async function handleRead(
  sessionId: string,
): Promise<{ blob: Blob; manifest: RecordingSessionManifest }> {
  const root = await getRootDir();
  const dir = await root.getDirectoryHandle(sessionId);
  const manifest = await loadLatestManifest(dir);
  if (!manifest) {
    throw new Error(`No manifest found for session ${sessionId}`);
  }
  const fh = await dir.getFileHandle(manifest.file.filename);
  const file = await fh.getFile();
  const blob = file.slice(0, file.size, manifest.file.mimeType);
  return { blob, manifest };
}

async function handleDelete(sessionId: string): Promise<void> {
  const active = openSessions.get(sessionId);
  if (active) {
    try {
      active.dataHandle.close();
    } catch {
      // Ignore close error on teardown
    }
    openSessions.delete(sessionId);
  }
  const root = await getRootDir();
  await root.removeEntry(sessionId, { recursive: true });
}

self.onmessage = async (event: MessageEvent<OpfsWorkerRequest>) => {
  const msg = event.data;
  try {
    let result: unknown;
    switch (msg.op) {
      case "create":
        await handleCreate(msg.payload);
        result = null;
        break;
      case "write":
        result = handleWrite(msg.sessionId, msg.chunk, msg.position);
        break;
      case "flush":
        result = await handleFlush(msg.sessionId, msg.meta);
        break;
      case "finalize":
        result = await handleFinalize(msg.sessionId, msg.payload);
        break;
      case "list":
        result = await handleList();
        break;
      case "recover":
        result = await handleRecover(msg.sessionId);
        break;
      case "updateFraming":
        result = await handleUpdateFraming(msg.sessionId, msg.framing);
        break;
      case "read":
        result = await handleRead(msg.sessionId);
        break;
      case "delete":
        await handleDelete(msg.sessionId);
        result = null;
        break;
    }
    const resp: OpfsWorkerResponse = { id: msg.id, ok: true, result };
    self.postMessage(resp);
  } catch (err) {
    const resp: OpfsWorkerResponse = {
      id: msg.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(resp);
  }
};
