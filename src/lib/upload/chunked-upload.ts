export interface ChunkedUploadOptions {
  projectId: string;
  blob: Blob;
  uploadId: string;
  mimeType: string;
  durationMs: number;
  captureMode: string;
  framingJson: string;
  markersJson: string;
  chunkBytes?: number;
  onProgress?: (percent: number, message: string) => void;
}

const DEFAULT_CHUNK_BYTES = 4 * 1024 * 1024; // 4 MB chunks

/**
 * Resumable chunked recording upload with per-chunk retry and backoff.
 * Queries server first so interrupted uploads resume from missing chunks only.
 * The caller keeps the local OPFS recording intact until this resolves with complete: true.
 */
export async function uploadRecordingChunked(opts: ChunkedUploadOptions): Promise<void> {
  const chunkSize = opts.chunkBytes ?? DEFAULT_CHUNK_BYTES;
  const totalBytes = opts.blob.size;
  if (totalBytes === 0) throw new Error("Recording is empty.");
  const totalChunks = Math.max(1, Math.ceil(totalBytes / chunkSize));
  const ext = opts.mimeType.includes("webm") ? "webm" : "mp4";
  const url = `/api/projects/${opts.projectId}/media/upload`;

  // Resume check: ask server which chunks already landed safely on disk.
  const received = new Set<number>();
  try {
    const checkRes = await fetch(`${url}?uploadId=${encodeURIComponent(opts.uploadId)}`, {
      cache: "no-store",
    });
    if (checkRes.ok) {
      const data = (await checkRes.json()) as { receivedChunks?: number[] };
      for (const idx of data.receivedChunks ?? []) received.add(idx);
    }
  } catch {
    // Proceed and upload chunks cleanly if resume probe fails.
  }

  for (let i = 0; i < totalChunks; i++) {
    if (received.has(i)) {
      const pct = Math.round(((i + 1) / totalChunks) * 100);
      opts.onProgress?.(pct, `Resuming upload (${i + 1}/${totalChunks})…`);
      continue;
    }

    const start = i * chunkSize;
    const end = Math.min(totalBytes, start + chunkSize);
    const slice = opts.blob.slice(start, end);

    let uploaded = false;
    let lastErr: Error | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/octet-stream",
            "x-upload-id": opts.uploadId,
            "x-chunk-index": String(i),
            "x-total-chunks": String(totalChunks),
            "x-total-bytes": String(totalBytes),
            "x-firsttake-ext": ext,
            "x-firsttake-mime": opts.mimeType || "video/mp4",
            "x-firsttake-duration-ms": String(opts.durationMs),
            "x-firsttake-capture-mode": opts.captureMode,
            "x-firsttake-framing": opts.framingJson,
            "x-firsttake-markers": opts.markersJson,
          },
          body: slice,
        });
        if (res.ok) {
          uploaded = true;
          const pct = Math.round(((i + 1) / totalChunks) * 100);
          opts.onProgress?.(pct, `Uploading (${i + 1}/${totalChunks})…`);
          break;
        }
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        lastErr = new Error(body.error || `Upload failed (HTTP ${res.status})`);
        // Do not retry non-transient 4xx quota/auth errors.
        if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
          throw lastErr;
        }
      } catch (err) {
        lastErr = err instanceof Error ? err : new Error(String(err));
        if (lastErr.message.includes("limit") || lastErr.message.includes("sign in")) {
          throw lastErr;
        }
      }
      await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
    }
    if (!uploaded) {
      throw new Error(
        `${lastErr?.message || "Network connection lost."} Your local copy is still safe — retry when connected.`,
      );
    }
  }
}
