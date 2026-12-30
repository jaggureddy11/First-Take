# Phase 1 Slice 1A Report — `firsttake`

**Date:** 30 December 2026
**Status:** **PENDING REAL-CAMERA MP4 EVIDENCE** *(telemetry JSON measured; matching `9:16` MP4 and real-camera `90°` MP4 not yet downloaded)*
**Commits:** `53aae74`, `af997f4`, `368997a`, `e5ad8f4`, `99a9a36`, `1341582`
**Slice 1B:** Not started.

## Test Environment
- **Host:** macOS `x86_64`, `Intel(R) Core(TM) i7-1068NG7 CPU @ 2.30GHz` (4C/8T), `32.0 GB` RAM
- **Runtime:** Node `v26.15.1` (Node 26 LTS), `pnpm 10.30.1`, TypeScript `7.1.2`, Next.js `16.5.3`
- **Browser:** Google Chrome `159.0.8154.113`
- **Real hardware:** `FaceTime HD Camera (Built-in) (05ac:8514)` (`1280×720` @ `30 fps`), `MacBook Pro Microphone (Built-in)` (`48000 Hz`, mono)
- **External tool:** FFmpeg / ffprobe `8.1.2_1` (separate subprocess only)
- **GPU benchmark:** **not measured** (Intel Mac cannot test GPU mode)
- **Local API cost:** **\$0.00 / video minute**

## Downloaded Files Inspected (`~/Downloads`)
- **`firsttake-telemetry-1798620030905.json`** (`1.5 KB`, `exportedAtIso: 2026-12-30T08:40:30.904Z`): **new** 1-minute `9:16` real-camera take (`takeMode: "dry-run-60s"`).
- **`take-2026-12-30T07-28-39-680Z-media (1).mp4`** (`33 MB`, `14:10 IST`): **NOT the new `9:16` take.** Verified byte-for-byte identical via SHA-256 to the earlier Phase 0 dry run (`take-2026-12-30T07-28-39-680Z-media.mp4`, `13:08 IST`):
  - `sha256: 6497d574b0a945ec015add01ba1013716e5339739f2da8169fed15fb12f0ea0d`

## Real-Camera Measured Results (from `firsttake-telemetry-1798620030905.json`)

| Metric | Target | Measured Value | Status |
| :--- | :--- | :--- | :--- |
| **Pipeline & profile** | `webcodecs-mediabunny`, H.264 `High` | `webcodecs-mediabunny`, `avcProfile: "high"` | **PASS** |
| **Framing saved** | `9:16`, normalized `0..1` offsets | `aspectRatio: "9:16"`, `cropOffsetX: 0.5`, `cropOffsetY: 0.5`, `rotationDeg: 0` | **PASS** |
| **Real camera & mic settings** | Honest `getSettings()` | `1280×720` @ `30 fps`, `48000 Hz` mono (`FaceTime HD Camera`, `MacBook Pro Microphone`) | **PASS** |
| **Duration & flushing** | Continuous fMP4 flush (`1 s` frags) | `dry-run-60s` (`60 s` sample): `33,743,104` B (`32.2 MiB`), `58` fragments (`29` at `30 s`, `58` at `60 s`) | **PASS** |
| **Encoder dropped frames** | `0` drops | **`0`** across all samples (`0 s`, `30 s`, `60 s`) | **PASS** |
| **Preview dropped frames (per take)** | Baselined at start | **`0` / `1,803` frames** (`rVfcDrops: 0`, `rVfcTotal: 1803`) | **PASS** |
| **Tab visibility during take** | Visible | `tabHiddenDuringTake: false`, `tabHiddenEvents: 0` | **PASS** |
| **JS heap growth** | Bounded | `5,509,397 B` (`0 s`) → `6,994,644 B` (`30 s`) → `9,149,583 B` (`60 s`) | **PASS** |
| **Clap A/V offset, bitrate, FPS, decode errors** | `< 100 ms` per clap, `0` decode errors | Matching `08-39`/`08-40` MP4 not yet downloaded (`take-...07-28-39-680Z-media (1).mp4` is the old Phase 0 file) | **PENDING** |
| **2-minute `9:16` stress duration** | `2 min` while zooming/scrolling/ticking notes | Recorded take was `1 min` (`dry-run-60s`) rather than `2 min` | **PARTIAL** *(1 min telemetry only)* |
| **Real-camera `Rotate 90°` MP4** | Upright in Chrome, QuickTime, and FFmpeg | No real-camera rotated MP4 downloaded yet | **NOT CAPTURED** |

