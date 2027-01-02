import type { AspectRatio } from "@/lib/framing";
import { getSafeZoneInsets } from "@/lib/config/safe-zones";
import type { CaptionCue, ResolvedEvent } from "@/lib/edl";
import type { BrandKit, CaptionFontId, CtaKind } from "@/lib/schemas/brand";
import type { CaptionStyleId, GraphicProps, GraphicTemplateId } from "@/lib/schemas/edl";

export function escapeHtml(input: string): string {
  return input
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function safeColor(hex: string | undefined, fallback: string): string {
  if (!hex) return fallback;
  return /^#[0-9a-fA-F]{6}$/.test(hex) ? hex : fallback;
}

export function getCaptionFontStack(fontId: CaptionFontId): string {
  const indicFallback =
    "'Noto Sans Devanagari', 'Noto Sans Kannada', 'Noto Sans Telugu', 'Noto Sans Tamil'";
  switch (fontId) {
    case "montserrat":
      return `'Montserrat', ${indicFallback}, sans-serif`;
    case "poppins":
      return `'Poppins', ${indicFallback}, sans-serif`;
    case "anton":
      return `'Anton', ${indicFallback}, sans-serif`;
    case "bebas-neue":
      return `'Bebas Neue', ${indicFallback}, sans-serif`;
    case "archivo-black":
      return `'Archivo Black', ${indicFallback}, sans-serif`;
    case "bangers":
      return `'Bangers', ${indicFallback}, sans-serif`;
    case "system-serif":
      return `Georgia, 'Times New Roman', ${indicFallback}, serif`;
    case "system-mono":
      return `ui-monospace, SFMono-Regular, Menlo, monospace, ${indicFallback}`;
    case "system-sans":
      return `-apple-system, BlinkMacSystemFont, 'Segoe UI', ${indicFallback}, sans-serif`;
    case "instrument-sans":
    default:
      return `'Instrument Sans', ${indicFallback}, sans-serif`;
  }
}

export interface CaptionStylePresetMeta {
  id: CaptionStyleId;
  label: string;
  description: string;
  recommendedFont: CaptionFontId;
  /** Preview CSS class suffix */
  previewBg?: string;
}

/**
 * 11 caption style presets (visual patterns inspired by MIT tscaps/presets,
 * zero external runtime deps, zero GSAP).
 */
export const CAPTION_STYLE_PRESETS: readonly CaptionStylePresetMeta[] = [
  { id: "clean", label: "Clean", description: "Crisp white with soft drop shadow", recommendedFont: "instrument-sans" },
  { id: "pill", label: "Ada Pill", description: "Bold rounded light pill, upcoming muted", recommendedFont: "poppins" },
  { id: "tiktok_box", label: "Boxed Hug", description: "High-contrast white box around words", recommendedFont: "montserrat" },
  { id: "bold_pop", label: "Bold Pop", description: "Tall uppercase with thick black outline", recommendedFont: "anton" },
  { id: "yellow_punch", label: "Yellow Punch", description: "Heavy black stroke, bright yellow active", recommendedFont: "archivo-black" },
  { id: "red_editorial", label: "Editorial", description: "Condensed uppercase, red accent active", recommendedFont: "bebas-neue" },
  { id: "comic_stroke", label: "Comic Pop", description: "Display stroke with hard offset shadow", recommendedFont: "bangers" },
  { id: "lyric_fade", label: "Lyric Fade", description: "Upcoming words faded, spoken solid", recommendedFont: "montserrat" },
  { id: "bold", label: "Bold Caps", description: "Uppercase punch with heavy shadow", recommendedFont: "instrument-sans" },
  { id: "boxed", label: "Studio Box", description: "Dark neutral rounded caption bar", recommendedFont: "instrument-sans" },
  { id: "minimal", label: "Minimal", description: "Quiet editorial subtitle", recommendedFont: "instrument-sans" },
];

export const TEMPLATE_LABELS: Record<GraphicTemplateId, string> = {
  title: "Title card",
  lower_third: "Lower third",
  keyword: "Keyword callout",
  numbered_list: "Numbered list",
  step: "Step badge",
  comparison: "Comparison",
  quote: "Quote",
  stat: "Stat",
  chapter: "Chapter card",
  progress_bar: "Progress bar",
  screen_callout: "Screen callout",
  end_card: "End card",
};

export const CTA_LABELS: Record<CtaKind, string> = {
  like: "Like",
  share: "Share",
  subscribe: "Subscribe",
  bell: "Notify",
  follow: "Follow",
  comment: "Comment",
  custom: "Custom",
};

function renderCtaSvg(kind: CtaKind, color: string): string {
  const c = safeColor(color, "#EDEDEF");
  const common = `width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"`;
  switch (kind) {
    case "like":
      return `<svg ${common}><path d="M7 10v11"/><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"/></svg>`;
    case "share":
      return `<svg ${common}><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/></svg>`;
    case "subscribe":
      return `<svg ${common}><rect x="2" y="5" width="20" height="14" rx="3"/><polygon points="10 9 16 12 10 15 10 9" fill="${c}" stroke="none"/></svg>`;
    case "bell":
      return `<svg ${common}><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>`;
    case "follow":
      return `<svg ${common}><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="19" y1="8" x2="19" y2="14"/><line x1="22" y1="11" x2="16" y2="11"/></svg>`;
    case "comment":
      return `<svg ${common}><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>`;
    case "custom":
    default:
      return `<svg ${common}><circle cx="12" cy="12" r="9"/><polyline points="10 8 15 12 10 16"/></svg>`;
  }
}

export interface OverlayRenderInput {
  timeSec: number;
  totalDurationSec: number;
  width: number;
  height: number;
  ratio: AspectRatio;
  brand: BrandKit;
  captionStyle: CaptionStyleId;
  burnCaptions: boolean;
  cues: readonly CaptionCue[];
  resolvedEvents: readonly ResolvedEvent[];
  youtubeEndScreenSec?: number;
  /** Optional asset URL prefix (e.g., `/api/projects/{id}/assets` in preview, `file://...` in export). */
  assetBaseUrl?: string | null;
  /** Optional inline logo data URI for headless Chrome export parity. */
  logoDataUrl?: string | null;
  channelImageDataUrl?: string | null;
}

/** Shared CSS for all 12 templates, CTAs, logo, and 4 caption styles. Zero GSAP. */
export function getCompositionStyles(): string {
  return `
  .ft-layer {
    position: absolute;
    inset: 0;
    overflow: hidden;
    pointer-events: none;
    box-sizing: border-box;
  }
  .ft-layer *, .ft-layer *::before, .ft-layer *::after {
    box-sizing: border-box;
  }
  @keyframes ft-in {
    from { opacity: 0; transform: translateY(8px); }
    to { opacity: 1; transform: translateY(0); }
  }
  .ft-anim-in {
    animation: ft-in 180ms ease-out both;
  }
  .ft-logo {
    position: absolute;
    display: flex;
    align-items: center;
    gap: 0.45em;
    color: var(--ft-primary);
    background: rgba(27, 28, 30, 0.72);
    padding: 0.24em 0.62em;
    border-radius: 999px;
    border: 1px solid rgba(237, 237, 239, 0.16);
    font-weight: 600;
    letter-spacing: -0.01em;
  }
  .ft-logo img {
    height: 1.9em;
    width: auto;
    object-fit: contain;
    border-radius: 0.25em;
  }
  .ft-caption-wrap {
    position: absolute;
    display: flex;
    justify-content: center;
    align-items: flex-end;
    text-align: center;
  }
  .ft-caption-box {
    max-width: 94%;
    line-height: 1.24;
    font-weight: 600;
    letter-spacing: -0.015em;
    word-break: break-word;
  }
  .ft-cap-clean {
    color: var(--ft-cap-color, #ffffff);
    text-shadow: 0 2px 6px rgba(0, 0, 0, 0.85), 0 0 2px rgba(0, 0, 0, 0.9);
  }
  .ft-cap-pill {
    background: #ededef;
    color: #17181a;
    padding: 0.24em 0.68em;
    border-radius: 0.36em;
    font-weight: 700;
    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.28);
  }
  .ft-cap-pill .ft-word-upcoming {
    color: #8c9096;
  }
  .ft-cap-pill .ft-word-active {
    background: transparent;
    color: #17181a;
    text-decoration: underline;
    text-decoration-color: var(--ft-accent);
    text-decoration-thickness: 0.14em;
    text-underline-offset: 0.18em;
  }
  .ft-cap-tiktok_box {
    background: #ffffff;
    color: #17181a;
    padding: 0.22em 0.56em;
    border-radius: 0.28em;
    font-weight: 800;
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.3);
  }
  .ft-cap-tiktok_box .ft-word-upcoming {
    color: #9aa0a6;
  }
  .ft-cap-tiktok_box .ft-word-active {
    background: var(--ft-accent);
    color: var(--ft-cta-fg);
  }
  .ft-cap-bold_pop {
    color: var(--ft-cap-color, #ffffff);
    text-transform: uppercase;
    font-weight: 400;
    letter-spacing: 0.02em;
    -webkit-text-stroke: var(--ft-cap-stroke, 3px) #000000;
    paint-order: stroke fill;
    text-shadow: 0 4px 0 rgba(0, 0, 0, 0.85);
  }
  .ft-cap-bold_pop .ft-word-active {
    background: transparent;
    color: #ffd400;
    transform: scale(1.06);
  }
  .ft-cap-yellow_punch {
    color: var(--ft-cap-color, #ffffff);
    text-transform: uppercase;
    font-weight: 400;
    -webkit-text-stroke: var(--ft-cap-stroke, 3px) #000000;
    paint-order: stroke fill;
    text-shadow: 0 4px 10px rgba(0, 0, 0, 0.65);
  }
  .ft-cap-yellow_punch .ft-word-active {
    background: #ffd400;
    color: #17181a;
    -webkit-text-stroke: 0 transparent;
    text-shadow: none;
    padding: 0 0.16em;
  }
  .ft-cap-red_editorial {
    color: var(--ft-cap-color, #ffffff);
    text-transform: uppercase;
    letter-spacing: 0.04em;
    font-weight: 400;
    text-shadow: 0 3px 10px rgba(0, 0, 0, 0.85);
  }
  .ft-cap-red_editorial .ft-word-active {
    background: #e5322d;
    color: #ffffff;
    padding: 0 0.16em;
  }
  .ft-cap-comic_stroke {
    color: #fff8dc;
    letter-spacing: 0.04em;
    font-weight: 400;
    -webkit-text-stroke: var(--ft-cap-stroke, 3px) #111111;
    paint-order: stroke fill;
    text-shadow: 3px 3px 0 #111111;
  }
  .ft-cap-comic_stroke .ft-word-active {
    background: transparent;
    color: #ffd400;
    transform: scale(1.08) rotate(-1deg);
  }
  .ft-cap-lyric_fade {
    color: var(--ft-cap-color, #ffffff);
    font-weight: 800;
    text-shadow: 0 2px 10px rgba(0, 0, 0, 0.72);
  }
  .ft-cap-lyric_fade .ft-word-upcoming {
    opacity: 0.45;
  }
  .ft-cap-lyric_fade .ft-word-active {
    background: transparent;
    color: var(--ft-cap-color, #ffffff);
    opacity: 1;
    text-decoration: underline;
    text-decoration-color: var(--ft-accent);
    text-decoration-thickness: 0.12em;
    text-underline-offset: 0.12em;
  }
  .ft-cap-bold {
    color: var(--ft-cap-color, #ffffff);
    text-transform: uppercase;
    font-weight: 700;
    letter-spacing: 0.01em;
    text-shadow: 0 3px 0 rgba(0, 0, 0, 0.9), 0 0 10px rgba(0, 0, 0, 0.7);
  }
  .ft-cap-boxed {
    background: rgba(27, 28, 30, 0.88);
    color: #ededef;
    padding: 0.28em 0.58em;
    border-radius: 0.28em;
    border: 1px solid rgba(237, 237, 239, 0.16);
  }
  .ft-cap-minimal {
    color: #ededef;
    font-weight: 500;
    text-shadow: 0 1px 3px rgba(0, 0, 0, 0.85);
  }
  .ft-word {
    display: inline-block;
    padding: 0 0.1em;
    border-radius: 0.16em;
    transition: color 80ms ease, opacity 80ms ease;
  }
  .ft-word-active {
    background: var(--ft-accent);
    color: var(--ft-cta-fg);
  }
  .ft-card {
    position: absolute;
    background: rgba(27, 28, 30, 0.94);
    color: #ededef;
    border: 1px solid rgba(237, 237, 239, 0.22);
    border-radius: 0.42em;
    padding: 0.65em 0.9em;
    box-shadow: 0 8px 24px rgba(0, 0, 0, 0.35);
  }
  .ft-progress-track {
    position: absolute;
    left: 0;
    right: 0;
    top: 0;
    height: 6px;
    background: rgba(237, 237, 239, 0.18);
  }
  .ft-progress-fill {
    height: 100%;
    background: var(--ft-accent);
  }
  .ft-cta-pill {
    position: absolute;
    transform: translate(-50%, -50%);
    display: inline-flex;
    align-items: center;
    gap: 0.5em;
    padding: 0.52em 1.05em;
    border-radius: 999px;
    background: var(--ft-accent);
    color: var(--ft-cta-fg);
    font-weight: 600;
    border: 2px solid rgba(255, 255, 255, 0.24);
    box-shadow: 0 8px 20px rgba(0, 0, 0, 0.35);
    white-space: nowrap;
  }
  `;
}

function renderGraphicTemplate(
  template: GraphicTemplateId,
  props: GraphicProps,
  ctx: {
    width: number;
    height: number;
    ratio: AspectRatio;
    safeLeft: number;
    safeRight: number;
    safeTop: number;
    safeBottom: number;
    progress: number;
    brand: BrandKit;
    channelImageSrc: string | null;
  },
): string {
  const baseUnit = Math.max(12, Math.round(Math.min(ctx.width, ctx.height) * 0.032));
  const title = escapeHtml(props.title || "");
  const subtitle = escapeHtml(props.subtitle || "");
  const text = escapeHtml(props.text || "");
  const label = escapeHtml(props.label || "");
  const value = escapeHtml(props.value || "");
  const attribution = escapeHtml(props.attribution || "");

  switch (template) {
    case "title":
      return `<div class="ft-card ft-anim-in" style="left:${ctx.safeLeft}px;top:${ctx.safeTop + baseUnit}px;max-width:${ctx.width - ctx.safeLeft - ctx.safeRight}px;border-left:5px solid var(--ft-accent);">
        ${label ? `<div style="font-size:${Math.round(baseUnit * 0.55)}px;color:#b0b4ba;text-transform:uppercase;letter-spacing:0.06em;margin-bottom:0.25em;">${label}</div>` : ""}
        <div style="font-size:${Math.round(baseUnit * 1.35)}px;font-weight:600;line-height:1.12;">${title || text || "Title"}</div>
        ${subtitle ? `<div style="font-size:${Math.round(baseUnit * 0.72)}px;color:#b0b4ba;margin-top:0.28em;">${subtitle}</div>` : ""}
      </div>`;
    case "lower_third":
      return `<div class="ft-card ft-anim-in" style="left:${ctx.safeLeft}px;bottom:${ctx.safeBottom + Math.round(baseUnit * 2.2)}px;max-width:${Math.round(ctx.width * 0.78)}px;border-left:4px solid var(--ft-accent);padding:0.45em 0.75em;">
        <div style="font-size:${Math.round(baseUnit * 0.85)}px;font-weight:600;">${title || text || escapeHtml(ctx.brand.channelName || "Creator")}</div>
        ${subtitle || ctx.brand.handle ? `<div style="font-size:${Math.round(baseUnit * 0.58)}px;color:#b0b4ba;">${subtitle || escapeHtml(ctx.brand.handle)}</div>` : ""}
      </div>`;
    case "keyword":
      return `<div class="ft-card ft-anim-in" style="left:${ctx.safeLeft}px;top:${ctx.safeTop + baseUnit}px;max-width:${ctx.width - ctx.safeLeft - ctx.safeRight}px;background:var(--ft-accent);border-color:rgba(255,255,255,0.28);color:var(--ft-cta-fg);padding:0.4em 0.85em;">
        <div style="font-size:${Math.round(baseUnit * 1.05)}px;font-weight:600;letter-spacing:-0.01em;">${text || title || "Key point"}</div>
      </div>`;
    case "numbered_list": {
      const items = (props.items ?? []).slice(0, 6);
      const rows = items
        .map(
          (item, i) =>
            `<div style="display:flex;align-items:baseline;gap:0.5em;margin-top:0.28em;font-size:${Math.round(baseUnit * 0.74)}px;"><span style="color:var(--ft-accent);font-weight:600;font-variant-numeric:tabular-nums;">${i + 1}.</span><span>${escapeHtml(item)}</span></div>`,
        )
        .join("");
      return `<div class="ft-card ft-anim-in" style="left:${ctx.safeLeft}px;top:${ctx.safeTop + baseUnit}px;max-width:${Math.min(ctx.width - ctx.safeLeft - ctx.safeRight, Math.round(ctx.width * 0.82))}px;">
        ${title ? `<div style="font-size:${Math.round(baseUnit * 0.85)}px;font-weight:600;border-bottom:1px solid rgba(237,237,239,0.16);padding-bottom:0.22em;">${title}</div>` : ""}
        ${rows}
      </div>`;
    }
    case "step":
      return `<div class="ft-card ft-anim-in" style="left:${ctx.safeLeft}px;top:${ctx.safeTop + baseUnit}px;display:inline-flex;align-items:center;gap:0.6em;padding:0.4em 0.75em;">
        <span style="display:inline-flex;align-items:center;justify-content:center;min-width:1.9em;height:1.9em;border-radius:999px;background:var(--ft-accent);color:var(--ft-cta-fg);font-size:${Math.round(baseUnit * 0.75)}px;font-weight:600;">${props.stepNumber ?? 1}</span>
        <span style="font-size:${Math.round(baseUnit * 0.86)}px;font-weight:600;">${title || text || "Step"}</span>
      </div>`;
    case "comparison":
      return `<div class="ft-card ft-anim-in" style="left:${ctx.safeLeft}px;right:${ctx.safeRight}px;top:${ctx.safeTop + baseUnit}px;display:grid;grid-template-columns:1fr 1fr;gap:0.75em;">
        <div style="border-right:1px solid rgba(237,237,239,0.18);padding-right:0.6em;">
          <div style="font-size:${Math.round(baseUnit * 0.62)}px;color:#b0b4ba;text-transform:uppercase;letter-spacing:0.05em;">${escapeHtml(props.leftTitle || "Before")}</div>
          <div style="font-size:${Math.round(baseUnit * 0.78)}px;font-weight:500;margin-top:0.2em;">${escapeHtml(props.leftBody || "")}</div>
        </div>
        <div>
          <div style="font-size:${Math.round(baseUnit * 0.62)}px;color:var(--ft-accent);text-transform:uppercase;letter-spacing:0.05em;">${escapeHtml(props.rightTitle || "After")}</div>
          <div style="font-size:${Math.round(baseUnit * 0.78)}px;font-weight:500;margin-top:0.2em;">${escapeHtml(props.rightBody || "")}</div>
        </div>
      </div>`;
    case "quote":
      return `<div class="ft-card ft-anim-in" style="left:${ctx.safeLeft}px;right:${ctx.safeRight}px;top:${ctx.safeTop + baseUnit}px;border-left:4px solid var(--ft-primary);">
        <div style="font-size:${Math.round(baseUnit * 0.92)}px;font-style:italic;line-height:1.3;">&ldquo;${text || title}&rdquo;</div>
        ${attribution ? `<div style="font-size:${Math.round(baseUnit * 0.58)}px;color:#b0b4ba;margin-top:0.32em;">&mdash; ${attribution}</div>` : ""}
      </div>`;
    case "stat":
      return `<div class="ft-card ft-anim-in" style="left:${ctx.safeLeft}px;top:${ctx.safeTop + baseUnit}px;display:inline-flex;flex-direction:column;border-top:4px solid var(--ft-accent);padding:0.55em 0.95em;">
        <div style="font-size:${Math.round(baseUnit * 1.9)}px;font-weight:600;line-height:1.0;font-variant-numeric:tabular-nums;">${value || text}</div>
        ${label || subtitle ? `<div style="font-size:${Math.round(baseUnit * 0.65)}px;color:#b0b4ba;margin-top:0.25em;">${label || subtitle}</div>` : ""}
      </div>`;
    case "chapter":
      return `<div class="ft-card ft-anim-in" style="left:${ctx.safeLeft}px;top:${ctx.safeTop + baseUnit}px;max-width:${ctx.width - ctx.safeLeft - ctx.safeRight}px;">
        <div style="font-size:${Math.round(baseUnit * 0.54)}px;color:#b0b4ba;text-transform:uppercase;letter-spacing:0.08em;">${label || "Chapter"}</div>
        <div style="font-size:${Math.round(baseUnit * 1.05)}px;font-weight:600;margin-top:0.15em;">${title || text}</div>
      </div>`;
    case "progress_bar": {
      const pct = Math.max(0, Math.min(100, ctx.progress * 100));
      return `<div class="ft-progress-track"><div class="ft-progress-fill" style="width:${pct.toFixed(2)}%;"></div></div>`;
    }
    case "screen_callout": {
      const px = Math.round((props.x ?? 0.5) * ctx.width);
      const py = Math.round((props.y ?? 0.35) * ctx.height);
      return `<div class="ft-anim-in" style="position:absolute;left:${px}px;top:${py}px;transform:translate(-50%,-50%);display:inline-flex;align-items:center;gap:0.45em;">
        <span style="width:14px;height:14px;border-radius:999px;background:var(--ft-accent);border:2px solid #fff;"></span>
        <span class="ft-card" style="position:static;padding:0.3em 0.65em;font-size:${Math.round(baseUnit * 0.72)}px;font-weight:600;">${text || title || "Look here"}</span>
      </div>`;
    }
    case "end_card":
      return `<div class="ft-anim-in" style="position:absolute;inset:0;background:rgba(27,28,30,0.94);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:${Math.round(baseUnit * 0.7)}px;text-align:center;padding:${ctx.safeTop}px ${ctx.safeRight}px ${ctx.safeBottom}px ${ctx.safeLeft}px;color:#ededef;">
        ${ctx.channelImageSrc ? `<img src="${escapeHtml(ctx.channelImageSrc)}" alt="" style="width:${Math.round(baseUnit * 3.4)}px;height:${Math.round(baseUnit * 3.4)}px;border-radius:999px;object-fit:cover;border:2px solid rgba(237,237,239,0.28);" />` : ""}
        <div style="font-size:${Math.round(baseUnit * 1.4)}px;font-weight:600;">${title || escapeHtml(ctx.brand.channelName || "Thanks for watching")}</div>
        ${subtitle || ctx.brand.handle ? `<div style="font-size:${Math.round(baseUnit * 0.75)}px;color:#b0b4ba;">${subtitle || escapeHtml(ctx.brand.handle)}</div>` : ""}
        ${ctx.ratio === "16:9" ? `<div style="display:flex;gap:${Math.round(baseUnit * 1.2)}px;margin-top:${Math.round(baseUnit * 0.4)}px;">
          <div style="width:${Math.round(ctx.width * 0.28)}px;aspect-ratio:16/9;border:1px dashed rgba(237,237,239,0.38);border-radius:0.3em;display:flex;align-items:center;justify-content:center;font-size:${Math.round(baseUnit * 0.55)}px;color:#b0b4ba;">YouTube end-screen slot</div>
          <div style="width:${Math.round(ctx.width * 0.28)}px;aspect-ratio:16/9;border:1px dashed rgba(237,237,239,0.38);border-radius:0.3em;display:flex;align-items:center;justify-content:center;font-size:${Math.round(baseUnit * 0.55)}px;color:#b0b4ba;">YouTube end-screen slot</div>
        </div>` : ""}
      </div>`;
  }
}

/**
 * Generates deterministic overlay HTML shared identically by live React preview
 * and headless Chrome export capture.
 */
export function buildOverlayMarkup(input: OverlayRenderInput): string {
  const { width, height, ratio, brand, timeSec, totalDurationSec } = input;
  const insets = getSafeZoneInsets(ratio);
  const safeLeft = Math.round(width * insets.left);
  const safeRight = Math.round(width * insets.right);
  const safeTop = Math.round(height * insets.top);
  const safeBottom = Math.round(height * insets.bottom);
  const baseUnit = Math.max(12, Math.round(Math.min(width, height) * 0.036));
  const sizeScale = brand.captionSizeScale ?? 1;
  const baseCap =
    input.captionStyle === "bold" ||
    input.captionStyle === "bold_pop" ||
    input.captionStyle === "yellow_punch" ||
    input.captionStyle === "comic_stroke"
      ? baseUnit * 1.32
      : input.captionStyle === "red_editorial"
        ? baseUnit * 1.44
        : input.captionStyle === "minimal"
          ? baseUnit * 0.96
          : baseUnit * 1.15;
  const captionSize = Math.round(baseCap * sizeScale);
  const capColor = safeColor(brand.captionTextColor, "#FFFFFF");
  const capStrokePx = Math.max(0, Math.min(6, brand.captionOutlinePx ?? 2));
  const capPosY = brand.captionPositionY ?? 0.82;
  const capBottomPx = Math.max(safeBottom, Math.round(height * (1 - capPosY)));

  const logoSrc =
    input.logoDataUrl ??
    (brand.logo && input.assetBaseUrl
      ? `${input.assetBaseUrl}/${encodeURIComponent(brand.logo.filename)}`
      : null);
  const channelImageSrc =
    input.channelImageDataUrl ??
    (brand.channelImage && input.assetBaseUrl
      ? `${input.assetBaseUrl}/${encodeURIComponent(brand.channelImage.filename)}`
      : null);

  const fontStack = getCaptionFontStack(brand.captionFont);
  const accent = safeColor(brand.accentColor, "#EDEDEF");
  const primary = safeColor(brand.primaryColor, "#EDEDEF");
  const r = parseInt(accent.slice(1, 3), 16);
  const g = parseInt(accent.slice(3, 5), 16);
  const b = parseInt(accent.slice(5, 7), 16);
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  const ctaFg = lum > 0.55 ? "#17181A" : "#FFFFFF";

  const parts: string[] = [];

  // Optional clean YouTube end-screen tail section (when reserved at the end).
  const inEndScreen =
    Boolean(input.youtubeEndScreenSec && input.youtubeEndScreenSec > 0) &&
    totalDurationSec > 0 &&
    timeSec >= totalDurationSec - (input.youtubeEndScreenSec ?? 0);

  if (inEndScreen) {
    parts.push(
      renderGraphicTemplate(
        "end_card",
        {
          title: brand.channelName || "Thanks for watching",
          subtitle: brand.handle || "Add clickable end screens in YouTube Studio",
        },
        {
          width,
          height,
          ratio,
          safeLeft,
          safeRight,
          safeTop,
          safeBottom,
          progress: 1,
          brand,
          channelImageSrc,
        },
      ),
    );
  }

  // Active EDL graphics & CTAs
  let effectiveCaptionStyle: CaptionStyleId = input.captionStyle;
  for (const res of input.resolvedEvents) {
    if (!res.event.enabled) continue;
    if (timeSec < res.outStartSec || timeSec > res.outEndSec) continue;
    const ev = res.event;
    if (ev.type === "caption_style") {
      effectiveCaptionStyle = ev.styleId;
    } else if (ev.type === "graphic" && !inEndScreen) {
      const progress =
        totalDurationSec > 0 ? Math.min(1, Math.max(0, timeSec / totalDurationSec)) : 0;
      parts.push(
        renderGraphicTemplate(ev.template, ev.props, {
          width,
          height,
          ratio,
          safeLeft,
          safeRight,
          safeTop,
          safeBottom,
          progress,
          brand,
          channelImageSrc,
        }),
      );
    } else if (ev.type === "cta" && !inEndScreen) {
      const ctaText = escapeHtml(
        ev.label ||
          (ev.ctaKind === "custom" ? brand.customCtaLabel || "Follow" : CTA_LABELS[ev.ctaKind]),
      );
      const px = Math.round(ev.positionX * width);
      const py = Math.round(ev.positionY * height);
      const ctaScale = ev.scale ?? 1;
      parts.push(
        `<div class="ft-cta-pill ft-anim-in" style="left:${px}px;top:${py}px;font-size:${Math.round(baseUnit * 0.72 * ctaScale)}px;">${renderCtaSvg(ev.ctaKind, ctaFg)}<span>${ctaText}</span></div>`,
      );
    }
  }

  // Brand logo + handle watermark (top-right inside safe margins)
  if ((logoSrc || brand.handle) && !inEndScreen) {
    parts.push(
      `<div class="ft-logo" style="right:${safeRight}px;top:${Math.round(Math.max(16, safeTop * 0.55))}px;font-size:${Math.round(baseUnit * 0.58)}px;">${logoSrc ? `<img src="${escapeHtml(logoSrc)}" alt="" />` : ""}${brand.handle ? `<span>${escapeHtml(brand.handle)}</span>` : ""}</div>`,
    );
  }

  // Active burned-in caption cue with active-word highlight
  if (input.burnCaptions && !inEndScreen) {
    const activeCue = input.cues.find(
      (c) => timeSec >= c.outStartSec - 0.02 && timeSec <= c.outEndSec + 0.12,
    );
    if (activeCue) {
      // Pick exactly one active word at any instant so adjacent word boundaries never double-highlight.
      let activeIdx = -1;
      for (let i = 0; i < activeCue.words.length; i++) {
        const mw = activeCue.words[i]!;
        if (timeSec >= mw.outStartSec - 0.01 && timeSec < mw.outEndSec) {
          activeIdx = i;
        }
      }
      if (activeIdx === -1) {
        for (let i = activeCue.words.length - 1; i >= 0; i--) {
          if (timeSec >= activeCue.words[i]!.outStartSec - 0.01) {
            activeIdx = i;
            break;
          }
        }
      }
      const wordsHtml = activeCue.words
        .map((mw, i) => {
          const isCurrent = i === activeIdx;
          const isUpcoming = activeIdx >= 0 ? i > activeIdx : timeSec < mw.outStartSec;
          const cls = isCurrent
            ? "ft-word ft-word-active"
            : isUpcoming
              ? "ft-word ft-word-upcoming"
              : "ft-word";
          return `<span class="${cls}">${escapeHtml(mw.word.text)}</span>`;
        })
        .join(" ");
      parts.push(
        `<div class="ft-caption-wrap" style="left:${safeLeft}px;right:${safeRight}px;bottom:${capBottomPx}px;"><div class="ft-caption-box ft-cap-${effectiveCaptionStyle}" style="font-size:${captionSize}px;">${wordsHtml}</div></div>`,
      );
    }
  }

  return `<div class="ft-layer" style="font-family:${escapeHtml(fontStack)};--ft-accent:${accent};--ft-primary:${primary};--ft-cta-fg:${ctaFg};--ft-cap-color:${capColor};--ft-cap-stroke:${capStrokePx}px;">${parts.join("")}</div>`;
}

/** Standalone transparent HTML page used by headless Chrome during export. */
export function buildStandaloneOverlayDocument(
  input: OverlayRenderInput,
  extraFontCss = "",
): string {
  const markup = buildOverlayMarkup(input);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:;" />
<style>
${extraFontCss}
html, body {
  margin: 0;
  padding: 0;
  width: ${input.width}px;
  height: ${input.height}px;
  overflow: hidden;
  background: transparent;
}
.ft-anim-in { animation: none !important; opacity: 1 !important; }
${getCompositionStyles()}
</style>
</head>
<body>${markup}</body>
</html>`;
}
