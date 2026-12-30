"use client";

import { useMemo } from "react";
import {
  buildOverlayMarkup,
  getCompositionStyles,
  type OverlayRenderInput,
} from "@/lib/composition/templates";

export interface CompositionOverlayProps extends OverlayRenderInput {
  /** Displayed pixel width of the preview container (scales the logical canvas accurately). */
  displayWidth: number;
  displayHeight: number;
}

const SHARED_CSS = getCompositionStyles();

/**
 * Live preview overlay rendering the exact same HTML/CSS/SVG markup
 * used by headless Chrome export compositing.
 */
export function CompositionOverlay({
  displayWidth,
  displayHeight,
  timeSec,
  totalDurationSec,
  width,
  height,
  ratio,
  brand,
  captionStyle,
  burnCaptions,
  cues,
  resolvedEvents,
  youtubeEndScreenSec,
  assetBaseUrl,
  logoDataUrl,
  channelImageDataUrl,
}: CompositionOverlayProps) {
  const markup = useMemo(
    () =>
      buildOverlayMarkup({
        timeSec,
        totalDurationSec,
        width,
        height,
        ratio,
        brand,
        captionStyle,
        burnCaptions,
        cues,
        resolvedEvents,
        youtubeEndScreenSec,
        assetBaseUrl,
        logoDataUrl,
        channelImageDataUrl,
      }),
    [
      assetBaseUrl,
      brand,
      burnCaptions,
      captionStyle,
      channelImageDataUrl,
      cues,
      height,
      logoDataUrl,
      ratio,
      resolvedEvents,
      timeSec,
      totalDurationSec,
      width,
      youtubeEndScreenSec,
    ],
  );
  const scaleX = width > 0 ? displayWidth / width : 1;
  const scaleY = height > 0 ? displayHeight / height : 1;

  if (displayWidth <= 0 || displayHeight <= 0) return null;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden"
    >
      <style>{SHARED_CSS}</style>
      <div
        style={{
          width: `${width}px`,
          height: `${height}px`,
          transformOrigin: "top left",
          transform: `scale(${scaleX}, ${scaleY})`,
          position: "relative",
        }}
        // All dynamic strings inside buildOverlayMarkup are strictly HTML-escaped.
        dangerouslySetInnerHTML={{ __html: markup }}
      />
    </div>
  );
}
