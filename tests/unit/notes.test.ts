import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_NOTES_STATE,
  NOTES_LIMITS,
  NOTES_STORAGE_KEY,
  NotesStateSchema,
  createDefaultNotesState,
  parseNotesState,
  type NotesState,
} from "@/lib/schemas/notes";
import {
  flushPersistence,
  hydrateFromStorage,
  serializeNotesState,
  useNotesStore,
} from "@/stores/notes-store";

describe("notes schema and parseNotesState", () => {
  it("uses the expected storage key and a valid default state", () => {
    expect(NOTES_STORAGE_KEY).toBe("firsttake:notes:v1");
    expect(NotesStateSchema.safeParse(DEFAULT_NOTES_STATE).success).toBe(true);
  });

  it("parses a valid full state unchanged", () => {
    const valid: NotesState = {
      version: 1,
      activeTab: "script",
      keyPoints: [
        { id: "p1", text: "Open with the hook", checked: true },
        { id: "p2", text: "Show the live demo", checked: false },
      ],
      scriptText: "Hello everyone, today we are building something simple.",
      fontSizePx: 26,
      position: "top-center",
      panelWidthPx: 410,
      panelHeightPx: 220,
      collapsed: true,
      autoScrollEnabled: true,
      autoScrollPxPerSec: 48,
    };

    expect(parseNotesState(valid)).toEqual(valid);
  });

  it("falls back to a fresh default on missing, corrupt, or unsupported-version data", () => {
    const corruptInputs: unknown[] = [
      undefined,
      null,
      "corrupt",
      42,
      true,
      [],
      { version: 2, scriptText: "future version" },
    ];

    for (const input of corruptInputs) {
      const parsed = parseNotesState(input);
      expect(parsed).toEqual(DEFAULT_NOTES_STATE);
      parsed.keyPoints.push({ id: "temp", text: "mutate check", checked: false });
      expect(DEFAULT_NOTES_STATE.keyPoints).toEqual([]);
    }
  });

  it("clamps out-of-range numeric fields safely", () => {
    const low = parseNotesState({
      version: 1,
      fontSizePx: 4,
      panelWidthPx: 100,
      panelHeightPx: 40,
      autoScrollPxPerSec: 1,
    });
    expect(low.fontSizePx).toBe(NOTES_LIMITS.fontSizeMin);
    expect(low.panelWidthPx).toBe(NOTES_LIMITS.panelWidthMin);
    expect(low.panelHeightPx).toBe(NOTES_LIMITS.panelHeightMin);
    expect(low.autoScrollPxPerSec).toBe(NOTES_LIMITS.autoScrollMin);

    const high = parseNotesState({
      version: 1,
      fontSizePx: 120,
      panelWidthPx: 980,
      panelHeightPx: 800,
      autoScrollPxPerSec: 500,
    });
    expect(high.fontSizePx).toBe(NOTES_LIMITS.fontSizeMax);
    expect(high.panelWidthPx).toBe(NOTES_LIMITS.panelWidthMax);
    expect(high.panelHeightPx).toBe(NOTES_LIMITS.panelHeightMax);
    expect(high.autoScrollPxPerSec).toBe(NOTES_LIMITS.autoScrollMax);

    const nonFinite = parseNotesState({
      version: 1,
      fontSizePx: Number.NaN,
      panelWidthPx: Number.POSITIVE_INFINITY,
      panelHeightPx: Number.NEGATIVE_INFINITY,
      autoScrollPxPerSec: "fast",
    });
    expect(nonFinite.fontSizePx).toBe(NOTES_LIMITS.fontSizeDefault);
    expect(nonFinite.panelWidthPx).toBe(NOTES_LIMITS.panelWidthDefault);
    expect(nonFinite.panelHeightPx).toBe(NOTES_LIMITS.panelHeightDefault);
    expect(nonFinite.autoScrollPxPerSec).toBe(NOTES_LIMITS.autoScrollDefault);
  });

  it("drops corrupt key points and recovers valid fields", () => {
    const recovered = parseNotesState({
      version: 1,
      activeTab: "invalid-tab",
      position: "bottom",
      collapsed: "yes",
      scriptText: "Keep this script",
      keyPoints: [
        { id: "ok-1", text: "Valid point", checked: false },
        { id: "", text: "Missing id", checked: false },
        { text: "No id field", checked: true },
        null,
      ],
    });

    expect(recovered.activeTab).toBe("key-points");
    expect(recovered.position).toBe("right");
    expect(recovered.collapsed).toBe(false);
    expect(recovered.scriptText).toBe("Keep this script");
    expect(recovered.keyPoints).toEqual([
      { id: "ok-1", text: "Valid point", checked: false },
    ]);
  });
});

