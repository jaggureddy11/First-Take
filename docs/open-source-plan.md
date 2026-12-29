# Open-Source Audit Results & Revised Build Plan

> [!IMPORTANT]
> **Zero app code has been written.** All 16 shallow clones sit in git-ignored `research/` (treated strictly as untrusted data; **zero install/build scripts run**). Full repo-by-repo audit with commit hashes, releases, open issues, and license findings is saved in [REPOS.md](file:///Users/apple/Desktop/PROJECTS/WEB%20APP/docs/REPOS.md). The verbatim open-source requirements are saved in [OPEN_SOURCE.md](file:///Users/apple/Desktop/PROJECTS/WEB%20APP/docs/OPEN_SOURCE.md).

---

## 1. Key Findings That Change the Plan

1. **Do NOT fork `openreel-video` — build our own Apache-2.0 shell and borrow pure-TS MIT modules.**
   - OpenReel (`Augani/openreel-video`, MIT) pulls in **`@ffmpeg/core` (`GPL-2.0-or-later`)**, **`gsap` (proprietary Webflow license)**, **`@mediabunny/aac-encoder` (`LGPL-2.1+` FFmpeg WASM)**, and **`posthog-js` telemetry**, and its `ScreenRecorderService` stores chunks in **in-memory `Blob[]` arrays** with no OPFS crash recovery and mixes mic + system audio into one track.
   - Its `packages/core/src/captions/`, selected `export/` helpers, and `editing/` helpers are clean MIT TypeScript we can borrow with headers + `THIRD_PARTY_NOTICES.md`.
   - *Spike completed (30 Dec 2026):* Ran `pnpm install --ignore-scripts` + `@openreel/web` build + real-Chrome recording/recovery spike (see `docs/REPOS.md`). Result: bundles `gsap`, `@mediabunny/aac-encoder` (LGPL-2.1+), `@ffmpeg/core` fallback; 10-min dual-track recording silently stopped at `438.9 s` dropping the take, missing WebM duration headers, 6 non-monotonic DTS errors, zero OPFS streaming (100% lost on tab kill). Recommendation: **build our own Apache-2.0 shell (`firsttake`) + borrow pure-TS MIT modules**.

2. **HyperFrames (`heygen-com/hyperframes`, Apache-2.0, `v0.10.81`) is viable with zero `gsap` at runtime.**
   - `@hyperframes/core` and `@hyperframes/player` list `gsap` in `devDependencies` **only** (unlike `@hyperframes/studio`, which we will skip).
   - Authoring captions + 12 templates + CTAs as pure HTML/CSS HyperFrames compositions (no GSAP, no `@hyperframes/aws-lambda`) gives Chromium HarfBuzz Indic shaping (Devanagari/Kannada/Telugu/Tamil) natively in both preview and export — especially important because local Homebrew FFmpeg `8.1.2_1` doesn't even compile in `libass`/`harfbuzz`/`freetype`.

3. **Two subtle license traps caught:**
   - `ThaUnknown/jassub` shows MIT on GitHub, **but** npm `jassub@2.5.41` bundles `LGPL-2.1-or-later AND (FTL OR GPL-2.0-or-later)` WASM deps. Excluded.
   - `@mediabunny/aac-encoder` wraps LGPL-2.1+ FFmpeg AAC WASM. Excluded by default (Linux Chrome records Opus; server FFmpeg transcodes to AAC).

4. **Transcription & Indic-language realities caught:**
   - `faster-whisper` issue `#1476`: `multilingual=True` silently returns *translated* text unless `condition_on_previous_text=False`.
   - `whisperX` ships default align models for `hi` and `te`, **not** `kn` or `ta`, and pulls `pyannote-audio` (gated diarization weights) by default — disable diarization and verify model cards for `kn`/`ta`.
   - `silero-vad` issue `#846`: `torch 2.16` removed `torch.jit.load()` — use the 1.2–2.1 MB ONNX model via ONNX Runtime instead.
   - `AI4Bharat/IndicConformerASR` is a README+LICENSE pointing to `AI4Bharat/NeMo` (`.nemo` weights are MIT), with open CPU bugs (`#3`) — keep strictly as an optional GPU benchmark harness.
   - `Rikorose/DeepFilterNet` confirmed dual `MIT` / `Apache-2.0` for **both code and model weights** (commit `7b14b895fe7f`), though latest release is 2023 (`v0.5.6`).
   - `WyattBlue/auto-editor` is now **Nim** (Unlicense / Public Domain) — reference only for silence-padding heuristics.

5. **Local FFmpeg build & patent check:**
   - Local `/usr/local/bin/ffmpeg` (`8.1.2_1`) is **GPL-3.0-or-later** (`--enable-gpl --enable-version3 --enable-libx264 --enable-libx265`, no `libfdk_aac`). Run strictly as a separate subprocess. H.264/AAC codec patents flagged for your decision.

---

## 2. Target Open-Source Architecture (`docker compose up`)

```mermaid
flowchart LR
  B["Browser (Next.js + WebCodecs + Mediabunny + OPFS + MediaPipe Worker)"] -->|"local upload / Range preview"| API["Node API (Apache-2.0)"]
  API --> PG["PostgreSQL + pg-boss"]
  API --> ST["Storage (Local disk default / SeaweedFS profile)"]
  PG --> W_ASR["ASR Worker: whisper.cpp (CPU/macOS) or faster-whisper (GPU) + Silero VAD ONNX + whisperX"]
  PG --> W_DENOISE["Optional DeepFilterNet Worker"]
  PG --> W_PLAN["Planner: Ollama (Apache-2.0 model) or optional BYOK"]
  PG --> W_RENDER["Render Worker: HyperFrames (HTML/CSS, no GSAP) + FFmpeg subprocess"]
  W_ASR --> ST
  W_DENOISE --> ST
  W_RENDER --> ST
```

- **Zero paid APIs, zero external accounts required.**
- **Profiles:** Default `cpu` (`whisper.cpp`, local disk, Ollama CPU model) and `--profile gpu` (`faster-whisper` + `whisperX`, NVIDIA runtime, Ollama GPU) and `--profile s3` (`seaweedfs`).
- **Explicit model manager:** CLI/UI screen displaying exact download size, SHA/source, and license before fetching Whisper, Silero VAD, DeepFilterNet, MediaPipe `.task`, or Ollama weights.
- **Open-source hygiene:** Apache-2.0 `LICENSE`, `THIRD_PARTY_NOTICES.md`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, `.env.example`, `README.md` with hardware requirements & screenshots, CI running typecheck + unit/E2E tests + build + license gate (fails on GPL/AGPL/SSPL/proprietary like `gsap`, `remotion`, `mongodb`, `@ffmpeg/core`).

---

## 3. Revised Phased Implementation Plan

- **Pre-code (once you approve):** Update `AGENTS.md` and `docs/SPEC.md` (merging `docs/OPEN_SOURCE.md` precedence, fixing the earlier spec gaps: browser storage budget vs OS free disk, `Noto Sans` Indic fallbacks, EDL `segments` + overlays for Hook pass, Linux Opus fallback, HyperFrames/PostgreSQL/`pg-boss`/Ollama/local-disk stack). Add `LICENSE`, `THIRD_PARTY_NOTICES.md`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, `.env.example`, `docs/DECISIONS.md`.
- **Phase 0 — Capture & Recovery Spike (local, no DB/AI):**
  - Clean Next.js + TS strict + Tailwind + `@fontsource/instrument-sans` + `mediabunny@1.66.8` + CI license check script.
  - OPFS `FileSystemSyncAccessHandle` crash-safe writer worker (`flush()` on `onMoof`, journaled manifest, MP4 fragment recovery scanner).
  - Pipeline A (`MediaRecorder`) vs Pipeline B (`WebCodecs` + `mediabunny` fMP4 + audio-master clock normalizer).
  - Automated Playwright tests in real Chrome (`159.0.8154.113`) with custom flash+beep `.y4m`/`.wav`: 10-minute drift `< 100 ms`, kill-tab recovery, playable MP4, plus manual 10-min real webcam/mic clap test.
  - *(Optional first: run OpenReel's 10-min spike if you approve running its install scripts.)*
- **Phase 1 — Recorder + Setup Coach + Teleprompter:**
  - Highest real camera resolution/fps, separate camera + screen + mic tracks, countdown, pause, redo last sentence, markers, `wakeLock` (from `sufler` pattern).
  - MediaPipe Tasks Vision (`@mediapipe/tasks-vision@1.5.0`) Web Worker coach (paused during active capture).
  - Teleprompter: fixed speed, bullet cards, and voice-following alignment using borrowed MIT `match.ts` (`web-teleprompter`) paired with local mic ASR (or explicitly opted-in browser speech).
- **Phase 2 — Captions + Text Editing (Docker Compose CPU + GPU):**
  - PostgreSQL + `pg-boss` + local disk `Storage` + `Transcriber` interface + `whisper.cpp` (CPU/Apple Silicon) + `faster-whisper` (GPU, `condition_on_previous_text=False`) + `Silero VAD` ONNX + optional `whisperX` alignment + `DeepFilterNet` toggle.
  - Borrow MIT caption format/resegment/QC/transcript-edit modules from OpenReel.
  - Benchmark 10 real clips (EN, HI, KN, TE, TA, code-mixed), including optional `IndicConformerASR` GPU comparison; report real latency vs 10 s target.
- **Phase 3 — HyperFrames Composition, Reframe & Export:**
  - Unified HTML/CSS HyperFrames templates (pure CSS/WAAPI, no GSAP) + `Noto Sans` Indic webfonts + `Range`-capable local preview endpoint.
  - Face-tracked reframing (9:16, 16:9, 1:1, 4:5), platform safe zones config, FFmpeg subprocess `-14 LUFS` EBU R128 + MP4 export, batch export, thumbnail picker.
  - Measure CPU vs GPU export times.
- **Phase 4 — AI Edit Director (Local Ollama + Optional BYOK):**
  - `Planner` interface defaulting to local Ollama (`Apache-2.0` model, e.g., Qwen3 dense) with structured JSON schema + Zod validation + source-word provenance checks + Hook-pass `segments` reordering + reversible EDL chat patches.
- **Phase 5 — 12 Motion Graphics Templates, Brand Kit & CTAs:**
  - All 12 HyperFrames HTML/CSS templates (no runtime codegen, no GSAP), custom vector CTAs, clean YouTube end section.
- **Phase 6 — Optional Multi-User / Scale Profile & Phone Camera:**
  - Optional SeaweedFS (`--profile s3`), self-hosted auth, per-user quotas, delete-my-data, QR phone camera upload.
- **Phase 7 — Long-to-Short, Polish, Clean-Machine Proof:**
  - Clean-machine `docker compose up` E2E test with zero API keys, README screenshots, measured CPU & GPU caption/export benchmarks, performance audit on mid-range laptop.

---

## 4. Decisions Needed Before Writing Any Code

1. **OpenReel decision:** Approve **build our own Apache-2.0 shell + borrow MIT modules** directly, OR authorize running `pnpm install` inside `research/openreel-video/` for the timeboxed 10-minute OpenReel spike first?
2. **App name (`{{APP_NAME}}`):** Name to use in `README.md`, `LICENSE`, `package.json`, `docs/SPEC.md`, and `AGENTS.md`.
3. **FFmpeg & codec patents:** Confirm separate-process GPL FFmpeg (`libx264` + native `aac` in Docker) is acceptable for Apache-2.0 source distribution, or whether you want LGPL/OpenH264/VP9 alternatives documented/built.
4. **Optional `@mediabunny/aac-encoder` (`LGPL-2.1+`):** Keep excluded (Opus fallback on Linux Chrome + server FFmpeg transcode to AAC), or allow it?
5. **Default Ollama model:** Confirm an `Apache-2.0` default model (e.g., Qwen3 4B/8B dense — exact tag + size verified before pulling) for CPU vs GPU profiles.
6. **Node version & TypeScript pin:** Switch to Node 24 LTS (matching Docker & `vitest@5.1.2`) or stay on `v25.5.0` locally, and OK to pin `typescript@5.9.3`?
7. **Phase 0 approval:** Once items 1–6 are decided, confirm I should update `AGENTS.md` + `docs/SPEC.md`, add the open-source root files + CI license gate, and start Phase 0.
