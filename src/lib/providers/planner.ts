import type { Edl, EdlIntensity } from "@/lib/schemas/edl";
import type { ProjectFormat } from "@/lib/schemas/project";
import type { Transcript } from "@/lib/schemas/transcript";

export interface PlanOutlineInput {
  topic: string;
  format: ProjectFormat;
  existingScript?: string;
  signal?: AbortSignal;
}

export interface PlanOutlineOutput {
  outline: string[];
  hooks: string[];
  ctaSuggestion: string;
  modelId: string;
  elapsedMs: number;
}

export interface EditPlanInput {
  transcript: Transcript;
  currentEdl: Edl;
  format: ProjectFormat;
  intensity: EdlIntensity;
  command?: string;
  signal?: AbortSignal;
}

export interface EditPlanOutput {
  edl: Edl;
  summary: string;
  rejectedCount: number;
  rejectedReasons: string[];
  modelId: string;
  elapsedMs: number;
}

export interface Planner {
  readonly id: string;
  generateOutline(input: PlanOutlineInput): Promise<PlanOutlineOutput>;
  proposeEditPlan(input: EditPlanInput): Promise<EditPlanOutput>;
}
