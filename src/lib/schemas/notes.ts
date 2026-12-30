import { z } from "zod";

export const NOTES_STORAGE_KEY = "firsttake:notes:v1";

export const NOTES_LIMITS = {
  fontSizeMin: 16,
  fontSizeMax: 48,
  fontSizeStep: 2,
  fontSizeDefault: 20,
  panelWidthMin: 280,
  panelWidthMax: 520,
  panelWidthDefault: 340,
  panelHeightMin: 140,
  panelHeightMax: 320,
  panelHeightDefault: 190,
  autoScrollMin: 10,
  autoScrollMax: 120,
  autoScrollDefault: 32,
} as const;

export const NotesTabSchema = z.enum(["key-points", "script"]);
export type NotesTab = z.infer<typeof NotesTabSchema>;

export const NotesPositionSchema = z.enum(["left", "right", "top-center"]);
export type NotesPosition = z.infer<typeof NotesPositionSchema>;

export const KeyPointSchema = z.object({
  id: z.string().min(1),
  text: z.string(),
  checked: z.boolean(),
});
export type KeyPoint = z.infer<typeof KeyPointSchema>;

export const NotesStateSchema = z.object({
  version: z.literal(1),
  activeTab: NotesTabSchema,
  keyPoints: z.array(KeyPointSchema),
  scriptText: z.string(),
  fontSizePx: z.number().min(NOTES_LIMITS.fontSizeMin).max(NOTES_LIMITS.fontSizeMax),
  position: NotesPositionSchema,
  panelWidthPx: z.number().min(NOTES_LIMITS.panelWidthMin).max(NOTES_LIMITS.panelWidthMax),
  panelHeightPx: z.number().min(NOTES_LIMITS.panelHeightMin).max(NOTES_LIMITS.panelHeightMax),
  collapsed: z.boolean(),
  autoScrollEnabled: z.boolean(),
  autoScrollPxPerSec: z
    .number()
    .min(NOTES_LIMITS.autoScrollMin)
    .max(NOTES_LIMITS.autoScrollMax),
});
export type NotesState = z.infer<typeof NotesStateSchema>;

export const DEFAULT_NOTES_STATE: NotesState = {
  version: 1,
  activeTab: "key-points",
  keyPoints: [],
  scriptText: "",
  fontSizePx: NOTES_LIMITS.fontSizeDefault,
  position: "right",
  panelWidthPx: NOTES_LIMITS.panelWidthDefault,
  panelHeightPx: NOTES_LIMITS.panelHeightDefault,
  collapsed: false,
  autoScrollEnabled: false,
  autoScrollPxPerSec: NOTES_LIMITS.autoScrollDefault,
};

export function createDefaultNotesState(): NotesState {
  return {
    ...DEFAULT_NOTES_STATE,
    keyPoints: [],
  };
}

export function clampNumber(
  value: number,
  min: number,
  max: number,
  fallback: number,
): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function clampRounded(
  raw: unknown,
  min: number,
  max: number,
  fallback: number,
): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    return fallback;
  }
  return Math.round(clampNumber(raw, min, max, fallback));
}

export function parseNotesState(raw: unknown): NotesState {
  const direct = NotesStateSchema.safeParse(raw);
  if (direct.success) {
    return {
      ...direct.data,
      keyPoints: direct.data.keyPoints.map((item) => ({ ...item })),
    };
  }

  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return createDefaultNotesState();
  }

  const record = raw as Record<string, unknown>;
  if (record.version !== undefined && record.version !== 1) {
    return createDefaultNotesState();
  }

  const activeTabResult = NotesTabSchema.safeParse(record.activeTab);
  const positionResult = NotesPositionSchema.safeParse(record.position);

  const keyPoints: KeyPoint[] = [];
  if (Array.isArray(record.keyPoints)) {
    for (const entry of record.keyPoints) {
      const parsedEntry = KeyPointSchema.safeParse(entry);
      if (parsedEntry.success) {
        keyPoints.push(parsedEntry.data);
      }
    }
  }

  const candidate: NotesState = {
    version: 1,
    activeTab: activeTabResult.success ? activeTabResult.data : DEFAULT_NOTES_STATE.activeTab,
    keyPoints,
    scriptText: typeof record.scriptText === "string" ? record.scriptText : "",
    fontSizePx: clampRounded(
      record.fontSizePx,
      NOTES_LIMITS.fontSizeMin,
      NOTES_LIMITS.fontSizeMax,
      NOTES_LIMITS.fontSizeDefault,
    ),
    position: positionResult.success ? positionResult.data : DEFAULT_NOTES_STATE.position,
    panelWidthPx: clampRounded(
      record.panelWidthPx,
      NOTES_LIMITS.panelWidthMin,
      NOTES_LIMITS.panelWidthMax,
      NOTES_LIMITS.panelWidthDefault,
    ),
    panelHeightPx: clampRounded(
      record.panelHeightPx,
      NOTES_LIMITS.panelHeightMin,
      NOTES_LIMITS.panelHeightMax,
      NOTES_LIMITS.panelHeightDefault,
    ),
    collapsed: typeof record.collapsed === "boolean" ? record.collapsed : false,
    autoScrollEnabled:
      typeof record.autoScrollEnabled === "boolean" ? record.autoScrollEnabled : false,
    autoScrollPxPerSec: clampRounded(
      record.autoScrollPxPerSec,
      NOTES_LIMITS.autoScrollMin,
      NOTES_LIMITS.autoScrollMax,
      NOTES_LIMITS.autoScrollDefault,
    ),
  };

  const validated = NotesStateSchema.safeParse(candidate);
  return validated.success ? validated.data : createDefaultNotesState();
}