describe("useNotesStore", () => {
  beforeEach(() => {
    useNotesStore.getState().hydrate(createDefaultNotesState());
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("handles key point CRUD, script edits, and collapsed toggle", () => {
    const store = useNotesStore.getState();

    store.addKeyPoint("   ");
    expect(useNotesStore.getState().keyPoints).toHaveLength(0);

    store.addKeyPoint("Intro");
    const first = useNotesStore.getState().keyPoints[0];
    expect(first).toBeDefined();
    if (!first) return;

    store.updateKeyPointText(first.id, "Intro hook");
    store.toggleKeyPoint(first.id);
    expect(useNotesStore.getState().keyPoints[0]).toMatchObject({
      id: first.id,
      text: "Intro hook",
      checked: true,
    });

    store.removeKeyPoint(first.id);
    expect(useNotesStore.getState().keyPoints).toHaveLength(0);

    store.setActiveTab("script");
    store.setScriptText("First line of my take.");
    store.toggleCollapsed();

    const state = useNotesStore.getState();
    expect(state.activeTab).toBe("script");
    expect(state.scriptText).toBe("First line of my take.");
    expect(state.collapsed).toBe(true);
  });

  it("clamps zoom, panel dimensions, and auto-scroll speed", () => {
    const store = useNotesStore.getState();

    store.setFontSizePx(10);
    expect(useNotesStore.getState().fontSizePx).toBe(NOTES_LIMITS.fontSizeMin);
    store.stepFontSize(100);
    expect(useNotesStore.getState().fontSizePx).toBe(NOTES_LIMITS.fontSizeMax);
    store.stepFontSize(-4);
    expect(useNotesStore.getState().fontSizePx).toBe(NOTES_LIMITS.fontSizeMax - 4);

    store.setPanelWidthPx(100);
    expect(useNotesStore.getState().panelWidthPx).toBe(NOTES_LIMITS.panelWidthMin);
    store.setPanelWidthPx(900);
    expect(useNotesStore.getState().panelWidthPx).toBe(NOTES_LIMITS.panelWidthMax);

    store.setPanelHeightPx(50);
    expect(useNotesStore.getState().panelHeightPx).toBe(NOTES_LIMITS.panelHeightMin);
    store.setPanelHeightPx(700);
    expect(useNotesStore.getState().panelHeightPx).toBe(NOTES_LIMITS.panelHeightMax);

    store.setAutoScrollPxPerSec(2);
    expect(useNotesStore.getState().autoScrollPxPerSec).toBe(NOTES_LIMITS.autoScrollMin);
    store.setAutoScrollPxPerSec(400);
    expect(useNotesStore.getState().autoScrollPxPerSec).toBe(NOTES_LIMITS.autoScrollMax);

    store.setAutoScrollEnabled(true);
    store.setPosition("top-center");
    expect(useNotesStore.getState().autoScrollEnabled).toBe(true);
    expect(useNotesStore.getState().position).toBe("top-center");
  });

  it("serializes only persisted NotesState fields", () => {
    const serialized = serializeNotesState(useNotesStore.getState());
    expect(Object.keys(serialized).sort()).toEqual(
      Object.keys(DEFAULT_NOTES_STATE).sort(),
    );
    expect("hydrated" in serialized).toBe(false);
    expect("setScriptText" in serialized).toBe(false);
  });

  it("hydrates safely when window is unavailable", () => {
    const hydrated = hydrateFromStorage();
    expect(hydrated).toEqual(DEFAULT_NOTES_STATE);
    expect(useNotesStore.getState().hydrated).toBe(true);
  });

  it("debounces persistence and supports synchronous flushPersistence", () => {
    vi.useFakeTimers();
    const storageMap = new Map<string, string>();
    const fakeStorage = {
      getItem: (key: string) => storageMap.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storageMap.set(key, value);
      },
      removeItem: (key: string) => {
        storageMap.delete(key);
      },
      clear: () => {
        storageMap.clear();
      },
      key: (index: number) => Array.from(storageMap.keys())[index] ?? null,
      get length() {
        return storageMap.size;
      },
    };
    vi.stubGlobal("window", { localStorage: fakeStorage });

    useNotesStore.getState().setScriptText("First draft");
    expect(storageMap.has(NOTES_STORAGE_KEY)).toBe(false);

    vi.advanceTimersByTime(249);
    expect(storageMap.has(NOTES_STORAGE_KEY)).toBe(false);

    vi.advanceTimersByTime(1);
    const saved = storageMap.get(NOTES_STORAGE_KEY);
    expect(saved).toBeDefined();
    expect(parseNotesState(JSON.parse(saved ?? "null")).scriptText).toBe("First draft");

    useNotesStore.getState().setScriptText("Flushed draft");
    flushPersistence();
    const flushed = storageMap.get(NOTES_STORAGE_KEY);
    expect(flushed).toBeDefined();
    expect(parseNotesState(JSON.parse(flushed ?? "null")).scriptText).toBe("Flushed draft");

    useNotesStore.getState().hydrate(createDefaultNotesState());
    const rehydrated = hydrateFromStorage();
    expect(rehydrated.scriptText).toBe("Flushed draft");
  });
});
