/**
 * Upload validation helpers:
 * - Magic-byte verification (never trust file extension alone).
 * - Strict SVG sanitizer (strips scripts, event handlers, foreignObject, external URLs, ENTITY).
 */

export function sanitizeSvg(rawSvg: string): string {
  // Reject DOCTYPE/ENTITY declarations to block XXE/billion-laughs expansion.
  let out = rawSvg.replace(/<!DOCTYPE[\s\S]*?>/gi, "").replace(/<!ENTITY[\s\S]*?>/gi, "");
  // Remove active or embedded HTML elements.
  out = out.replace(/<(script|foreignObject|iframe|object|embed|link|meta|base)\b[\s\S]*?<\/\1>/gi, "");
  out = out.replace(/<(script|foreignObject|iframe|object|embed|link|meta|base)\b[^>]*\/?>/gi, "");
  // Strip inline event handlers (onClick, onload, etc.).
  out = out.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  // Strip javascript:, data:text/html, or external http(s) href/xlink:href/src attributes.
  out = out.replace(
    /\s+(?:xlink:)?(href|src)\s*=\s*(?:"\s*(?:javascript:|data:|https?:|\/\/)[^"]*"|'\s*(?:javascript:|data:|https?:|\/\/)[^']*')/gi,
    "",
  );
  // Strip CSS url(...) javascript/external references inside style attributes or <style>.
  out = out.replace(/url\s*\(\s*['"]?\s*(?:javascript:|https?:|\/\/)[^)]*\)/gi, "none");
  return out;
}

export function detectMagicMime(buf: Buffer): "png" | "jpeg" | "webp" | "gif" | "wav" | "mp3" | "mp4" | "ogg" | null {
  if (buf.length < 12) return null;
  // PNG
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return "png";
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpeg";
  // GIF
  if (buf.subarray(0, 6).toString("ascii") === "GIF87a" || buf.subarray(0, 6).toString("ascii") === "GIF89a") return "gif";
  // WebP
  if (buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") return "webp";
  // WAV
  if (buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WAVE") return "wav";
  // OGG
  if (buf.subarray(0, 4).toString("ascii") === "OggS") return "ogg";
  // MP3 (ID3 tag or frame sync)
  if (buf.subarray(0, 3).toString("ascii") === "ID3" || (buf[0] === 0xff && (buf[1]! & 0xe0) === 0xe0)) return "mp3";
  // MP4 / M4A (ftyp box at offset 4)
  if (buf.subarray(4, 8).toString("ascii") === "ftyp") return "mp4";
  return null;
}
