import type { CaptionLanguage, Transcript } from "@/lib/schemas/transcript";

export type TranscriberTier = "draft" | "accurate";

export interface TranscribeOptions {
  audioPath: string;
  language: CaptionLanguage;
  tier: TranscriberTier;
  customWords?: string[];
  applyDictionary?: boolean;
  dictionary?: Record<string, string>;
  signal?: AbortSignal;
  onProgress?: (percent: number, message: string) => void;
  onChunkBilled?: (seconds: number) => void;
}

export interface Transcriber {
  readonly id: string;
  transcribe(options: TranscribeOptions): Promise<Transcript>;
}
