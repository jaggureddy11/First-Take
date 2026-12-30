import { create } from "zustand";
import {
  NOTES_LIMITS,
  NOTES_STORAGE_KEY,
  clampNumber,
  createDefaultNotesState,
  parseNotesState,
  type NotesPosition,
  type NotesState,
  type NotesTab,
} from "@/lib/schemas/notes";

const PERSIST_DEBOUNCE_MS = 250;

let persistTimer: ReturnType<typeof setTimeout> | null = null;
let pendingPersist = false;

function getStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

function createKeyPointId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `kp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function serializeNotesState(state: NotesState): NotesState {
  return {
    version: 1,
    activeTab: state.activeTab,
    keyPoints: state.keyPoints.map((item) => ({
      id: item.id,
      text: item.text,
      checked: item.checked,
    })),
    scriptText: state.scriptText,
    fontSizePx: state.fontSizePx,
    position: state.position,
    panelWidthPx: state.panelWidthPx,
    panelHeightPx: state.panelHeightPx,
    collapsed: state.collapsed,
    autoScrollEnabled: state.autoScrollEnabled,
    autoScrollPxPerSec: state.autoScrollPxPerSec,
  };
}

function writeStateNow(state: NotesState): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(NOTES_STORAGE_KEY, JSON.stringify(serializeNotesState(state)));
  } catch {
    // Ignore storage quota or restricted-mode errors so recording is never interrupted.
  }
}

function clearPendingTimer(): void {
  if (persistTimer !== null) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
}

function schedulePersist(): void {
  pendingPersist = true;
  if (!getStorage()) return;
  clearPendingTimer();
  persistTimer = setTimeout(() => {
    persistTimer = null;
    if (!pendingPersist) return;
    pendingPersist = false;
    writeStateNow(useNotesStore.getState());
  }, PERSIST_DEBOUNCE_MS);
}

export interface NotesStoreState extends NotesState {
  hydrated: boolean;
  setActiveTab: (tab: NotesTab) => void;
  addKeyPoint: (text: string) => void;
  updateKeyPointText: (id: string, text: string) => void;
  toggleKeyPoint: (id: string) => void;
  removeKeyPoint: (id: string) => void;
  setScriptText: (text: string) => void;
  setFontSizePx: (sizePx: number) => void;
  stepFontSize: (deltaPx: number) => void;
  setPosition: (position: NotesPosition) => void;
  setPanelWidthPx: (widthPx: number) => void;
  setPanelHeightPx: (heightPx: number) => void;
  toggleCollapsed: () => void;
  setAutoScrollEnabled: (enabled: boolean) => void;
  setAutoScrollPxPerSec: (pxPerSec: number) => void;
  hydrate: (next: NotesState) => void;
}

const initialNotes = createDefaultNotesState();

/**
 * Isolated Zustand store for the presenter notepad.
 * Kept separate from useSpikeStore so typing, checking points, or resizing notes
 * never re-renders the camera preview or active recorder.
 */
export const useNotesStore = create<NotesStoreState>((set) => ({
  ...initialNotes,
  hydrated: false,

  setActiveTab: (activeTab) => {
    set({ activeTab });
    schedulePersist();
  },

  addKeyPoint: (text) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    set((s) => ({
      keyPoints: [
        ...s.keyPoints,
        { id: createKeyPointId(), text: trimmed, checked: false },
      ],
    }));
    schedulePersist();
  },

  updateKeyPointText: (id, text) => {
    set((s) => ({
      keyPoints: s.keyPoints.map((item) =>
        item.id === id ? { ...item, text } : item,
      ),
    }));
    schedulePersist();
  },

  toggleKeyPoint: (id) => {
    set((s) => ({
      keyPoints: s.keyPoints.map((item) =>
        item.id === id ? { ...item, checked: !item.checked } : item,
      ),
    }));
    schedulePersist();
  },

  removeKeyPoint: (id) => {
    set((s) => ({
      keyPoints: s.keyPoints.filter((item) => item.id !== id),
    }));
    schedulePersist();
  },

  setScriptText: (scriptText) => {
    set({ scriptText });
    schedulePersist();
  },

  setFontSizePx: (sizePx) => {
    const clamped = Math.round(
      clampNumber(
        sizePx,
        NOTES_LIMITS.fontSizeMin,
        NOTES_LIMITS.fontSizeMax,
        NOTES_LIMITS.fontSizeDefault,
      ),
    );
    set({ fontSizePx: clamped });
    schedulePersist();
  },

  stepFontSize: (deltaPx) => {
    const safeDelta = Number.isFinite(deltaPx) ? deltaPx : 0;
    set((s) => ({
      fontSizePx: Math.round(
        clampNumber(
          s.fontSizePx + safeDelta,
          NOTES_LIMITS.fontSizeMin,
          NOTES_LIMITS.fontSizeMax,
          NOTES_LIMITS.fontSizeDefault,
        ),
      ),
    }));
    schedulePersist();
  },

  setPosition: (position) => {
    set({ position });
    schedulePersist();
  },

  setPanelWidthPx: (widthPx) => {
    const clamped = Math.round(
      clampNumber(
        widthPx,
        NOTES_LIMITS.panelWidthMin,
        NOTES_LIMITS.panelWidthMax,
        NOTES_LIMITS.panelWidthDefault,
      ),
    );
    set({ panelWidthPx: clamped });
    schedulePersist();
  },

  setPanelHeightPx: (heightPx) => {
    const clamped = Math.round(
      clampNumber(
        heightPx,
        NOTES_LIMITS.panelHeightMin,
        NOTES_LIMITS.panelHeightMax,
        NOTES_LIMITS.panelHeightDefault,
      ),
    );
    set({ panelHeightPx: clamped });
    schedulePersist();
  },

  toggleCollapsed: () => {
    set((s) => ({ collapsed: !s.collapsed }));
    schedulePersist();
  },

  setAutoScrollEnabled: (autoScrollEnabled) => {
    set({ autoScrollEnabled });
    schedulePersist();
  },

  setAutoScrollPxPerSec: (pxPerSec) => {
    const clamped = Math.round(
      clampNumber(
        pxPerSec,
        NOTES_LIMITS.autoScrollMin,
        NOTES_LIMITS.autoScrollMax,
        NOTES_LIMITS.autoScrollDefault,
      ),
    );
    set({ autoScrollPxPerSec: clamped });
    schedulePersist();
  },

  hydrate: (next) => {
    clearPendingTimer();
    pendingPersist = false;
    const safe = parseNotesState(next);
    set({ ...safe, hydrated: true });
  },
}));

export function flushPersistence(): void {
  clearPendingTimer();
  if (!pendingPersist) return;
  pendingPersist = false;
  writeStateNow(useNotesStore.getState());
}

export function hydrateFromStorage(): NotesState {
  const storage = getStorage();
  if (!storage) {
    const fallback = createDefaultNotesState();
    useNotesStore.getState().hydrate(fallback);
    return fallback;
  }

  let rawJson: string | null = null;
  try {
    rawJson = storage.getItem(NOTES_STORAGE_KEY);
  } catch {
    rawJson = null;
  }

  if (rawJson === null) {
    const fallback = createDefaultNotesState();
    useNotesStore.getState().hydrate(fallback);
    return fallback;
  }

  let parsedRaw: unknown = null;
  try {
    parsedRaw = JSON.parse(rawJson);
  } catch {
    parsedRaw = null;
  }

  const parsed = parseNotesState(parsedRaw);
  useNotesStore.getState().hydrate(parsed);
  return parsed;
}

export function attachPersistenceLifecycleListeners(): () => void {
  if (typeof window === "undefined") {
    return () => {};
  }
  const onFlush = () => {
    flushPersistence();
  };
  window.addEventListener("pagehide", onFlush);
  window.addEventListener("beforeunload", onFlush);
  return () => {
    window.removeEventListener("pagehide", onFlush);
    window.removeEventListener("beforeunload", onFlush);
  };
}
