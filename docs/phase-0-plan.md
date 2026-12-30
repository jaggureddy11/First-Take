# Phase 0 Implementation Plan — `firsttake`

> [!IMPORTANT]
> **Status:** Closed on 30 December 2026 — see [PHASE_0_REPORT.md](file:///Users/apple/Desktop/PROJECTS/WEB%20APP/docs/PHASE_0_REPORT.md) (`webcodecs-mediabunny` H.264 `High` + `AAC-LC` locked; `5:00`/`9:50` clap measurements waived explicitly after creator reviewed the 10-minute take end to end). Ollama is deferred to Phase 4, and no model weights have been downloaded. All policy fixes are applied in [AGENTS.md](file:///Users/apple/Desktop/PROJECTS/WEB%20APP/AGENTS.md), [docs/SPEC.md](file:///Users/apple/Desktop/PROJECTS/WEB%20APP/docs/SPEC.md), and [docs/DECISIONS.md](file:///Users/apple/Desktop/PROJECTS/WEB%20APP/docs/DECISIONS.md).

---

## 1. Phase 0 Goal & Acceptance Criteria

Prove recording reliability in a **real Chrome window (`159.0.8154.113`) using your real webcam and microphone** (not fake devices) on this Mac (`Intel Core i7-1068NG7`, `32 GB RAM`):

| Acceptance Gate | Pass Criteria | How Verified |
| :--- | :--- | :--- |
| **10-minute continuous take** | Records `600 s` continuously without crashing, stalling, OOM, or dropping the take | Real camera + real mic in visible Chrome window; live JS heap & OPFS growth logged every 30 s |
| **A/V drift `< 100 ms`** | `max(|video_clap_t - audio_clap_t|) < 100 ms` across claps at `t ≈ 5 s`, `5 min`, `9 min 55 s` | Real physical claps in front of camera/mic analyzed with `ffmpeg`/`ffprobe` (`scripts/measure-av-sync.mjs`) |
| **Kill-tab recovery** | Abruptly killing the tab/renderer mid-take (no `stop()`) leaves a recoverable, playable, seekable file (tail loss ≤ 1 fragment, ~1–2 s) | Real camera + mic run ≥ 15 s → force-close tab → reopen `localhost:3000` → Recover & Play → `ffprobe` + `<video>` seek |
| **Unexpected track-end saves take** | If **any** video or audio track ends unexpectedly (`track.onended`, unplugging USB mic/cam, revoking permission, or clicking "Stop sharing"), the app immediately flushes, finalizes, saves the take, and tells the user why — **never discards it silently** | Real test triggering track end mid-recording (and unit/manual trigger via diagnostic button / stopping mic or camera permission / unplugging) |
| **Playable MP4** | Valid video + audio streams, non-zero container duration, clean `ffmpeg -v error -f null -` decode (no monotonic DTS errors), plays & seeks in Chrome | Server/CLI `ffprobe` + `ffmpeg` + `<video controls>` seeking to 25% / 50% / 75% (Opus transcoded to AAC via separate-process FFmpeg where browser wrote Opus) |
| **Real resolution & dropped frames** | Displays actual `track.getSettings()` vs `getCapabilities()` and `requestVideoFrameCallback`/encoder drops; never labels upscaled video as HD/4K | UI readout + saved JSON report |
| **License gate & build** | Typecheck, unit tests, production build (without `sharp`), and license gate pass with zero disallowed packages and zero `gsap` imports/CDN URLs | CI script run locally; GPU numbers marked **"not measured"** |

*(Automated Chrome checks using `--use-fake-device-for-media-stream` may exist strictly as headless CI regression smoke tests — they do **not** satisfy Phase 0 acceptance.)*

---

## 2. Step-by-Step Commits (Small, One Concern Each)

### Commit 1 — Open-source root files & `git init`
- Initialize git repo in `/Users/apple/Desktop/PROJECTS/WEB APP` (ensuring `research/` stays git-ignored and zero secrets exist).
- Add Apache-2.0 `LICENSE`, `THIRD_PARTY_NOTICES.md` (documenting `caniuse-lite` `CC-BY-4.0` attribution, `mediabunny` `MPL-2.0`, `Instrument Sans` / `Noto Sans` `OFL-1.1`, and separate-process FFmpeg GPL notice), `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, `.env.example`, and `.github/workflows/ci.yml`.
- Commit existing docs (`AGENTS.md`, `docs/*.md`, `.gitignore`).

### Commit 2 — Node 26 LTS + Next.js scaffold + `firsttake` config + design tokens
- Install/activate **Node 26 LTS** via `nvm` (`source ~/.nvm/nvm.sh && nvm install 26 && nvm alias default 26`); pin `engines: { node: ">=26.0.0 <27" }` and `.nvmrc` = `26`.
- Scaffold with `pnpm` (or `npm` — see Open Decisions; `pnpm` is already at `11.7.0` and handles selective optional exclusions cleanly):
  - `next@16.5.3` (`MIT`), `react@19.3.1` / `react-dom@19.3.1` (`MIT`), `tailwindcss@4.3.5` / `@tailwindcss/postcss@4.3.5` (`MIT`), `zod@4.6.7` (`MIT`), `zustand@5.1.1` (`MIT`), `mediabunny@1.66.8` (`MPL-2.0`, unmodified), `@fontsource/instrument-sans@6.0.0` (`OFL-1.1`).
  - Dev: `vitest@5.1.2` (`MIT`), `@playwright/test@1.66.1` (`Apache-2.0`), `typescript@7.1.2` (`Apache-2.0` — **test first** with Next 16 + ESLint; pin `5.9.3` only if a dep breaks, recording why in `docs/DECISIONS.md`), `@types/node`, `@types/react`, `@types/react-dom`.
  - **Exclude `sharp` only** (NOT all optional dependencies, so `@next/swc-darwin-x64`, `@esbuild/darwin-x64`, and Tailwind Oxide binaries remain intact). Verify `sharp` and `@img/sharp-*` are absent from `node_modules` AND `next build` passes cleanly.
  - **Do NOT install** `remotion`, `mongodb`, `gsap`, `@mediabunny/aac-encoder`, `@ffmpeg/core`, `jassub`, or any AI/Ollama/Whisper packages in Phase 0.
- Create `src/lib/config/app.ts` defining `APP_NAME = 'firsttake'` (single source of truth).
- Define exact spec design tokens in `src/app/globals.css` (`#1B1C1E`, `#EDEDEF`, `#E5322D`, `#F6F6F7`, `#FFFFFF`, `#17181A`, `#5F6368`, `#DFE0E3`, `Instrument Sans`, focus rings, `prefers-reduced-motion`).

### Commit 3 — CI license gate & banned-package scanner
- `scripts/check-licenses.mjs`:
  - Inspects every installed package's license in the dependency tree (not just top-level `package.json`).
  - Allowed: `MIT`, `BSD-*`, `ISC`, `Apache-2.0`, `OFL-1.1`, `Unlicense`, `MPL-2.0` (unmodified), plus **named exception `caniuse-lite` (`CC-BY-4.0`)** with attribution check.
  - Explicitly fails on: `gsap`, `remotion`, `mongodb`, `@ffmpeg/core`, `@ffmpeg/core-mt`, `@mediabunny/aac-encoder`, `jassub`, `sharp`, `@img/sharp-*`, `minio`, `GPL*`, `AGPL*`, `SSPL*`, and **any unrecognized/missing license** (printing package + license so you can approve or reject).
  - Scans all source files (`src/`, `public/`, HTML templates, configs) for `gsap` imports, `gsap` script tags, and `cdn.*gsap` / `greensock` URLs.
- Wired into `npm/pnpm run check:licenses` and GitHub Actions CI (`typecheck`, `test`, `check:licenses`, `build`).

### Commit 4 — Pure sync/timeline maths, MP4 fragment scanner & Zod schemas
- `src/lib/schemas/recording.ts`: Zod schemas for `RecordingSessionManifest`, `FlushedSegment`, `CaptureCapabilities`, `CaptureStats`, `TrackEndReason`, `PipelineId`, and `BenchmarkReport`.
- `src/lib/sync.ts`: pure functions for `T0` epoch alignment (microseconds, audio-master clock), bounded drift correction (drop/duplicate video frame decisions), real-resolution labeling (never upscaled HD/4K), and signed drift / slope (ms/min) calculation.
- `src/lib/mp4-recovery.ts`: pure ISOBMFF box scanner finding the last complete `moof` + `mdat` fragment boundary for safe truncation of crashed fMP4 recordings.
- Unit tests in `tests/unit/` (including truncated trailing fragments, negative/invalid Zod payloads, clock skew boundary cases, and resolution labeling).

### Commit 5 — OPFS crash-safe writer worker & `Storage` interface
- `src/lib/providers/storage.ts`: clean `Storage` interface for local session persistence (`createSession`, `write`, `flush`, `finalize`, `listRecoverableSessions`, `readSessionFile`, `deleteSession`, `estimateBudget`).
- `src/workers/opfs-writer.worker.ts`: Dedicated Worker wrapping `FileSystemSyncAccessHandle`:
  - Sequential writes to `media.mp4` (or `media.webm` fallback).
  - Explicit `flush()` on every `onMoof` callback (WebCodecs+Mediabunny) or `1000 ms` timeslice (MediaRecorder).
  - Double-buffered/atomic manifest checkpointing (`manifest.a.json` / `manifest.b.json` with monotonic sequence number & CRC/byte offset) so a mid-write crash cannot corrupt the manifest itself.
  - `navigator.storage.estimate()` + `navigator.storage.persist()` budget reporting (never claiming exact OS free disk GB).
  - Recovery routine scanning orphaned sessions and truncating partial trailing boxes via `mp4-recovery.ts`.

### Commit 6 — Dual capture pipelines + unexpected track-end safeguard
- `src/lib/capture/types.ts`: shared `CapturePipeline` interface + feature detection (`WebCodecs`, `MediaStreamTrackProcessor`, `AudioEncoder` `mp4a.40.2` vs `opus`, `MediaRecorder`, `OPFS` `createSyncAccessHandle`, secure context).
- **Pipeline A (`media-recorder-pipeline.ts`):** `MediaRecorder` (`1000 ms` timeslice) streaming directly into the OPFS worker (fallback comparison baseline; prefers `video/mp4` where supported, otherwise `video/webm;codecs=vp9,opus`).
- **Pipeline B (`webcodecs-pipeline.ts`):** Dedicated capture worker using `MediaStreamTrackProcessor` (video + audio) → `sync.ts` audio-master clock normalizer → `mediabunny@1.66.8` `Output` with `Mp4OutputFormat({ fastStart: 'fragmented', minFragmentDuration: 1.0, onMoof })` → custom `AppendOnlyStreamTarget` piping to `FileSystemSyncAccessHandle` + `flush()` on every `onMoof`.
  - Requests highest real camera resolution/fps via ideal constraints; exposes real `getSettings()` + `getCapabilities()`.
  - **Codec policy:** native WebCodecs AAC if supported; **Opus** fallback when unavailable (never `@mediabunny/aac-encoder`). Local server helper script (FFmpeg subprocess) transcodes Opus → AAC for final MP4 validation where needed.
- **Unexpected track-end save guarantee (BOTH pipelines):**
  - Attach `onended` listeners to **every** active video and audio `MediaStreamTrack` (camera, mic, and any future screen track).
  - On any unexpected `track.onended`, serialize through an idempotent `finalizeTake(reason)` state transition: immediately drain remaining queued frames/audio, call `output.finalize()` (or `recorder.stop()`), `flush()` OPFS, persist `endReason: "track_ended_unexpectedly"` + which track ended, **save the take into the recoverable/saved library**, and display a calm plain-word notice ("Your microphone disconnected — your take up to 03:42 was saved."). Never drop a take silently.
- Zustand store (`src/stores/spike-store.ts`): `idle`, `loading`, `ready`, `permission-denied`, `unsupported`, `recording`, `finalizing`, `saved`, `error`.

### Commit 7 — Minimal dark-stage spike UI (`#1B1C1E`, `#EDEDEF`, `#E5322D`, `Instrument Sans`)
- Live camera preview filling viewport; device selectors (real webcam & mic); pipeline toggle (`WebCodecs + Mediabunny` vs `MediaRecorder`); factual readout (real width×height, fps, dropped frames, codec, OPFS budget).
- Large tally-red (`#E5322D`) Record / Stop button (`Space` / `R` shortcuts).
- Spike diagnostic controls (plainly labeled): `Simulate track end` (stops the live mic/video track to test auto-save!) and `Test crash recovery` (abruptly terminates worker / reloads tab without `stop()`).
- Recovery banner for unfinished OPFS sessions: `Recover & Play`, `Download`, `Discard`.
- Built-in playback panel (`<video controls>`) confirming playback & seekability.
- Designed empty, loading, error, unsupported, and permission-denied states. Full keyboard access, visible focus, WCAG AA contrast, `aria-live` updates, zero dead buttons, zero mock metrics.

### Commit 8 — Analyzer script & real-hardware Phase 0 verification
- `scripts/measure-av-sync.mjs`: runs `ffprobe` (container format, duration, streams, codecs, fps, packet monotonic DTS check), `ffmpeg -v error -i <file> -f null -`, detects audio clap spikes and visual clap/hand peaks (plus optional user-marked clap timestamps), reports signed drift (ms) & slope (ms/min), and optionally runs a separate-process FFmpeg Opus→AAC MP4 remux/transcode test.
- **Automated unit tests + CI regression smoke check** (Vitest + Playwright headless `--use-fake-device-for-media-stream` verifying UI states & license gate).
- **Mandatory Phase 0 Acceptance (visible Chrome window with YOUR real camera & real mic):**
  1. Permission-denied state verified in Chrome.
  2. **1-minute dry run first**, including MP4 export (Opus → AAC via separate-process FFmpeg where needed) and `<video>` playback + seeking check.
  3. **10-minute (`600 s`) continuous take** with UI prompts to clap near **`0:10`**, **`5:00`**, and **`9:50`** so drift can be measured across time (`max(|drift|) < 100 ms`). Verify real camera resolution/fps, dropped frames, JS heap trend, clean FFmpeg decode, and `<video>` seeking.
  4. **Separate short take — unexpected track end:** trigger `track.onended` mid-take → verify take is finalized, flushed, saved, playable, and plain-word notice names which track ended.
  5. **Separate short take — tab kill recovery:** record ≥ 15 s → force-close tab (no `stop()`) → reopen origin → Recover & Play → verify playable file & tail loss.
  6. Report a measured result for **every** pass criterion. If any criterion fails, stop and show the failure — **never loosen the threshold**.
- Save screenshots + measured table (with **GPU: "not measured"**) into `docs/DECISIONS.md` and `docs/PHASE_0_REPORT.md` to lock Pipeline B vs Pipeline A for Phase 1.

---

## 3. Open Checks Before Commit 1

1. **Package manager:** OK to use **`pnpm`** (already installed at `11.7.0`) for `firsttake` so selective `sharp` exclusion works cleanly with a strict lockfile, or prefer `npm`?
2. **Real camera/mic session:** Confirm you'll be at the laptop to grant Chrome camera/mic permission and clap 3 times during the 10-minute visible-Chrome acceptance test (Commit 8).
3. **Node 26 LTS install via `nvm`:** Currently only `system` (`v25.5.0`) is installed in `~/.nvm`. OK for me to run `nvm install 26` once you approve Phase 0?
