import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import {
  applyCustomDictionary,
  sanitizeWhisperWords,
  transliterateWordToRoman,
} from "@/lib/captions/telugu-to-roman";
import { applyTranscriptHeuristics, mergePauses, roundSec } from "@/lib/edl";
import type { TranscribeOptions, Transcriber } from "@/lib/providers/transcriber";
import {
  LANGUAGE_OPTIONS,
  type Transcript,
  type TranscriptPause,
  type TranscriptWord,
} from "@/lib/schemas/transcript";
import { getDictionaryPath, MODELS_DIR } from "@/lib/server/project-store";
import { findExecutable, WHISPER_MODELS } from "@/lib/server/tools";

export function readCustomDictionary(): Record<string, string> {
  try {
    const dictionaryPath = getDictionaryPath();
    if (!fs.existsSync(dictionaryPath)) return {};
    const parsed = JSON.parse(fs.readFileSync(dictionaryPath, "utf8")) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === "string" && k.trim() && v.trim()) {
        out[k.trim()] = v.trim();
      }
    }
    return out;
  } catch {
    return {};
  }
}

interface WhisperJsonToken {
  text?: string;
  offsets?: { from?: number; to?: number };
  p?: number;
}

interface WhisperJsonSegment {
  text?: string;
  offsets?: { from?: number; to?: number };
  tokens?: WhisperJsonToken[];
}

interface WhisperJsonOutput {
  result?: { language?: string };
  transcription?: WhisperJsonSegment[];
}

