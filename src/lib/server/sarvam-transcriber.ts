import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import {
  dedupeChunkBoundaryWords,
  filterNonSpeechWords,
  planSilenceAwareChunks,
} from "@/lib/captions/audio-chunker";
import {
  applyCustomDictionaryTracked,
  transliterateWordToRoman,
} from "@/lib/captions/telugu-to-roman";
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
  mode: "transcribe" | "codemix";
  romanizeIndic: boolean;
} {
  switch (lang) {
    case "tenglish":
      // codemix preserves exact English spelling & acronyms (e.g. "K.S.", "CBI");
      // non-Latin Telugu tokens are then converted to Roman without touching English words.
      return { languageCode: "te-IN", mode: "codemix", romanizeIndic: true };
    case "hinglish":
      return { languageCode: "hi-IN", mode: "codemix", romanizeIndic: true };
    case "te":
      return { languageCode: "te-IN", mode: "transcribe", romanizeIndic: false };
    case "hi":
      return { languageCode: "hi-IN", mode: "transcribe", romanizeIndic: false };
    case "kn":
      return { languageCode: "kn-IN", mode: "transcribe", romanizeIndic: false };
    case "ta":
      return { languageCode: "ta-IN", mode: "transcribe", romanizeIndic: false };
    case "en":
      return { languageCode: "en-IN", mode: "transcribe", romanizeIndic: false };
    case "mixed":
    case "auto":
    default:
      return { languageCode: "unknown", mode: "codemix", romanizeIndic: true };
  }
}

async function measureRawVolumeDb(
  audioPath: string,
  signal?: AbortSignal,
): Promise<{ meanDb: number; maxDb: number }> {
  try {
    const { stderr } = await runFfmpeg(
      ["-hide_banner", "-i", audioPath, "-vn", "-af", "volumedetect", "-f", "null", "-"],
      signal,
    );
    const meanRaw = /mean_volume:\s*(-?\d+(?:\.\d+)?|-inf)\s*dB/.exec(stderr)?.[1];
    const maxRaw = /max_volume:\s*(-?\d+(?:\.\d+)?|-inf)\s*dB/.exec(stderr)?.[1];
    return {
      meanDb: !meanRaw || meanRaw === "-inf" ? -100 : Number(meanRaw),
      maxDb: !maxRaw || maxRaw === "-inf" ? -100 : Number(maxRaw),
    };
  } catch {
    return { meanDb: -20, maxDb: -6 };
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
  mode: "transcribe" | "codemix";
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
      options.onProgress?.(6, "Checking audio level…");
      // Check raw loudness BEFORE loudnorm so pure silence isn't boosted into hallucinated text.
      const rawVol = await measureRawVolumeDb(options.audioPath, options.signal);
      const isVirtuallySilent = rawVol.maxDb < -42 || rawVol.meanDb < -52;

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

      if (isVirtuallySilent) {
        options.onProgress?.(100, "No clear speech detected.");
        return {
          version: 1,
          language: options.language,
          detectedLanguage: null,
          customWords: options.customWords ?? [],
          modelId: `sarvam/${SARVAM_MODEL}`,
          modelTier: "accurate",
          elapsedMs: Date.now() - startTime,
          audioDurationSec,
          createdAtIso: new Date().toISOString(),
          words: [],
          pauses: [],
          repeats: [],
          notice:
            "No clear speech detected (the audio was silent or the mic level was very low). Check your microphone and try again.",
          appliedDictionary: [],
        };
      }

      const { languageCode, mode, romanizeIndic } = mapSarvamLanguage(options.language);

      // Detect real acoustic pauses FIRST so chunk boundaries land in quiet gaps (never mid-word).
      const acousticPauses = await detectAcousticPauses(normWav, audioDurationSec, options.signal);
      const chunks = planSilenceAwareChunks(audioDurationSec, acousticPauses);
      const seamTimesSec = chunks.slice(0, -1).map((c) => c.endSec);
      const keyterms = (options.customWords ?? [])
        .map((w) => w.trim().slice(0, 64))
        .filter(Boolean);

      const allWords: TranscriptWord[] = [];
      let detectedLanguage: string | null = null;
      let wordIdx = 1;

      for (let i = 0; i < chunks.length; i++) {
        if (options.signal?.aborted) throw new Error("Cancelled");
        const chunk = chunks[i]!;
        const offsetSec = chunk.startSec;
        const durSec = chunk.durationSec;
        if (durSec < 0.08) continue;

        const chunkPath =
          chunks.length === 1 ? normWav : path.join(tmpDir, `chunk-${String(i).padStart(3, "0")}.wav`);
        if (chunks.length > 1) {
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

        const pct = Math.min(90, 15 + Math.round((i / chunks.length) * 72));
        options.onProgress?.(
          pct,
          chunks.length > 1
            ? `Generating captions (${i + 1}/${chunks.length})…`
            : "Generating captions…",
        );

        const data = await callSarvamSttChunk({
          chunkPath,
          apiKey,
          languageCode,
          mode,
          keyterms,
          signal: options.signal,
        });
        options.onChunkBilled?.(durSec);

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

      // Strip non-speech tokens (singing/music markers) and dedupe chunk-boundary echoes.
      const { kept: speechWords, strippedCount } = filterNonSpeechWords(allWords);
      const { words: stitchedWords } = dedupeChunkBoundaryWords(speechWords, seamTimesSec);
      const reindexed = stitchedWords.map((w, idx) => ({ ...w, id: `w${idx + 1}` }));

      // Convert ONLY non-Latin Indic tokens to Roman so English words & acronyms stay exact.
      const normalizedWords = romanizeIndic
        ? reindexed.map((w) => ({ ...w, text: transliterateWordToRoman(w.text) }))
        : reindexed;

      // Never silently rewrite words: only apply saved dictionary when explicitly opted in.
      const dict = options.applyDictionary ? (options.dictionary ?? readCustomDictionary()) : {};
      const { words: correctedWords, applied: appliedDictionary } =
        applyCustomDictionaryTracked(normalizedWords, dict);

      const notice =
        correctedWords.length === 0
          ? strippedCount > 0
            ? "No clear speech detected — audio sounded like music, singing, or background noise."
            : "No clear speech detected in this recording. Try speaking closer to the mic or reducing background noise."
          : rawVol.meanDb < -34
            ? "Audio was quite quiet — please review the captions carefully."
            : null;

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
        notice,
        appliedDictionary,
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
