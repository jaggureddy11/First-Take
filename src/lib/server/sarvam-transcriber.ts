import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { applyCustomDictionary } from "@/lib/captions/telugu-to-roman";
import { applyTranscriptHeuristics, mergePauses, roundSec } from "@/lib/edl";
import type { TranscribeOptions, Transcriber } from "@/lib/providers/transcriber";
import type {
  CaptionLanguage,
  Transcript,
  TranscriptPause,
  TranscriptWord,
} from "@/lib/schemas/transcript";
import { readCustomDictionary } from "@/lib/server/whisper-transcriber";

const SARVAM_STT_URL = "https://api.sarvam.ai/speech-to-text";
const SARVAM_MODEL = "saaras:v4";
/** Sync REST endpoint limit is 30 s; use 25 s chunks for safe margin. */
const CHUNK_SEC = 25;

interface SarvamWord {
  text?: string;
  start?: number;
  end?: number;
}

interface SarvamSttResponse {
  request_id?: string;
  transcript?: string;
  language_code?: string;
  words?: SarvamWord[];
}

function runFfmpeg(args: string[], signal?: AbortSignal): Promise<{ stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn("ffmpeg", args);
    let stderr = "";
    const onAbort = () => {
      child.kill("SIGTERM");
      reject(new Error("Cancelled"));
    };
    if (signal) {
      if (signal.aborted) {
        child.kill("SIGTERM");
        reject(new Error("Cancelled"));
        return;
      }
      signal.addEventListener("abort", onAbort, { once: true });
    }
    child.stderr.on("data", (d) => {
      stderr += String(d);
    });
    child.on("error", (err) => {
      signal?.removeEventListener("abort", onAbort);
      reject(err);
    });
    child.on("close", (code) => {
      signal?.removeEventListener("abort", onAbort);
      if (code === 0) resolve({ stderr });
      else reject(new Error(`ffmpeg exited with code ${code}: ${stderr.slice(-400)}`));
    });
  });
}

function mapSarvamLanguage(lang: CaptionLanguage): {
  languageCode: string;
  mode: "transcribe" | "translit";
} {
  switch (lang) {
    case "tenglish":
      return { languageCode: "te-IN", mode: "translit" };
    case "hinglish":
      return { languageCode: "hi-IN", mode: "translit" };
    case "te":
      return { languageCode: "te-IN", mode: "transcribe" };
    case "hi":
      return { languageCode: "hi-IN", mode: "transcribe" };
    case "kn":
      return { languageCode: "kn-IN", mode: "transcribe" };
    case "ta":
      return { languageCode: "ta-IN", mode: "transcribe" };
    case "en":
      return { languageCode: "en-IN", mode: "transcribe" };
    case "mixed":
    case "auto":
    default:
      return { languageCode: "unknown", mode: "translit" };
  }
}

async function detectAcousticPauses(
  wavPath: string,
  audioDurationSec: number,
  signal?: AbortSignal,
): Promise<TranscriptPause[]> {
  try {
    const { stderr } = await runFfmpeg(
      ["-hide_banner", "-i", wavPath, "-af", "silencedetect=noise=-32dB:d=0.45", "-f", "null", "-"],
      signal,
    );
    const pauses: TranscriptPause[] = [];
    let pendingStart: number | null = null;
    const pad = 0.12;
    for (const line of stderr.split("\n")) {
      const sm = /silence_start:\s*([0-9.]+)/.exec(line);
      if (sm) {
        pendingStart = Number(sm[1]);
        continue;
      }
      const em = /silence_end:\s*([0-9.]+)/.exec(line);
      if (em && pendingStart !== null) {
        const end = Number(em[1]);
        const s = Math.max(0, pendingStart + pad);
        const e = Math.min(audioDurationSec, end - pad);
        if (e - s >= 0.25) {
          pauses.push({
            id: `ap-${pauses.length + 1}`,
            startSec: roundSec(s),
            endSec: roundSec(e),
            durationSec: roundSec(e - s),
          });
        }
        pendingStart = null;
      }
    }
    if (pendingStart !== null) {
      const s = Math.max(0, pendingStart + pad);
      if (audioDurationSec - s >= 0.25) {
        pauses.push({
          id: `ap-${pauses.length + 1}`,
          startSec: roundSec(s),
          endSec: roundSec(audioDurationSec),
          durationSec: roundSec(audioDurationSec - s),
        });
      }
    }
    return pauses;
  } catch {
    return [];
  }
}

