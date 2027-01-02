"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { getSafeZoneInsets } from "@/lib/config/safe-zones";
import {
  computeCropBox,
  nudgeCropOffset,
  type AspectRatio,
  type Framing,
  type RotationDeg,
} from "@/lib/framing";

export interface CropPreviewProps {
  videoRef: RefObject<HTMLVideoElement | null>;
  /** Raw video dimensions (e.g., stream settings or decoded videoWidth/videoHeight). */
  sourceWidth: number;
  sourceHeight: number;
  /** Desired creator framing (ratio, normalized 0..1 offsets, total desired rotation). */
  framing: Framing;
  /**
   * Rotation already baked into the video stream/file's display matrix (e.g., MP4 tkhd).
   * Live getUserMedia streams pass 0; WebCodecs+Mediabunny playback passes the manifest's rotationDeg.
   */
  bakedRotationDeg?: RotationDeg;
  /** Lock dragging and arrow nudging during an active recording. */
  locked?: boolean;
  /** Mirror live preview horizontally (like a phone selfie camera). Never affects the recorded file. */
  mirror?: boolean;
  /** Optional platform UI safe-zone overlay (preview-only, never recorded). */
  showSafeZones?: boolean;
  /** Optional video URL for playback mode (omit for live srcObject preview). */
  src?: string;
  muted?: boolean;
  autoPlay?: boolean;
  onLoadedMetadata?: (el: HTMLVideoElement) => void;
  onTimeUpdate?: (el: HTMLVideoElement) => void;
  onEnded?: () => void;
  onFramingChange?: (next: Partial<Framing>) => void;
  /** Overlay elements positioned relative to the cropped viewport (e.g., REC badge, permission wall). */
  children?: ReactNode;
  className?: string;
}

const ASPECT_NUM: Record<AspectRatio, number> = {
  "9:16": 9 / 16,
  "16:9": 16 / 9,
  "1:1": 1,
  "4:5": 4 / 5,
};

function normalizeExtraRotation(desired: RotationDeg, baked: RotationDeg): RotationDeg {
  const diff = ((desired - baked) % 360 + 360) % 360;
  if (diff === 90 || diff === 180 || diff === 270) return diff;
  return 0;
}

