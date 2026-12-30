"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import {
  NOTES_LIMITS,
  type NotesPosition,
  type NotesTab,
} from "@/lib/schemas/notes";
import {
  attachPersistenceLifecycleListeners,
  flushPersistence,
  hydrateFromStorage,
  useNotesStore,
} from "@/stores/notes-store";

export interface ScriptNotepadProps {
  className?: string;
}

const POSITION_OPTIONS: readonly { id: NotesPosition; label: string }[] = [
  { id: "left", label: "Left" },
  { id: "right", label: "Right" },
  { id: "top-center", label: "Top-centre" },
];

const TAB_OPTIONS: readonly { id: NotesTab; label: string }[] = [
  { id: "key-points", label: "Key points" },
  { id: "script", label: "Script" },
];

const RESIZE_STEP_PX = 16;
const RESIZE_STEP_LARGE_PX = 40;

const MANUAL_SCROLL_KEYS = new Set([
  "ArrowUp",
  "ArrowDown",
  "PageUp",
  "PageDown",
  "Home",
  "End",
  " ",
]);

export function ScriptNotepad({ className = "" }: ScriptNotepadProps) {
  const activeTab = useNotesStore((s) => s.activeTab);
  const keyPoints = useNotesStore((s) => s.keyPoints);
  const scriptText = useNotesStore((s) => s.scriptText);
  const fontSizePx = useNotesStore((s) => s.fontSizePx);
  const position = useNotesStore((s) => s.position);
  const panelWidthPx = useNotesStore((s) => s.panelWidthPx);
  const panelHeightPx = useNotesStore((s) => s.panelHeightPx);
  const collapsed = useNotesStore((s) => s.collapsed);
  const autoScrollEnabled = useNotesStore((s) => s.autoScrollEnabled);
  const autoScrollPxPerSec = useNotesStore((s) => s.autoScrollPxPerSec);

  const setActiveTab = useNotesStore((s) => s.setActiveTab);
  const addKeyPoint = useNotesStore((s) => s.addKeyPoint);
  const updateKeyPointText = useNotesStore((s) => s.updateKeyPointText);
  const toggleKeyPoint = useNotesStore((s) => s.toggleKeyPoint);
  const removeKeyPoint = useNotesStore((s) => s.removeKeyPoint);
  const setScriptText = useNotesStore((s) => s.setScriptText);
  const stepFontSize = useNotesStore((s) => s.stepFontSize);
  const setPosition = useNotesStore((s) => s.setPosition);
  const setPanelWidthPx = useNotesStore((s) => s.setPanelWidthPx);
  const setPanelHeightPx = useNotesStore((s) => s.setPanelHeightPx);
  const toggleCollapsed = useNotesStore((s) => s.toggleCollapsed);
  const setAutoScrollEnabled = useNotesStore((s) => s.setAutoScrollEnabled);
  const setAutoScrollPxPerSec = useNotesStore((s) => s.setAutoScrollPxPerSec);

  const [draftPoint, setDraftPoint] = useState("");
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);

  const keyPointsScrollRef = useRef<HTMLDivElement | null>(null);
  const scriptTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const draftInputRef = useRef<HTMLInputElement | null>(null);
  const tabRefs = useRef<Record<NotesTab, HTMLButtonElement | null>>({
    "key-points": null,
    script: null,
  });
  const resizeOriginRef = useRef<{
    pointerId: number;
    startCoord: number;
    startSize: number;
  } | null>(null);

  // Hydrate once on mount and flush pending writes on tab hide/close/unmount.
  useEffect(() => {
    hydrateFromStorage();
    const detach = attachPersistenceLifecycleListeners();
    return () => {
      detach();
      flushPersistence();
    };
  }, []);

  // Track reduced-motion preference so auto-scroll never animates against user settings.
  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mediaQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    setPrefersReducedMotion(mediaQuery.matches);
    const handleChange = (event: MediaQueryListEvent) => {
      setPrefersReducedMotion(event.matches);
    };
    mediaQuery.addEventListener("change", handleChange);
    return () => {
      mediaQuery.removeEventListener("change", handleChange);
    };
  }, []);

  // Auto-scroll loop using requestAnimationFrame with fractional pixel accumulation.
  useEffect(() => {
    if (!autoScrollEnabled || collapsed || prefersReducedMotion) return;

    let frameId = 0;
    let lastTimestamp = performance.now();
    let carryPx = 0;

    const tick = (now: number) => {
      const target =
        activeTab === "script" ? scriptTextareaRef.current : keyPointsScrollRef.current;

      if (!target) {
        frameId = requestAnimationFrame(tick);
        return;
      }

      const deltaSec = Math.min(0.1, Math.max(0, (now - lastTimestamp) / 1000));
      lastTimestamp = now;

      const maxScrollTop = target.scrollHeight - target.clientHeight;
      if (maxScrollTop <= 0 || target.scrollTop >= maxScrollTop - 1) {
        setAutoScrollEnabled(false);
        return;
      }

      carryPx += autoScrollPxPerSec * deltaSec;
      const wholePx = Math.trunc(carryPx);
      if (wholePx >= 1) {
        target.scrollTop = Math.min(maxScrollTop, target.scrollTop + wholePx);
        carryPx -= wholePx;
      }

      frameId = requestAnimationFrame(tick);
    };

    frameId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(frameId);
    };
  }, [
    activeTab,
    autoScrollEnabled,
    autoScrollPxPerSec,
    collapsed,
    prefersReducedMotion,
    setAutoScrollEnabled,
  ]);

  const pauseAutoScroll = useCallback(() => {
    if (autoScrollEnabled) {
      setAutoScrollEnabled(false);
    }
  }, [autoScrollEnabled, setAutoScrollEnabled]);

  const handlePanelKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      if ((!event.ctrlKey && !event.metaKey) || event.altKey) return;

      if (event.key === "+" || event.key === "=") {
        event.preventDefault();
        event.stopPropagation();
        stepFontSize(NOTES_LIMITS.fontSizeStep);
      } else if (event.key === "-" || event.key === "_" || event.key === "\u2212") {
        event.preventDefault();
        event.stopPropagation();
        stepFontSize(-NOTES_LIMITS.fontSizeStep);
      }
    },
    [stepFontSize],
  );

  const handleTabKeyDown = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
      if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
      event.preventDefault();
      const offset = event.key === "ArrowRight" ? 1 : -1;
      const nextIndex = (currentIndex + offset + TAB_OPTIONS.length) % TAB_OPTIONS.length;
      const nextTab = TAB_OPTIONS[nextIndex];
      if (!nextTab) return;
      setActiveTab(nextTab.id);
      tabRefs.current[nextTab.id]?.focus();
    },
    [setActiveTab],
  );

  const handleAddPointSubmit = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const trimmed = draftPoint.trim();
      if (!trimmed) return;
      addKeyPoint(trimmed);
      setDraftPoint("");
      draftInputRef.current?.focus();
    },
    [addKeyPoint, draftPoint],
  );

  const handleScrollKeyDown = useCallback(
    (event: KeyboardEvent<HTMLElement>) => {
      if (MANUAL_SCROLL_KEYS.has(event.key)) {
        pauseAutoScroll();
      }
    },
    [pauseAutoScroll],
  );

  const handleResizePointerDown = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      event.preventDefault();
      const isTopCenter = position === "top-center";
      resizeOriginRef.current = {
        pointerId: event.pointerId,
        startCoord: isTopCenter ? event.clientY : event.clientX,
        startSize: isTopCenter ? panelHeightPx : panelWidthPx,
      };
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    [panelHeightPx, panelWidthPx, position],
  );

  const handleResizePointerMove = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      const origin = resizeOriginRef.current;
      if (!origin || origin.pointerId !== event.pointerId) return;

      if (position === "top-center") {
        const deltaY = event.clientY - origin.startCoord;
        setPanelHeightPx(origin.startSize + deltaY);
      } else {
        const rawDeltaX = event.clientX - origin.startCoord;
        const deltaWidth = position === "right" ? -rawDeltaX : rawDeltaX;
        setPanelWidthPx(origin.startSize + deltaWidth);
      }
    },
    [position, setPanelHeightPx, setPanelWidthPx],
  );

  const handleResizePointerUp = useCallback((event: PointerEvent<HTMLDivElement>) => {
    const origin = resizeOriginRef.current;
    if (!origin || origin.pointerId !== event.pointerId) return;
    resizeOriginRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }, []);

  const handleResizeKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      const step = event.shiftKey ? RESIZE_STEP_LARGE_PX : RESIZE_STEP_PX;

      if (position === "top-center") {
        if (event.key === "ArrowDown") {
          event.preventDefault();
          setPanelHeightPx(panelHeightPx + step);
        } else if (event.key === "ArrowUp") {
          event.preventDefault();
          setPanelHeightPx(panelHeightPx - step);
        } else if (event.key === "Home") {
          event.preventDefault();
          setPanelHeightPx(NOTES_LIMITS.panelHeightMin);
        } else if (event.key === "End") {
          event.preventDefault();
          setPanelHeightPx(NOTES_LIMITS.panelHeightMax);
        }
        return;
      }

      const growKey = position === "right" ? "ArrowLeft" : "ArrowRight";
      const shrinkKey = position === "right" ? "ArrowRight" : "ArrowLeft";
      if (event.key === growKey) {
        event.preventDefault();
        setPanelWidthPx(panelWidthPx + step);
      } else if (event.key === shrinkKey) {
        event.preventDefault();
        setPanelWidthPx(panelWidthPx - step);
      } else if (event.key === "Home") {
        event.preventDefault();
        setPanelWidthPx(NOTES_LIMITS.panelWidthMin);
      } else if (event.key === "End") {
        event.preventDefault();
        setPanelWidthPx(NOTES_LIMITS.panelWidthMax);
      }
    },
    [panelHeightPx, panelWidthPx, position, setPanelHeightPx, setPanelWidthPx],
  );

  const isTopCenter = position === "top-center";
  const borderClass = isTopCenter
    ? "border-b"
    : position === "left"
      ? "border-r"
      : "border-l";

  const panelSizeStyle = isTopCenter
    ? { height: collapsed ? "auto" : `${panelHeightPx}px`, width: "100%" }
    : { width: collapsed ? "auto" : `${panelWidthPx}px` };

  const checkedCount = keyPoints.filter((point) => point.checked).length;

  return (
    <aside
      data-notes-panel="true"
      aria-label="Presenter notes"
      onKeyDown={handlePanelKeyDown}
      style={panelSizeStyle}
      className={`relative flex shrink-0 flex-col bg-[var(--stage-surface)] text-[var(--stage-fg)] border-[var(--stage-line)] ${borderClass} ${
        isTopCenter ? "w-full" : "h-full min-h-0"
      } ${className}`}
    >
      <div
        className={`flex min-h-0 flex-1 flex-col ${
          isTopCenter ? "mx-auto w-full max-w-[760px]" : "w-full"
        }`}
      >
        {/* Header bar */}
        <div className={`flex shrink-0 items-center justify-between gap-2 border-b border-[var(--stage-line)] px-3 ${isTopCenter ? "py-1" : "py-2"}`}>
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-sm font-medium tracking-tight text-[var(--stage-fg)] whitespace-nowrap">
              Notes
            </span>
            {!collapsed && isTopCenter && (
              <span className="truncate text-xs text-[var(--stage-muted)]">
                Top-centre keeps your eyes nearest the camera lens.
              </span>
            )}
            {!collapsed && !isTopCenter && activeTab === "key-points" && keyPoints.length > 0 && (
              <span className="text-xs text-[var(--stage-muted)] tabular-nums whitespace-nowrap">
                {checkedCount}/{keyPoints.length}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {!collapsed && (
              <div
                role="group"
                aria-label="Notes panel position"
                className="flex items-center rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] p-0.5"
              >
                {POSITION_OPTIONS.map((opt) => {
                  const isActive = position === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => setPosition(opt.id)}
                      className={`rounded-sm px-2 py-0.5 text-xs font-medium transition-colors whitespace-nowrap ${
                        isActive
                          ? "bg-[var(--stage-fg)] text-[var(--stage-bg)]"
                          : "text-[var(--stage-muted)] hover:text-[var(--stage-fg)]"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            )}

            <button
              type="button"
              aria-expanded={!collapsed}
              aria-controls="firsttake-notes-body"
              aria-label={collapsed ? "Expand notes panel" : "Collapse notes panel"}
              onClick={toggleCollapsed}
              className="flex items-center gap-1 rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] px-2 py-1 text-xs font-medium text-[var(--stage-fg)] hover:bg-[var(--stage-line)]"
            >
              <svg
                width="12"
                height="12"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.75"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                className={collapsed ? "rotate-180" : ""}
              >
                <path d="M4 10l4-4 4 4" />
              </svg>
              <span>{collapsed ? "Expand" : "Collapse"}</span>
            </button>
          </div>
        </div>

        {!collapsed && (
          <div id="firsttake-notes-body" className="flex min-h-0 flex-1 flex-col">
            {/* Tabs + zoom + auto-scroll controls */}
            <div className={`flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--stage-line)] px-3 ${isTopCenter ? "py-1" : "py-1.5"}`}>
              <div
                role="tablist"
                aria-label="Notes view"
                className="flex items-center gap-1"
              >
                {TAB_OPTIONS.map((tab, index) => {
                  const selected = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      ref={(node) => {
                        tabRefs.current[tab.id] = node;
                      }}
                      id={`notes-tab-${tab.id}`}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      aria-controls={`notes-tabpanel-${tab.id}`}
                      tabIndex={selected ? 0 : -1}
                      onClick={() => setActiveTab(tab.id)}
                      onKeyDown={(event) => handleTabKeyDown(event, index)}
                      className={`rounded px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                        selected
                          ? "bg-[var(--stage-fg)] text-[var(--stage-bg)]"
                          : "text-[var(--stage-muted)] hover:bg-[var(--stage-bg)] hover:text-[var(--stage-fg)]"
                      }`}
                    >
                      {tab.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* Text zoom controls */}
                <div
                  role="group"
                  aria-label="Notes text size"
                  className="flex items-center gap-1"
                >
                  <button
                    type="button"
                    aria-label="Decrease notes text size"
                    disabled={fontSizePx <= NOTES_LIMITS.fontSizeMin}
                    onClick={() => stepFontSize(-NOTES_LIMITS.fontSizeStep)}
                    className="rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] px-2 py-0.5 text-xs font-medium text-[var(--stage-fg)] hover:bg-[var(--stage-line)] disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    A−
                  </button>
                  <span
                    aria-live="polite"
                    className="min-w-[40px] text-center text-xs text-[var(--stage-muted)] tabular-nums"
                  >
                    {fontSizePx} px
                  </span>
                  <button
                    type="button"
                    aria-label="Increase notes text size"
                    disabled={fontSizePx >= NOTES_LIMITS.fontSizeMax}
                    onClick={() => stepFontSize(NOTES_LIMITS.fontSizeStep)}
                    className="rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] px-2 py-0.5 text-xs font-medium text-[var(--stage-fg)] hover:bg-[var(--stage-line)] disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    A+
                  </button>
                </div>

                {/* Auto-scroll toggle + speed */}
                <div className="flex items-center gap-1.5 border-l border-[var(--stage-line)] pl-2">
                  <button
                    type="button"
                    aria-pressed={autoScrollEnabled && !prefersReducedMotion}
                    disabled={prefersReducedMotion}
                    onClick={() => setAutoScrollEnabled(!autoScrollEnabled)}
                    className={`rounded border px-2 py-0.5 text-xs font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                      autoScrollEnabled && !prefersReducedMotion
                        ? "border-[var(--stage-fg)] bg-[var(--stage-fg)] text-[var(--stage-bg)]"
                        : "border-[var(--stage-line)] bg-[var(--stage-bg)] text-[var(--stage-fg)] hover:bg-[var(--stage-line)]"
                    }`}
                  >
                    {autoScrollEnabled && !prefersReducedMotion
                      ? "Auto-scroll on"
                      : "Auto-scroll"}
                  </button>

                  <label className="flex items-center gap-1.5 text-xs text-[var(--stage-muted)] whitespace-nowrap">
                    <span className="sr-only">Auto-scroll speed in pixels per second</span>
                    <input
                      type="range"
                      min={NOTES_LIMITS.autoScrollMin}
                      max={NOTES_LIMITS.autoScrollMax}
                      step={2}
                      value={autoScrollPxPerSec}
                      disabled={prefersReducedMotion}
                      onChange={(event) =>
                        setAutoScrollPxPerSec(Number(event.target.value))
                      }
                      className="h-1.5 w-16 cursor-pointer accent-[var(--stage-fg)] disabled:cursor-not-allowed disabled:opacity-40"
                    />
                    <span className="min-w-[44px] text-right tabular-nums">
                      {autoScrollPxPerSec} px/s
                    </span>
                  </label>
                </div>
              </div>
            </div>

            {prefersReducedMotion && (
              <p className="shrink-0 border-b border-[var(--stage-line)] bg-[var(--stage-bg)] px-3 py-1 text-xs text-[var(--stage-muted)]">
                Auto-scroll is turned off because reduced motion is enabled in your system settings.
              </p>
            )}

            {/* Tab panel: Key points */}
            {activeTab === "key-points" && (
              <div
                id="notes-tabpanel-key-points"
                role="tabpanel"
                aria-labelledby="notes-tab-key-points"
                className="flex min-h-0 flex-1 flex-col"
              >
                <div
                  ref={keyPointsScrollRef}
                  onWheel={pauseAutoScroll}
                  onTouchStart={pauseAutoScroll}
                  onPointerDown={(event) => {
                    if (event.target === event.currentTarget) {
                      pauseAutoScroll();
                    }
                  }}
                  onKeyDown={handleScrollKeyDown}
                  className="min-h-0 flex-1 overflow-y-auto px-3 py-2.5"
                >
                  {keyPoints.length === 0 ? (
                    <div className="rounded border border-dashed border-[var(--stage-line)] bg-[var(--stage-bg)] px-3 py-4 text-sm text-[var(--stage-muted)]">
                      No key points yet. Add short prompts below to tick off while you record.
                    </div>
                  ) : (
                    <ul className="flex flex-col gap-2">
                      {keyPoints.map((point) => (
                        <li
                          key={point.id}
                          className="flex items-start gap-2.5 rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] px-2.5 py-2"
                        >
                          <input
                            type="checkbox"
                            checked={point.checked}
                            onChange={() => toggleKeyPoint(point.id)}
                            aria-label={`Mark "${point.text || "key point"}" as covered`}
                            className="mt-1 h-4 w-4 shrink-0 cursor-pointer accent-[var(--stage-fg)]"
                          />
                          <input
                            type="text"
                            value={point.text}
                            onChange={(event) => {
                              pauseAutoScroll();
                              updateKeyPointText(point.id, event.target.value);
                            }}
                            aria-label="Edit key point"
                            style={{ fontSize: `${fontSizePx}px`, lineHeight: 1.4 }}
                            className={`min-w-0 flex-1 bg-transparent font-normal focus:outline-none ${
                              point.checked
                                ? "text-[var(--stage-muted)] line-through"
                                : "text-[var(--stage-fg)]"
                            }`}
                          />
                          <button
                            type="button"
                            aria-label={`Remove "${point.text || "key point"}"`}
                            onClick={() => removeKeyPoint(point.id)}
                            className="mt-0.5 shrink-0 rounded p-1 text-[var(--stage-muted)] hover:bg-[var(--stage-line)] hover:text-[var(--stage-fg)]"
                          >
                            <svg
                              width="14"
                              height="14"
                              viewBox="0 0 16 16"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="1.75"
                              strokeLinecap="round"
                              aria-hidden="true"
                            >
                              <path d="M4 4l8 8M12 4l-8 8" />
                            </svg>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <form
                  onSubmit={handleAddPointSubmit}
                  className="flex shrink-0 items-center gap-2 border-t border-[var(--stage-line)] px-3 py-2"
                >
                  <label htmlFor="firsttake-new-key-point" className="sr-only">
                    Add a key point
                  </label>
                  <input
                    id="firsttake-new-key-point"
                    ref={draftInputRef}
                    type="text"
                    value={draftPoint}
                    onChange={(event) => setDraftPoint(event.target.value)}
                    placeholder="Add a key point…"
                    className="min-w-0 flex-1 rounded border border-[var(--stage-line)] bg-[var(--stage-bg)] px-2.5 py-1.5 text-sm text-[var(--stage-fg)] placeholder:text-[var(--stage-muted)]"
                  />
                  <button
                    type="submit"
                    disabled={!draftPoint.trim()}
                    className="shrink-0 rounded border border-[var(--stage-line)] bg-[var(--stage-fg)] px-3 py-1.5 text-sm font-medium text-[var(--stage-bg)] disabled:cursor-not-allowed disabled:bg-[var(--stage-bg)] disabled:text-[var(--stage-muted)]"
                  >
                    Add
                  </button>
                </form>
              </div>
            )}

            {/* Tab panel: Script */}
            {activeTab === "script" && (
              <div
                id="notes-tabpanel-script"
                role="tabpanel"
                aria-labelledby="notes-tab-script"
                className="flex min-h-0 flex-1 flex-col"
              >
                <label htmlFor="firsttake-script-textarea" className="sr-only">
                  Script text
                </label>
                <textarea
                  id="firsttake-script-textarea"
                  ref={scriptTextareaRef}
                  value={scriptText}
                  onChange={(event) => {
                    pauseAutoScroll();
                    setScriptText(event.target.value);
                  }}
                  onWheel={pauseAutoScroll}
                  onTouchStart={pauseAutoScroll}
                  onPointerDown={pauseAutoScroll}
                  onKeyDown={handleScrollKeyDown}
                  placeholder="Write or paste your script here. It stays on this device and is never recorded."
                  style={{ fontSize: `${fontSizePx}px`, lineHeight: 1.55 }}
                  className="min-h-0 flex-1 resize-none overflow-y-auto bg-[var(--stage-bg)] px-4 py-3 text-[var(--stage-fg)] placeholder:text-[var(--stage-muted)] focus:outline-none"
                />
              </div>
            )}
          </div>
        )}
      </div>

      {/* Pointer + keyboard resize handle */}
      {!collapsed && (
        <div
          role="separator"
          tabIndex={0}
          aria-orientation={isTopCenter ? "horizontal" : "vertical"}
          aria-label={
            isTopCenter ? "Resize notes panel height" : "Resize notes panel width"
          }
          aria-valuemin={
            isTopCenter ? NOTES_LIMITS.panelHeightMin : NOTES_LIMITS.panelWidthMin
          }
          aria-valuemax={
            isTopCenter ? NOTES_LIMITS.panelHeightMax : NOTES_LIMITS.panelWidthMax
          }
          aria-valuenow={isTopCenter ? panelHeightPx : panelWidthPx}
          onPointerDown={handleResizePointerDown}
          onPointerMove={handleResizePointerMove}
          onPointerUp={handleResizePointerUp}
          onPointerCancel={handleResizePointerUp}
          onKeyDown={handleResizeKeyDown}
          className={
            isTopCenter
              ? "absolute inset-x-0 bottom-0 h-2 cursor-row-resize hover:bg-[var(--stage-line)] focus-visible:bg-[var(--stage-fg)]"
              : position === "left"
                ? "absolute inset-y-0 right-0 w-2 cursor-col-resize hover:bg-[var(--stage-line)] focus-visible:bg-[var(--stage-fg)]"
                : "absolute inset-y-0 left-0 w-2 cursor-col-resize hover:bg-[var(--stage-line)] focus-visible:bg-[var(--stage-fg)]"
          }
        />
      )}
    </aside>
  );
}