async function callSarvamSttChunk(params: {
  chunkPath: string;
  apiKey: string;
  languageCode: string;
  mode: "transcribe" | "translit";
  keyterms: string[];
  signal?: AbortSignal;
}): Promise<SarvamSttResponse> {
  const bytes = fs.readFileSync(params.chunkPath);
  let lastErr: Error | null = null;

  for (let attempt = 0; attempt < 2; attempt++) {
    const form = new FormData();
    form.append("model", SARVAM_MODEL);
    form.append("language_code", params.languageCode);
    form.append("mode", params.mode);
    form.append("timestamp_granularity", "word");
    if (params.keyterms.length > 0) {
      form.append("keyterms", JSON.stringify(params.keyterms.slice(0, 50)));
    }
    form.append("file", new Blob([bytes], { type: "audio/wav" }), path.basename(params.chunkPath));

    const timeoutCtrl = new AbortController();
    const timer = setTimeout(() => timeoutCtrl.abort(), 45_000);
    const signal = params.signal
      ? AbortSignal.any([params.signal, timeoutCtrl.signal])
      : timeoutCtrl.signal;

    try {
      const res = await fetch(SARVAM_STT_URL, {
        method: "POST",
        headers: { "api-subscription-key": params.apiKey },
        body: form,
        signal,
      });
      if (res.status === 429 || res.status >= 500) {
        const body = await res.text().catch(() => "");
        lastErr = new Error(`Sarvam STT HTTP ${res.status}: ${body.slice(0, 200)}`);
        await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
        continue;
      }
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new Error(`Sarvam STT HTTP ${res.status}: ${body.slice(0, 260)}`);
      }
      return (await res.json()) as SarvamSttResponse;
    } catch (err) {
      if (params.signal?.aborted) throw new Error("Cancelled");
      lastErr = err instanceof Error ? err : new Error(String(err));
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 600));
        continue;
      }
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr ?? new Error("Sarvam STT failed");
}

/**
 * Production Sarvam AI Speech-to-Text provider (`saaras:v4`).
 * - Normalizes quiet mic audio to -16 dB before upload.
 * - Splits recordings longer than 25 s into safe sync chunks and stitches exact word timestamps.
 * - Keeps SARVAM_API_KEY strictly on the server.
 */
export class SarvamTranscriber implements Transcriber {
  readonly id = "sarvam-saaras-v4";

