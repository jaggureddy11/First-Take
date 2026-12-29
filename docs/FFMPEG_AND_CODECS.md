# FFmpeg Subprocess, Codecs, Patents & GPL Obligations (`docs/FFMPEG_AND_CODECS.md`)

**Decision:** FFmpeg is run strictly as a **separate subprocess** (`execFile` / `spawn`, never linked as a library, never copied into our Apache-2.0 repository). We **do not** rely on `libass` — burned-in captions and motion graphics are rendered in **HyperFrames HTML/CSS** (headless Chrome/HarfBuzz with bundled `OFL-1.1` fonts).

---

## 1. Local & Container Builds

| Environment | Binary / Package | License | Key Codecs Present | Notes |
| :--- | :--- | :--- | :--- | :--- |
| Local macOS (audit host) | Homebrew `/usr/local/bin/ffmpeg` `8.1.2_1` | **`GPL-3.0-or-later`** (`--enable-gpl --enable-version3`) | `libx264`, `libx265`, `libsvtav1`, `libopus`, `libvpx`, `libdav1d`, `libvmaf`, `videotoolbox`, `audiotoolbox`, native `aac` | **No** `libfdk_aac`, **no** `libass`, **no** `freetype`/`harfbuzz`/`fribidi` |
| Docker image (planned) | Debian/Ubuntu `ffmpeg` package (or pinned custom build) | Typically **`GPL-2.0-or-later`** / **`GPL-3.0-or-later`** when compiled with `libx264` | Document exact `ffmpeg -version` & `apt` package version inside the image at build time | Never install `@ffmpeg/core` (GPL-2.0 WASM) or `ffmpeg-static` into our JS deps |

---

## 2. Browser vs Server Codec Strategy

- **Browser recording:**
  - Prefer native WebCodecs H.264/AAC where `AudioEncoder.isConfigSupported({ codec: 'mp4a.40.2' })` succeeds (macOS/Windows Chrome/Edge).
  - Where AAC is unsupported (e.g., Linux Chrome / Firefox), record **Opus** (`opus`) inside WebM/fMP4.
  - **`@mediabunny/aac-encoder` (`LGPL-2.1+` FFmpeg WASM) is excluded.**
- **Server export & loudness:**
  - Separate FFmpeg subprocess handles:
    1. Transcoding Opus → **AAC-LC** (native FFmpeg `aac` encoder, never non-free `libfdk_aac`).
    2. Encoding output video (`libx264` H.264 for MP4 compatibility; document optional `libvpx-vp9` / `libsvtav1` royalty-free alternatives).
    3. Two-pass EBU R128 loudness normalization to **~−14 LUFS**.
    4. `ffprobe` validation and thumbnail frame extraction.

---

## 3. What We Owe If Our Docker Image Ships a GPL FFmpeg Build

Running FFmpeg as a separate subprocess keeps **`firsttake`'s own source code Apache-2.0** (mere aggregation, not a derivative work linked to GPL libraries). However, **redistributing a Docker image that contains a GPL FFmpeg binary** triggers GPL obligations for **that FFmpeg binary itself**:

1. **License notice & GPL text:** Include the exact applicable GPL license text (`GPL-2.0` or `GPL-3.0`) and notice that the container includes an unmodified (or modified) FFmpeg build licensed under GPL.
2. **Corresponding source code:** Under GPL-2.0 §3 / GPL-3.0 §6, anyone receiving the published Docker image is entitled to the **exact corresponding source code** (FFmpeg + `libx264`/`libx265`/etc. + exact configure flags + Debian source packages/patches if using `apt`), either hosted alongside the image or provided via a valid written offer (≥ 3 years for GPL-2.0 §3(b), or directly downloadable alongside the container under GPL-3.0 §6(d)).
3. **No Tivoization / installation info (GPL-3.0):** If shipping GPL-3.0 binaries inside a locked appliance/device, installation info requirements apply (not usually relevant to standard public Docker images).
4. **No Apache-2.0 relicensing of FFmpeg:** Never claim the Docker image as a whole is solely Apache-2.0. State clearly in `README.md` and `THIRD_PARTY_NOTICES.md`: `firsttake` code is Apache-2.0; the bundled FFmpeg subprocess is GPL (separate binary).
5. **Alternative if you want zero GPL binary in the distributed image:** Require users to bring their own system `ffmpeg` binary (not bundled in our image), or build an LGPL-only FFmpeg (`--disable-gpl`, using `libopenh264` / `libvpx` / `libsvtav1` / `libopus` / native `aac` — noting H.264 patent caveat below).

---

## 4. H.264 & AAC Patent Questions (Flagged for Legal Review Before Commercial Distribution)

> [!CAUTION]
> Copyright license (`MIT`/`Apache-2.0`/`GPL`) is **separate** from **software/codec patents**. This document is technical notes, not legal advice.

- **H.264 (AVC) (`libx264`):** Covered by patent pools (Via LA / MPEG LA). End-user personal/internal use and distributing uncompiled source code differ from distributing commercial encoders/decoders or streaming paid video products at scale.
- **AAC (`mp4a.40.2`):** Covered by Via Licensing / AAC patent pool for certain commercial encoder/decoder distributions.
- **Hardware / OS encoders:** macOS (`VideoToolbox` / `AudioToolbox`) and Windows (`MediaFoundation`) ship OS-licensed encoders; server-side software encoding (`libx264` + FFmpeg `aac`) in a hosted SaaS or commercial binary distribution should be reviewed by counsel.
- **Royalty-free fallback options:** **VP9** (`libvpx-vp9`), **AV1** (`libsvtav1` / `libdav1d`), and **Opus** (`libopus`) in WebM/MKV/MP4 (though Instagram/Reels/older QuickTime still expect H.264/AAC MP4).

---

## 5. Why We Do Not Rely on `libass`

- Verified locally on 30 December 2026: Homebrew `ffmpeg 8.1.2_1` is built **without** `--enable-libass`, `--enable-libfreetype`, `--enable-libharfbuzz`, or `--enable-libfribidi`.
- Rendering captions in **HyperFrames HTML/CSS** uses Chromium's HarfBuzz text shaper with bundled `OFL-1.1` `Noto Sans` Indic fonts, giving consistent Devanagari, Kannada, Telugu, and Tamil shaping across both preview and export.