## Interactive Creator Checks
- Creator reported all interactive real-camera checks passed (ratios, notes zoom/scroll/ticking, `Space`/`r` isolation, reload persistence, and viewport resizing).

## Automated Regression Checks (NOT a substitute for real-camera MP4 checks)
- **Checks & build (`Node v26.15.1`):**
  - `pnpm typecheck` (`tsc --noEmit`): **PASS**
  - `pnpm test` (`vitest 5.1.2`): **PASS** (`5/5` files, `58/58` tests)
  - `pnpm check:licenses`: **PASS** (`79` packages; `caniuse-lite` `CC-BY-4.0` attributed exception; `BlueOak-1.0.0` allowed; zero banned packages; zero `gsap`)
  - `pnpm build` (`next 16.5.3` Turbopack): **PASS** (`sharp` absent from `node_modules` and `pnpm-lock.yaml`)
- **Automated Chrome (`verify_slice1a.mjs`, built-in 4K fake camera, `consoleErrors: []`):**
  - Viewport guard: `1024×600` shows small-screen message; `1280×600` renders side-by-side (`247×440` preview, `340×528` notes); `1366×650` `Top-centre` pushes preview down (`notesBottom: 250`, `previewTop: 262`, lens help line visible).
  - Ratios at `1440×900`: `16:9` (`3840×2160`), `1:1` (`2160×2160`), `4:5` (`1728×2160`), `9:16` (`1215×2160`).
  - Shortcut isolation: `Space` and `r` in notes never start/stop recording before or during a take; `Ctrl+=` zooms notes to `26 px` with `visualViewport.scale === 1`; ratio and rotate lock during recording; `Rotate 90°` stays locked during playback.
  - Reload persistence: ratio (`9:16`), `cropOffsetX` (`0.4`), script text, and `26 px` font size restored.
  - Live vs playback crop match (`0°`): both `1215×2160`, `cropOffsetX: 0.4`, `hasSrcObject: false`, `readyState: 4`, `duration: 2.86 s`.
  - Live vs playback crop match (`90°`): both `2160×3840`, `cropOffsetX: 0.4`, `bakedRotation: 90`, `extraRotation: 0`, `hasSrcObject: false`, `readyState: 4`, `duration: 4.76 s`.
  - Rotated MP4 (`rotated_90.mp4`): `ffprobe` H.264 `High`, coded `3840×2160`, Display Matrix `rotation: -90`; `ffmpeg` decoded `2160×3840`; macOS `AVFoundation` natural `3840×2160`, display `2160×3840`, transform `0.0 1.0 -1.0 0.0`, duration `4.71 s`.

## Open Gaps
1. **Matching `9:16` MP4 (`take-2026-12-30T08-39-*` / `08-40-*`):** Download from **Settings & takes** so clap offsets (`< 100 ms`), bitrate, FPS, stream durations, and FFmpeg decode errors can be measured. (The downloaded `take-2026-12-30T07-28-39-680Z-media (1).mp4` matches the Phase 0 dry run by SHA-256.)
2. **Real-camera `Rotate 90°` MP4:** Download and confirm upright in QuickTime Player, `ffprobe`, and `ffmpeg`.
3. **2-minute stress length:** Only a 1-minute (`dry-run-60s`) telemetry JSON was captured.
4. **Carried over from Phase 0 (`docs/PHASE_0_REPORT.md`):** Measured `5:00` and `9:50` clap/snap sync check on a 10-minute take remains open before any public release.
