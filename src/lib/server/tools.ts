import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { MODELS_DIR } from "@/lib/server/project-store";

const execFileAsync = promisify(execFile);

export interface ModelStatus {
  id: string;
  tier: "draft" | "accurate" | "hinglish";
  filename: string;
  sizeBytes: number | null;
  present: boolean;
  license: string;
  source: string;
}

export interface LocalToolsStatus {
  ffmpeg: { available: boolean; version: string | null };
  whisperCli: { available: boolean; path: string | null };
  ollama: { available: boolean; running: boolean; models: string[]; url: string };
  sarvam: { configured: boolean; sttModel: string; chatModel: string };
  chrome: { available: boolean; path: string | null };
  models: ModelStatus[];
  gpuMetrics: "not measured";
}

export const WHISPER_MODELS: ReadonlyArray<Omit<ModelStatus, "sizeBytes" | "present">> = [
  {
    id: "ggml-base",
    tier: "draft",
    filename: "ggml-base.bin",
    license: "MIT",
    source: "https://huggingface.co/ggerganov/whisper.cpp",
  },
  {
    id: "ggml-large-v3-turbo-q5_0",
    tier: "accurate",
    filename: "ggml-large-v3-turbo-q5_0.bin",
    license: "MIT",
    source: "https://huggingface.co/ggerganov/whisper.cpp",
  },
  {
    id: "ggml-hindi2hinglish-apex-q5_1",
    tier: "hinglish",
    filename: "ggml-hindi2hinglish-apex-q5_1.bin",
    license: "Apache-2.0",
    source: "https://huggingface.co/voquill/whisper-hindi2hinglish-apex-ggml (from Oriserve/Whisper-Hindi2Hinglish-Apex)",
  },
];

export const OLLAMA_URL = process.env.OLLAMA_BASE_URL || "http://127.0.0.1:11434";
export const OLLAMA_DEFAULT_MODEL = process.env.OLLAMA_MODEL || "qwen3:4b";

export function findChromeExecutable(): string | null {
  const candidates = [
    process.env.CHROME_PATH,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ].filter((c): c is string => Boolean(c));
  return candidates.find((p) => fs.existsSync(p)) ?? null;
}

export async function findExecutable(names: string[]): Promise<string | null> {
  const localBin = path.resolve(process.cwd(), "bin");
  for (const name of names) {
    const localCandidate = path.join(localBin, name);
    if (fs.existsSync(localCandidate)) return localCandidate;
  }
  for (const name of names) {
    try {
      const { stdout } = await execFileAsync("which", [name]);
      const found = stdout.trim();
      if (found) return found;
    } catch {
      // Try next candidate
    }
  }
  const extraPaths = ["/usr/local/bin", "/opt/homebrew/bin"];
  for (const dir of extraPaths) {
    for (const name of names) {
      const p = path.join(dir, name);
      if (fs.existsSync(p)) return p;
    }
  }
  return null;
}

export async function getLocalToolsStatus(): Promise<LocalToolsStatus> {
  let ffmpegAvailable = false;
  let ffmpegVersion: string | null = null;
  try {
    const { stdout } = await execFileAsync("ffmpeg", ["-version"]);
    ffmpegAvailable = true;
    ffmpegVersion = stdout.split("\n")[0]?.trim() ?? null;
  } catch {
    ffmpegAvailable = false;
  }

  const whisperPath = await findExecutable(["whisper-cli", "whisper-cpp", "main"]);
  const ollamaPath = await findExecutable(["ollama"]);

  let ollamaRunning = false;
  let ollamaModels: string[] = [];
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 1200);
    const res = await fetch(`${OLLAMA_URL}/api/tags`, { signal: ctrl.signal });
    clearTimeout(timer);
    if (res.ok) {
      ollamaRunning = true;
      const body = (await res.json()) as { models?: Array<{ name?: string }> };
      ollamaModels = (body.models ?? []).map((m) => m.name || "").filter(Boolean);
    }
  } catch {
    ollamaRunning = false;
  }

  const models: ModelStatus[] = WHISPER_MODELS.map((m) => {
    const p = path.join(MODELS_DIR, m.filename);
    const present = fs.existsSync(p);
    return {
      ...m,
      present,
      sizeBytes: present ? fs.statSync(p).size : null,
    };
  });

  const chromePath = findChromeExecutable();

  return {
    ffmpeg: { available: ffmpegAvailable, version: ffmpegVersion },
    whisperCli: { available: Boolean(whisperPath), path: whisperPath },
    ollama: {
      available: Boolean(ollamaPath) || ollamaRunning,
      running: ollamaRunning,
      models: ollamaModels,
      url: OLLAMA_URL,
    },
    sarvam: {
      configured: Boolean(process.env.SARVAM_API_KEY?.trim()),
      sttModel: "saaras:v4",
      chatModel: process.env.SARVAM_CHAT_MODEL || "sarvam-105b-conversations",
    },
    chrome: { available: Boolean(chromePath), path: chromePath },
    models,
    gpuMetrics: "not measured",
  };
}