function runCommandWithAbort(
  cmd: string,
  args: string[],
  signal?: AbortSignal,
  onStderr?: (chunk: string) => void,
  env?: NodeJS.ProcessEnv,
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { env: env ?? process.env });
    let stdout = "";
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

    child.stdout.on("data", (d) => {
      stdout += String(d);
    });
    child.stderr.on("data", (d) => {
      const s = String(d);
      stderr += s;
      onStderr?.(s);
    });
    child.on("error", (err) => {
      signal?.removeEventListener("abort", onAbort);
      reject(err);
    });
    child.on("close", (code) => {
      signal?.removeEventListener("abort", onAbort);
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${path.basename(cmd)} exited with code ${code}: ${stderr.slice(-500)}`));
    });
  });
}

function parseWhisperWords(json: WhisperJsonOutput): TranscriptWord[] {
  const words: TranscriptWord[] = [];
  let idx = 1;

  for (const seg of json.transcription ?? []) {
    const tokens = seg.tokens ?? [];
    if (tokens.length > 0) {
      let currentText = "";
      let currentStart = 0;
      let currentEnd = 0;
      let probSum = 0;
      let probCount = 0;

      const flush = () => {
        const cleaned = currentText.trim();
        if (!cleaned || /^\[.*\]$/.test(cleaned) || /^\(.*\)$/.test(cleaned)) {
          currentText = "";
          probSum = 0;
          probCount = 0;
          return;
        }
        words.push({
          id: `w${idx++}`,
          text: cleaned,
          startSec: roundSec(currentStart),
          endSec: roundSec(Math.max(currentStart + 0.04, currentEnd)),
          confidence: probCount > 0 ? Math.min(1, Math.max(0, probSum / probCount)) : null,
          deleted: false,
          edited: false,
          kind: "word",
        });
        currentText = "";
        probSum = 0;
        probCount = 0;
      };

      for (const tok of tokens) {
        const raw = tok.text ?? "";
        if (!raw || raw.startsWith("[_") || raw.startsWith("<|")) continue;
        const fromSec = (tok.offsets?.from ?? seg.offsets?.from ?? 0) / 1000;
        const toSec = (tok.offsets?.to ?? seg.offsets?.to ?? 0) / 1000;

        // Whisper BPE prefixes new words with a leading space (except CJK/first token).
        if (raw.startsWith(" ") && currentText.length > 0) {
          flush();
        }
        if (currentText.length === 0) {
          currentStart = fromSec;
        }
        currentText += raw;
        currentEnd = Math.max(currentStart, toSec);
        if (typeof tok.p === "number" && Number.isFinite(tok.p)) {
          probSum += tok.p;
          probCount += 1;
        }
      }
      flush();
      continue;
    }

    // Fallback when token array is missing: split segment text proportionally across duration.
    const text = (seg.text ?? "").trim();
    if (!text) continue;
    const parts = text.split(/\s+/).filter(Boolean);
    const startSec = (seg.offsets?.from ?? 0) / 1000;
    const endSec = Math.max(startSec + 0.2, (seg.offsets?.to ?? 0) / 1000);
    const step = (endSec - startSec) / Math.max(1, parts.length);
    for (let i = 0; i < parts.length; i++) {
      words.push({
        id: `w${idx++}`,
        text: parts[i]!,
        startSec: roundSec(startSec + i * step),
        endSec: roundSec(startSec + (i + 1) * step),
        confidence: null,
        deleted: false,
        edited: false,
        kind: "word",
      });
    }
  }

  return words;
}

/**
 * Runs real FFmpeg acoustic silence detection on the normalized 16 kHz WAV,
 * keeping 0.12 s speech padding on both ends so consonants are never clipped.
 */
async function detectAcousticPauses(
  wavPath: string,
  audioDurationSec: number,
  signal?: AbortSignal,
): Promise<TranscriptPause[]> {
  try {
    const { stderr } = await runCommandWithAbort(
      "ffmpeg",
      [
        "-hide_banner",
        "-i",
        wavPath,
        "-af",
        "silencedetect=noise=-32dB:d=0.45",
        "-f",
        "null",
        "-",
      ],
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
      const e = audioDurationSec;
      if (e - s >= 0.25) {
        pauses.push({
          id: `ap-${pauses.length + 1}`,
          startSec: roundSec(s),
          endSec: roundSec(e),
          durationSec: roundSec(e - s),
        });
      }
    }
    return pauses;
  } catch {
    return [];
  }
}

export class WhisperCppTranscriber implements Transcriber {
  readonly id = "whisper-cpp";

  async transcribe(options: TranscribeOptions): Promise<Transcript> {
    const startTime = Date.now();
    const whisperBin = await findExecutable(["whisper-cli", "whisper-cpp", "main"]);
    if (!whisperBin) {
      throw new Error(
        "whisper-cli is not installed. Build whisper.cpp into bin/whisper-cli or install it on PATH.",
      );
    }

    const modelMeta =
      options.language === "hinglish"
        ? (WHISPER_MODELS.find((m) => m.tier === "hinglish") ?? WHISPER_MODELS[1]!)
        : options.language === "tenglish"
          ? (WHISPER_MODELS.find((m) => m.tier === "accurate") ?? WHISPER_MODELS[0]!)
          : (WHISPER_MODELS.find((m) => m.tier === options.tier) ?? WHISPER_MODELS[0]!);
    const modelPath = path.join(MODELS_DIR, modelMeta.filename);
    if (!fs.existsSync(modelPath)) {
      throw new Error(
        `Whisper model ${modelMeta.filename} is missing in models/. Download it first (${modelMeta.license}, ${modelMeta.source}).`,
      );
    }

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "firsttake-asr-"));
    const wavPath = path.join(tmpDir, "audio16k.wav");
    const outPrefix = path.join(tmpDir, "result");

    try {
      options.onProgress?.(5, "Normalizing and extracting 16 kHz audio…");
      await runCommandWithAbort(
        "ffmpeg",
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
          wavPath,
        ],
        options.signal,
      );

      // Compute exact WAV duration from header size (16kHz * 1ch * 2B = 32000 B/s + 44 B header).
      const wavStat = fs.statSync(wavPath);
      const audioDurationSec = Math.max(0.1, roundSec(Math.max(0, wavStat.size - 44) / 32000));

      const langMeta = LANGUAGE_OPTIONS.find((l) => l.id === options.language);
      const whisperLang = langMeta?.whisperCode ?? "auto";
      const threads = String(Math.max(1, Math.min(8, os.cpus().length)));

      const args = [
        "-m", modelPath,
        "-f", wavPath,
        "-l", whisperLang,
        "-mc", "0",
        "-t", threads,
        "-ojf",
        "-of", outPrefix,
        "-pp",
        "-np",
      ];
      if (options.customWords && options.customWords.length > 0) {
        args.push("--prompt", options.customWords.join(", "));
      }

      options.onProgress?.(15, `Running ${modelMeta.id} locally on CPU…`);
      const libDir = path.dirname(whisperBin);
      const env: NodeJS.ProcessEnv = {
        NODE_ENV: process.env.NODE_ENV || "production",
        PATH: process.env.PATH || "/usr/local/bin:/usr/bin:/bin",
        HOME: process.env.HOME || "/tmp",
        TMPDIR: process.env.TMPDIR || "/tmp",
        DYLD_LIBRARY_PATH: [libDir, process.env.DYLD_LIBRARY_PATH].filter(Boolean).join(":"),
        LD_LIBRARY_PATH: [libDir, process.env.LD_LIBRARY_PATH].filter(Boolean).join(":"),
      };

      await runCommandWithAbort(
        whisperBin,
        args,
        options.signal,
        (chunk) => {
          const m = /progress\s*=\s*(\d+)%/i.exec(chunk);
          if (m) {
            const pct = Math.min(96, 15 + Math.round(Number(m[1]) * 0.8));
            options.onProgress?.(pct, `Transcribing locally (${m[1]}%)…`);
          }
        },
        env,
      );

      const jsonPath = `${outPrefix}.json`;
      if (!fs.existsSync(jsonPath)) {
        throw new Error("whisper-cli did not produce a JSON transcript.");
      }
      const parsed = JSON.parse(fs.readFileSync(jsonPath, "utf8")) as WhisperJsonOutput;
      let words = sanitizeWhisperWords(parseWhisperWords(parsed));

      // Output Roman script for Hinglish & Tenglish (English words keep English spelling).
      if (options.language === "tenglish" || options.language === "hinglish") {
        words = words.map((w) => ({
          ...w,
          text: transliterateWordToRoman(w.text),
        }));
      }

      // Only apply dictionary when the user explicitly opts in (never leak global/other-user entries).
      const dict = options.applyDictionary ? (options.dictionary ?? {}) : {};
      words = applyCustomDictionary(words, dict);

      // Detect real acoustic pauses on the normalized audio in parallel-ready step.
      const acousticPauses = await detectAcousticPauses(wavPath, audioDurationSec, options.signal);

      const baseTranscript: Transcript = applyTranscriptHeuristics({
        version: 1,
        language: options.language,
        detectedLanguage: parsed.result?.language ?? null,
        customWords: options.customWords ?? [],
        modelId: modelMeta.id,
        modelTier: options.tier,
        elapsedMs: Date.now() - startTime,
        audioDurationSec,
        createdAtIso: new Date().toISOString(),
        words,
        pauses: [],
        repeats: [],
      });
      const transcript: Transcript = {
        ...baseTranscript,
        pauses: mergePauses(baseTranscript.pauses, acousticPauses),
      };

      options.onProgress?.(100, "Captions ready.");
      return transcript;
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  }
}