export function CropPreview({
  videoRef,
  sourceWidth,
  sourceHeight,
  framing,
  bakedRotationDeg = 0,
  locked = false,
  mirror = false,
  showSafeZones = false,
  src,
  muted = false,
  autoPlay = false,
  onLoadedMetadata,
  onTimeUpdate,
  onEnded,
  onFramingChange,
  children,
  className = "",
}: CropPreviewProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [stageSize, setStageSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startOffsetX: number;
    startOffsetY: number;
  } | null>(null);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      setStageSize({ w: rect.width, h: rect.height });
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    if (src && videoRef.current && videoRef.current.srcObject !== null) {
      videoRef.current.srcObject = null;
    }
  }, [src, videoRef]);

  const extraRotationDeg = normalizeExtraRotation(framing.rotationDeg, bakedRotationDeg);
  const hasDims = sourceWidth > 0 && sourceHeight > 0;
  const safeSourceW = hasDims ? sourceWidth : 1280;
  const safeSourceH = hasDims ? sourceHeight : 720;
  const previewOffsetX = mirror ? 1 - framing.cropOffsetX : framing.cropOffsetX;

  const crop = useMemo(
    () =>
      computeCropBox(
        safeSourceW,
        safeSourceH,
        extraRotationDeg,
        framing.aspectRatio,
        previewOffsetX,
        framing.cropOffsetY,
      ),
    [
      extraRotationDeg,
      framing.aspectRatio,
      previewOffsetX,
      framing.cropOffsetY,
      safeSourceH,
      safeSourceW,
    ],
  );

  // Largest viewport matching chosen aspect ratio inside the measured stage box.
  const targetAspect = ASPECT_NUM[framing.aspectRatio];
  let frameW = 0;
  let frameH = 0;
  if (stageSize.w > 0 && stageSize.h > 0) {
    if (stageSize.w / stageSize.h > targetAspect) {
      frameH = Math.floor(stageSize.h);
      frameW = Math.floor(frameH * targetAspect);
    } else {
      frameW = Math.floor(stageSize.w);
      frameH = Math.floor(frameW / targetAspect);
    }
  }

  const scale = frameW > 0 && crop.width > 0 ? frameW / crop.width : 1;
  const cx = crop.x + crop.width / 2 - crop.effectiveWidth / 2;
  const cy = crop.y + crop.height / 2 - crop.effectiveHeight / 2;
  const tx = -cx * scale;
  const ty = -cy * scale;

  const canPanX = !locked && Boolean(onFramingChange) && crop.maxPanX > 0;
  const canPanY = !locked && Boolean(onFramingChange) && crop.maxPanY > 0;
  const canPan = canPanX || canPanY;

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!canPan || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startOffsetX: framing.cropOffsetX,
      startOffsetY: framing.cropOffsetY,
    };
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId || !onFramingChange || scale <= 0) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    const patch: Partial<Framing> = {};
    if (crop.maxPanX > 0) {
      const deltaX = -(dx / scale) / crop.maxPanX;
      patch.cropOffsetX = nudgeCropOffset(drag.startOffsetX, mirror ? -deltaX : deltaX);
    }
    if (crop.maxPanY > 0) {
      patch.cropOffsetY = nudgeCropOffset(drag.startOffsetY, -(dy / scale) / crop.maxPanY);
    }
    if (patch.cropOffsetX !== undefined || patch.cropOffsetY !== undefined) {
      onFramingChange(patch);
    }
  };

  const handlePointerEnd = (e: PointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId === e.pointerId) {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      dragRef.current = null;
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!canPan || !onFramingChange) return;
    const step = e.shiftKey ? 0.1 : 0.02;
    if (e.key === "ArrowLeft" && canPanX) {
      e.preventDefault();
      onFramingChange({ cropOffsetX: nudgeCropOffset(framing.cropOffsetX, mirror ? step : -step) });
    } else if (e.key === "ArrowRight" && canPanX) {
      e.preventDefault();
      onFramingChange({ cropOffsetX: nudgeCropOffset(framing.cropOffsetX, mirror ? -step : step) });
    } else if (e.key === "ArrowUp" && canPanY) {
      e.preventDefault();
      onFramingChange({ cropOffsetY: nudgeCropOffset(framing.cropOffsetY, -step) });
    } else if (e.key === "ArrowDown" && canPanY) {
      e.preventDefault();
      onFramingChange({ cropOffsetY: nudgeCropOffset(framing.cropOffsetY, step) });
    }
  };

  const safeZone = showSafeZones ? getSafeZoneInsets(framing.aspectRatio) : null;

  return (
    <div
      ref={stageRef}
      className={`flex h-full w-full items-center justify-center overflow-hidden ${className}`}
    >
      <div
        role={canPan ? "slider" : "region"}
        aria-label={
          canPan
            ? `${framing.aspectRatio} crop frame. Drag or use arrow keys to reposition.`
            : `${framing.aspectRatio} video frame`
        }
        aria-disabled={locked || undefined}
        aria-valuemin={canPan ? 0 : undefined}
        aria-valuemax={canPan ? 100 : undefined}
        aria-valuenow={
          canPan ? Math.round((canPanX ? framing.cropOffsetX : framing.cropOffsetY) * 100) : undefined
        }
        tabIndex={canPan ? 0 : undefined}
        data-crop-viewport="true"
        data-ratio={framing.aspectRatio}
        data-rotation={framing.rotationDeg}
        data-baked-rotation={bakedRotationDeg}
        data-extra-rotation={extraRotationDeg}
        data-crop-offset-x={framing.cropOffsetX}
        data-crop-offset-y={framing.cropOffsetY}
        data-crop-size={`${crop.width}x${crop.height}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onKeyDown={handleKeyDown}
        style={
          frameW > 0 && frameH > 0
            ? { width: `${frameW}px`, height: `${frameH}px` }
            : { aspectRatio: `${targetAspect}`, maxWidth: "100%", maxHeight: "100%", width: "100%" }
        }
        className={`relative overflow-hidden rounded border border-[var(--stage-line)] bg-black select-none ${
          canPan ? "cursor-grab active:cursor-grabbing" : "cursor-default"
        }`}
      >
        <video
          ref={videoRef}
          src={src}
          preload={src ? "metadata" : undefined}
          muted={muted}
          playsInline
          autoPlay={autoPlay}
          draggable={false}
          onLoadedMetadata={(e) => onLoadedMetadata?.(e.currentTarget)}
          onTimeUpdate={(e) => onTimeUpdate?.(e.currentTarget)}
          onEnded={() => onEnded?.()}
          style={
            frameW > 0
              ? {
                  position: "absolute",
                  left: "50%",
                  top: "50%",
                  width: `${safeSourceW * scale}px`,
                  height: `${safeSourceH * scale}px`,
                  maxWidth: "none",
                  maxHeight: "none",
                  transform: `translate(-50%, -50%) translate(${tx}px, ${ty}px)${mirror ? " scaleX(-1)" : ""} rotate(${extraRotationDeg}deg)`,
                  transformOrigin: "center center",
                }
              : {
                  width: "100%",
                  height: "100%",
                  objectFit: "cover",
                  objectPosition: crop.cssObjectPosition,
                  ...(mirror ? { transform: "scaleX(-1)" } : {}),
                }
          }
          className="pointer-events-none"
        />

        {safeZone && (
          <div
            aria-hidden="true"
            data-safe-zone-overlay="true"
            className="pointer-events-none absolute inset-0"
          >
            <div
              className="absolute border border-dashed border-[var(--stage-fg)]/80"
              style={{
                top: `${safeZone.top * 100}%`,
                right: `${safeZone.right * 100}%`,
                bottom: `${safeZone.bottom * 100}%`,
                left: `${safeZone.left * 100}%`,
                boxShadow: "0 0 0 9999px rgba(0, 0, 0, 0.34)",
              }}
            />
          </div>
        )}

        {children}
      </div>
    </div>
  );
}