  async transcribe(options: TranscribeOptions): Promise<Transcript> {
    const apiKey = process.env.SARVAM_API_KEY?.trim();
    if (!apiKey) {
      throw new Error("SARVAM_API_KEY is not configured on the server.");
    }

    const startTime = Date.now();
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "firsttake-sarvam-"));
    const normWav = path.join(tmpDir, "audio16k.wav");

    try {
      options.onProgress?.(6, "Normalizing audio for Sarvam Saaras v4…");
      await runFfmpeg(
        [
          "-y",
          "-v",
          "error",
          "-i",
          options.audioPath,
          "-vn",
          "-ac",
          "1",
          "-ar",
          "16000",
          "-af",
          "highpass=f=80,loudnorm=I=-16:TP=-1.5:LRA=11",
          "-c:a",
          "pcm_s16le",
          normWav,
        ],
        options.signal,
      );

      const wavStat = fs.statSync(normWav);
      const audioDurationSec = Math.max(0.1, roundSec(Math.max(0, wavStat.size - 44) / 32000));
      const { languageCode, mode } = mapSarvamLanguage(options.language);

      // Slice into <= 25 s WAV chunks to satisfy Sarvam sync REST limit (30 s).
      const numChunks = Math.max(1, Math.ceil(audioDurationSec / CHUNK_SEC));
      const keyterms = (options.customWords ?? [])
        .map((w) => w.trim().slice(0, 64))
        .filter(Boolean);

      const allWords: TranscriptWord[] = [];
      let detectedLanguage: string | null = null;
      let wordIdx = 1;

      for (let i = 0; i < numChunks; i++) {
        if (options.signal?.aborted) throw new Error("Cancelled");
        const offsetSec = i * CHUNK_SEC;
        const durSec = Math.min(CHUNK_SEC, audioDurationSec - offsetSec);
        if (durSec < 0.08) continue;

        const chunkPath =
          numChunks === 1 ? normWav : path.join(tmpDir, `chunk-${String(i).padStart(3, "0")}.wav`);
        if (numChunks > 1) {
          await runFfmpeg(
            [
              "-y",
              "-v",
              "error",
              "-ss",
              offsetSec.toFixed(3),
              "-t",
              durSec.toFixed(3),
              "-i",
              normWav,
              "-c",
              "copy",
              chunkPath,
            ],
            options.signal,
          );
        }

        const pct = Math.min(90, 15 + Math.round((i / numChunks) * 72));
        options.onProgress?.(
          pct,
          numChunks > 1
            ? `Transcribing with Sarvam AI (${i + 1}/${numChunks})…`
            : "Transcribing with Sarvam Saaras v4…",
        );

        const data = await callSarvamSttChunk({
          chunkPath,
          apiKey,
          languageCode,
          mode,
          keyterms,
          signal: options.signal,
        });

        if (!detectedLanguage && data.language_code) {
          detectedLanguage = data.language_code;
        }

        if (Array.isArray(data.words) && data.words.length > 0) {
          for (const w of data.words) {
            const text = (w.text ?? "").trim();
            if (!text) continue;
            const s = Math.max(0, offsetSec + Number(w.start ?? 0));
            const e = Math.max(s + 0.04, offsetSec + Number(w.end ?? s + 0.12));
            allWords.push({
              id: `w${wordIdx++}`,
              text,
              startSec: roundSec(s),
              endSec: roundSec(e),
              confidence: null,
              deleted: false,
              edited: false,
              kind: "word",
            });
          }
        } else if (data.transcript && data.transcript.trim()) {
          // Fallback: distribute chunk transcript proportionally if API omits word array.
          const parts = data.transcript.trim().split(/\s+/).filter(Boolean);
          const step = durSec / Math.max(1, parts.length);
          for (let j = 0; j < parts.length; j++) {
            allWords.push({
              id: `w${wordIdx++}`,
              text: parts[j]!,
              startSec: roundSec(offsetSec + j * step),
              endSec: roundSec(offsetSec + (j + 1) * step),
              confidence: null,
              deleted: false,
              edited: false,
              kind: "word",
            });
          }
        }
      }

      const dict = readCustomDictionary();
      const correctedWords = applyCustomDictionary(allWords, dict);
      const acousticPauses = await detectAcousticPauses(normWav, audioDurationSec, options.signal);

      const base: Transcript = applyTranscriptHeuristics({
        version: 1,
        language: options.language,
        detectedLanguage,
        customWords: options.customWords ?? [],
        modelId: `sarvam/${SARVAM_MODEL}`,
        modelTier: "accurate",
        elapsedMs: Date.now() - startTime,
        audioDurationSec,
        createdAtIso: new Date().toISOString(),
        words: correctedWords,
        pauses: [],
        repeats: [],
      });

      options.onProgress?.(100, "Captions ready.");
      return {
        ...base,
        pauses: mergePauses(base.pauses, acousticPauses),
      };
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }
}
