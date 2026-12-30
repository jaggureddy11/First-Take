import type { AspectRatio } from "@/lib/framing";
import type { BrandKit } from "@/lib/schemas/brand";
import type { Edl } from "@/lib/schemas/edl";
import type { ExportRecord } from "@/lib/schemas/project";
import type { Transcript } from "@/lib/schemas/transcript";

export interface RenderExportInput {
  projectId: string;
  sourcePath: string;
  outputDir: string;
  ratio: AspectRatio;
  cropOffsetX: number;
  cropOffsetY: number;
  sourceRotationDeg: 0 | 90 | 180 | 270;
  edl: Edl;
  transcript: Transcript | null;
  brand: BrandKit;
  burnCaptions: boolean;
  normalizeLoudness: boolean;
  thumbnailTimeSec: number | null;
  thumbnailTitle: string | null;
  musicPath: string | null;
  signal?: AbortSignal;
  onProgress?: (percent: number, stage: string) => void;
}

export interface Renderer {
  readonly id: string;
  render(input: RenderExportInput): Promise<ExportRecord>;
}
