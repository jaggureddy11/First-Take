import { create } from "zustand";
import type {
  CaptureCapabilities,
  PipelineId,
  RecordingSessionManifest,
} from "@/lib/schemas/recording";
import type {
  RecoverableSessionSummary,
  StorageBudget,
} from "@/lib/providers/storage";
import type { AvcProfileId, LiveTelemetry } from "@/lib/capture/types";

export type AppPhase =
  | "loading"
  | "ready"
  | "permission-denied"
  | "unsupported"
  | "recording"
  | "finalizing"
  | "error";

export type TakeMode = "free" | "dry-run-60s" | "soak-600s";

export interface TelemetrySample {
  elapsedSec: number;
  flushedBytes: number;
  flushedFragments: number;
  droppedFrames: number;
  usedHeapBytes: number | null;
}

interface SpikeState {
  phase: AppPhase;
  statusMessage: string | null;
  errorMessage: string | null;
  capabilities: CaptureCapabilities | null;
  budget: StorageBudget | null;
  pipeline: PipelineId;
  avcProfile: AvcProfileId;
  takeMode: TakeMode;
  videoDevices: MediaDeviceInfo[];
  audioDevices: MediaDeviceInfo[];
  selectedVideoId: string;
  selectedAudioId: string;
  actualSettings: {
    width: number;
    height: number;
    frameRate: number;
    sampleRate: number | null;
    channels: number | null;
    videoLabel: string;
    audioLabel: string;
  } | null;
  telemetry: LiveTelemetry | null;
  samples: TelemetrySample[];
  sessions: RecoverableSessionSummary[];
  lastFinalized: RecordingSessionManifest | null;
  playbackUrl: string | null;
  playbackLabel: string | null;

  setPhase: (phase: AppPhase, statusMessage?: string | null) => void;
  setError: (message: string) => void;
  setCapabilities: (caps: CaptureCapabilities) => void;
  setBudget: (budget: StorageBudget) => void;
  setPipeline: (pipeline: PipelineId) => void;
  setAvcProfile: (profile: AvcProfileId) => void;
  setTakeMode: (mode: TakeMode) => void;
  setDevices: (video: MediaDeviceInfo[], audio: MediaDeviceInfo[]) => void;
  setSelectedVideoId: (id: string) => void;
  setSelectedAudioId: (id: string) => void;
  setActualSettings: (settings: SpikeState["actualSettings"]) => void;
  setTelemetry: (t: LiveTelemetry | null) => void;
  appendSample: (sample: TelemetrySample) => void;
  clearSamples: () => void;
  setSessions: (sessions: RecoverableSessionSummary[]) => void;
  setLastFinalized: (manifest: RecordingSessionManifest | null) => void;
  setPlayback: (url: string | null, label?: string | null) => void;
}

export const useSpikeStore = create<SpikeState>((set, get) => ({
  phase: "loading",
  statusMessage: "Checking browser support and camera access…",
  errorMessage: null,
  capabilities: null,
  budget: null,
  pipeline: "webcodecs-mediabunny",
  avcProfile: "high",
  takeMode: "dry-run-60s",
  videoDevices: [],
  audioDevices: [],
  selectedVideoId: "",
  selectedAudioId: "",
  actualSettings: null,
  telemetry: null,
  samples: [],
  sessions: [],
  lastFinalized: null,
  playbackUrl: null,
  playbackLabel: null,

  setPhase: (phase, statusMessage = null) =>
    set({ phase, statusMessage, errorMessage: phase === "error" ? get().errorMessage : null }),
  setError: (errorMessage) => set({ phase: "error", errorMessage }),
  setCapabilities: (capabilities) =>
    set({ capabilities, pipeline: capabilities.recommendedPipeline }),
  setBudget: (budget) => set({ budget }),
  setPipeline: (pipeline) => set({ pipeline }),
  setAvcProfile: (avcProfile) => set({ avcProfile }),
  setTakeMode: (takeMode) => set({ takeMode }),
  setDevices: (videoDevices, audioDevices) => set({ videoDevices, audioDevices }),
  setSelectedVideoId: (selectedVideoId) => set({ selectedVideoId }),
  setSelectedAudioId: (selectedAudioId) => set({ selectedAudioId }),
  setActualSettings: (actualSettings) => set({ actualSettings }),
  setTelemetry: (telemetry) => set({ telemetry }),
  appendSample: (sample) => set((s) => ({ samples: [...s.samples, sample] })),
  clearSamples: () => set({ samples: [] }),
  setSessions: (sessions) => set({ sessions }),
  setLastFinalized: (lastFinalized) => set({ lastFinalized }),
  setPlayback: (playbackUrl, playbackLabel = null) => {
    const prev = get().playbackUrl;
    if (prev && prev !== playbackUrl) {
      URL.revokeObjectURL(prev);
    }
    set({ playbackUrl, playbackLabel });
  },
}));
