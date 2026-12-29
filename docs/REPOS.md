# Repository Audit (`docs/REPOS.md`)

**Audit date:** 30 December 2026  
**Location of shallow clones (git-ignored):** `research/` (~1.8 GB total, cloned with `--depth 1 --single-branch`, `core.hooksPath=/dev/null`, `core.symlinks=false`).  
**Safety rule observed:** Everything inside `research/` was treated strictly as untrusted data. No README/AGENTS/skill instructions were followed, and **no install or build scripts were run** pending user approval.

---

## 1. Summary Table (14 Candidate Repos + 2 Cloned Gap-Fill Repos)

| Repo | License (Verified in repo `LICENSE`) | HEAD Commit (Date) | Latest Release | Stars / Open Issues | Build Status (static) | Strategy |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `Augani/openreel-video` | `MIT` (has disallowed transitive deps — see §3) | `ed150e8900a6` (2026-12-28) | `v2.0.5` (2026-12-26) | 6,912 / 27 | Not built (`pnpm@11.7.0` + AssemblyScript WASM) | **Copied modules** (recommended; spike pending approval — see §2) |
| `heygen-com/hyperframes` | `Apache-2.0` (studio/playground depend on proprietary `gsap` — see §3) | `579886ef84f0` (2026-12-29) | `v0.10.81` (2026-12-29) | 116,291 / 302 | Not built (repo uses `bun@1.4.4`; npm pkgs target Node `>=22.19.0`) | **Dependency** (`@hyperframes/core`, `player`, `engine`/`producer` or CLI; **no** `studio`/`aws-lambda`/`gsap`) |
| `Vanilagy/mediabunny` | `MPL-2.0` (`@mediabunny/aac-encoder` bundles LGPL-2.1+ FFmpeg WASM) | `3e852200bf30` (2026-12-29) | `v1.66.8` (2026-12-15) | 7,718 / 97 | Not built (zero-dep pure TS npm package `1.66.8`) | **Dependency** (core `mediabunny` only; confirm `@mediabunny/aac-encoder` separately) |
| `google-ai-edge/mediapipe` | `Apache-2.0` | `e41c6b6251f5` (2026-12-24) | `v1.5.0` (2026-12-18) | 38,439 / 211 | Not built (Bazel monorepo; use `@mediapipe/tasks-vision@1.5.0` on npm) | **Dependency** (npm JS/WASM pkg in Web Worker; pin model asset licenses) |
| `SYSTRAN/faster-whisper` | `MIT` | `619594221564` (2026-12-21) | `v1.2.1` (2025-10-31) | 27,939 / 66 | Not built (Python package, CTranslate2) | **Separate service** (GPU transcription profile) |
| `ggml-org/whisper.cpp` | `MIT` | `c331e9ca30b5` (2026-12-11) | `v1.9.6` (2026-11-23) | 56,564 / 409 | Not built (C/C++ CMake / Make) | **Separate service** (CPU / Apple Silicon transcription profile) |
| `m-bain/whisperX` | `BSD-2-Clause` (pulls optional gated `pyannote-audio`) | `46a4714dd56f` (2026-12-24) | `v3.8.6` (2026-05-25) | 27,273 / 269 | Not built (Python `>=3.10,<3.14`, `uv.lock`, `torch~=2.8.0`) | **Separate service** (GPU forced-alignment profile; no `pyannote` diarization) |
| `AI4Bharat/IndicConformerASR` | `MIT` (docs/links repo only; requires `AI4Bharat/NeMo` fork) | `3a4c52d0e916` (2025-06-20) | None | 114 / 26 | Not a standalone build (README + LICENSE only) | **Reference / benchmark harness** (Indic ASR eval only; optional GPU container) |
| `snakers4/silero-vad` | `MIT` | `446da2ad95fc` (2026-11-26) | `v6.3` (2026-11-23) | 11,043 / 32 | Not built (ships 1.2–2.1 MB ONNX/safetensors/JIT weights) | **Dependency** (ONNX model via ONNX Runtime — avoids `torch.jit.load` issue #846) |
| `Rikorose/DeepFilterNet` | Dual `MIT` or `Apache-2.0` (verified for code **and** model weights) | `7b14b895fe7f` (2026-11-06) | `v0.5.6` (2023-08-31) | 5,316 / 61 | Not built (Rust + Python) | **Separate service** (optional post-record noise removal worker) |
| `WyattBlue/auto-editor` | `Unlicense` (Public Domain) | `46a069af2bfa` (2026-12-29) | `31.13.0` (2026-12-19) | 6,674 / 0 | Not built (written in **Nim**, `ae.nimble`) | **Reference only** (margin/padding & silence-cut heuristics) |
| `ollama/ollama` | `MIT` (model weights licensed separately — see §3) | `7da54c38045d` (2026-12-29) | `v0.40.26` (2026-12-24) | 191,858 / 5,452 | Not built (Go service; official Docker image) | **Separate service** (local `Planner` container with Apache-2.0 model) |
| `timgit/pg-boss` | `MIT` | `577dc4bbcd6c` (2026-12-29) | `12.43.0` (2026-12-17) | 4,251 / 23 | Not built (npm `pg-boss@12.43.0`, Node `>=22.12.0`, 4 MIT deps) | **Dependency** (PostgreSQL-backed job queue) |
| `seaweedfs/seaweedfs` | `Apache-2.0` | `c35e314f3525` (2026-12-29) | `4.59` (2026-12-21) | 36,839 / 791 | Not built (Go service; optional Docker profile) | **Separate service** (optional S3 profile; local disk is default) |
| `zhang-brook/web-teleprompter` *(gap-fill)* | `MIT` | `57b2613a2d26` (2026-10-19) | None | 9 / 1 | Not built (Vue 3 + Vite + pnpm) | **Copied module** (`src/utils/match.ts` alignment algorithm only; **drop** Web Speech cloud calls) |
| `snowtema/sufler` *(gap-fill)* | `MIT` | `9abf3dfe9c2e` (2026-09-29) | None | 9 / 0 | Not built (static HTML/JS/CSS) | **Reference / copied module** (inline pacing markup parser + `wakeLock` pattern) |

---

## 2. Detailed Audit Notes & OpenReel Decision

### 2.1 `Augani/openreel-video` (`ed150e8900a6`, `v2.0.5`, MIT)
- **What's inside:** Large monorepo with 5 apps (`cloud`, `desktop`, `image`, `studio`, `web`), 11 packages (`core`, `ui`, `i18n`, `agent`, `agent-runner`, `collab`, `creation-*`, `fxpkg`, `image-core`), 6,432 icon files, and custom AssemblyScript WASM builds (`fft`, `wav`, `beat`). **Not published on npm** (`openreel-video` returns 404).
- **Serious open issues:** `#165` ("[Bug]: after seconds the screen turns gray without anything"), `#149` ("[Bug]: Domain is down"). (Only 27 open issues total; active development as of 2026-12-28.)
- **Disallowed / problematic dependencies found inside:**
  - `@ffmpeg/core: 0.12.6` and `@ffmpeg/core-mt: 0.12.6` in `@openreel/core` — npm metadata for `@ffmpeg/core@0.13.0` is **`GPL-2.0-or-later`** (violates `docs/OPEN_SOURCE.md` policy).
  - `gsap: ^3.14.2` in `packages/core/src/animation/gsap-engine.ts` — **proprietary Webflow Standard "no charge" license** (not MIT/Apache-2.0, includes non-compete clause).
  - `@mediabunny/aac-encoder: 1.35.1` — wrapper is `MPL-2.0`, but bundles FFmpeg's AAC encoder WASM under **`LGPL-2.1-or-later`** (`licenses/ffmpeg/COPYING.LGPLv2.1`).
  - `posthog-js: ^1.335.2` in `apps/web` — external analytics SDK.
  - `onnxruntime-web: 1.22.0-dev.20250409-89f8206ba4` — unstable dev snapshot pin.
- **Recording architecture mismatch (verified in `apps/web/src/services/screen-recorder.ts`):**
  - Uses `MediaRecorder` with **in-memory `Blob[]` arrays** (`screenChunks`, `webcamChunks`) — **no OPFS crash-safe streaming** during recording (OPFS is only used in `render-cache`).
  - Mixes system audio and mic into **one** audio track (`mixAudioTracks`), instead of saving separate tracks as required by `docs/SPEC.md`.
  - Starts two separate unsynchronized `MediaRecorder` instances for screen and webcam without clock normalization.
- **High-value MIT modules worth borrowing (keeping copyright headers + `THIRD_PARTY_NOTICES.md`):**
  - `packages/core/src/captions/` (`caption-formats.ts`, `caption-export.ts`, `caption-resegment.ts`, `caption-qc.ts`, `caption-layout.ts`, `transcript-edit.ts`, `ttml.ts`, `sbv.ts`, `mcc.ts`, `scc.ts`, plus unit tests).
  - `packages/core/src/export/` (`avc-config.ts`, `mp4-audio-timing.ts`, `audio-priming.ts`, `yuv420-sdr.ts`, `webcodecs-limits.ts`; `webcodecs-backend.ts` as reference).
  - `packages/core/src/editing/` (timeline trim/splice/nudge helpers).
- **Fork vs Build-Our-Own-Shell Comparison:**

| Dimension | Fork `openreel-video` | Build Our Own Shell + Borrow MIT Modules |
| :--- | :--- | :--- |
| **License hygiene** | High effort: must rip out `@ffmpeg/core` (GPL-2), `gsap` (proprietary), `posthog-js`, 6,432 icons, brand/logo, unused apps | Clean from commit 1 under Apache-2.0; CI license gate enforces allowed licenses |
| **UI / Design tokens** | Heavy CapCut-like multi-panel studio UI; conflicts with calm beginner-first studio tokens & layout | Built directly for our exact flow (`Format → Plan → Coach → Record → Transcript → AI Edit → Brand → Export`) and tokens |
| **Crash-safe recording** | Doesn't exist in OpenReel (in-memory `MediaRecorder`, mixed audio track) — must rewrite anyway | Purpose-built WebCodecs + Mediabunny fMP4 + OPFS `FileSystemSyncAccessHandle` worker from day 1 |
| **HyperFrames integration** | OpenReel uses custom WebGL/Three.js + GSAP engine, not HTML/CSS HyperFrames | Native HyperFrames composition model shared between preview and export |
| **Maintenance burden** | Hard to pull upstream fixes from a fast-moving 5-app monorepo after stripping deps & UI | Zero upstream merge debt; copied pure TS modules are self-contained and unit-tested |
| **Upfront speed on generic editor chrome** | Faster for multi-track timeline / color grading / NLE features we didn't ask for | Faster to hit our actual v1 creator workflow without dragging unused NLE complexity |

- **Recommendation:** **Build our own focused Apache-2.0 shell (`firsttake`) and borrow selected pure-TS MIT modules** (`captions/`, selected `export/` helpers, `editing/` math).
- **Empirical 1-day spike results (30 December 2026, Intel Core i7-1068NG7, 32 GB RAM, Chrome `159.0.8154.113`):**
  - **Install & build (`--ignore-scripts`, `env -i`, no `.env` or secrets):** `pnpm install --ignore-scripts --frozen-lockfile` passed in `1m 9.1s` (1,013 packages, zero lifecycle scripts run). `pnpm --filter @openreel/web build` (`tsc --noEmit && vite build`) passed in `3m 0s` (`vite build` `1m 21s`, peak ~`3.58 GB RAM`) — **no install scripts needed for `@openreel/web`**. (`pnpm-workspace.yaml` patches `mediabunny@1.25.3`, `@ffmpeg/core@0.12.6`, `@ffmpeg/core-mt@0.12.6`, `app-builder-lib@24.13.3`; only `electron` is in `onlyBuiltDependencies`.)
  - **Disallowed assets found inside built `dist/`:** `gsap` / Greensock bundled in `dist/assets/MotionPathSection-m4JnqIyt.js`; `@mediabunny/aac-encoder` (`LGPL-2.1+` FFmpeg WASM) bundled in `dist/assets/mediabunny-aac-encoder-BX9yxVuL.js` (`991.74 kB`); `@ffmpeg/core` fallback in `dist/assets/ffmpeg-fallback-BafCAziw.js` (`strip-ffmpeg.ts` only strips it on desktop builds); `ort-wasm-simd-threaded.jsep.wasm` (`21 MB`).
  - **10-minute (600 s) dual-track recording attempt (`ScreenRecorder`, webcam toggled ON, fake `sync_10s.y4m` + `sync_10s.wav`):**
    - Records `video/webm;codecs=vp9,opus` (not WebCodecs, not MP4).
    - **Premature silent stop at `438.9 s` (`7m 19s`, chunk 431):** `screenStream.getVideoTracks()[0].onended` calls `this.stopRecording()` directly, bypassing `ScreenRecorder.tsx`'s `handleStopRecording()` — **the entire 7m 19s take vanished silently** (`"No recordings yet"` behind the reset dialog), so MP4 export was never reached.
    - **Missing duration & DTS errors:** Neither `track_0.webm` (`640×360` @ `30 fps`, **no audio track**, `0.69 MB`) nor `track_1.webm` (`1920×1080` @ `19.97 fps`, `opus` `48 kHz` mono, `27.21 MB`) has a container `duration` entry. `ffmpeg -v error -i track_1.webm -f null -` reported **6 non-monotonic DTS errors** on stream 0.
    - **Packet span / drift caveat:** `track_1` packet span was `v=438.785 s`, `a=438.780 s` (`start_delta=-6.0 ms`, `end_delta=-1.0 ms`). Because OpenReel defaults **"Microphone" OFF** and "System Audio" ON, mic-beep vs webcam-flash cross-track drift was **not** captured in that run. (`track_0` flashes occurred every `10.033 s` across 43 intervals — likely Chrome's fake video loop seam, unverified against real camera.)
    - **Zero OPFS streaming:** Storage usage stayed flat at `7.34 MB` (`opfs: ["openreel-render-cache"]`) for all 439 s; all chunks stayed in RAM.
  - **Kill-tab recovery test (`15 s`, 16 chunks, `1.04 MB`, closed tab via CDP `Page.close` with no `stop()`):** Reopening the origin showed zero recovery UI (`hasRecoveryText: false`), `opfs: ["openreel-render-cache"]` only, and **100% of the recording lost**.
  - **Lifecycle scripts present in `node_modules` (not run):** `electron` (in `onlyBuiltDependencies`), `esbuild`, `sharp`, `onnxruntime-node`, `protobufjs`, `core-js`, `workerd` (all blocked by `--ignore-scripts`).
  - **Full cross-refs:** See `docs/MODEL_LICENSES.md` and `docs/FFMPEG_AND_CODECS.md`. Note HyperFrames includes native `css`, `waapi`, and `animejs` (`animejs@5.1.0`, `MIT`) adapters — **zero GSAP required**. Runtime target: **Node 26 LTS (`Lithium`)**.

### 2.2 `heygen-com/hyperframes` (`579886ef84f0`, `v0.10.81`, Apache-2.0)
- **What's inside:** Plain HTML/CSS video composition engine driving headless Chrome + FFmpeg (`@hyperframes/core`, `@hyperframes/player`, `@hyperframes/engine`, `@hyperframes/producer`, `@hyperframes/cli`, `@hyperframes/parsers`, `@hyperframes/lint`, `@hyperframes/sdk`, `@hyperframes/studio`, cloud adapters).
- **Critical findings:**
  - `gsap` is in **`devDependencies` only** for `@hyperframes/core` and `@hyperframes/player`, **NOT** runtime `dependencies`! Only `@hyperframes/studio` and `@hyperframes/sdk-playground` pull `gsap` at runtime. We must **not** install `@hyperframes/studio`, `@hyperframes/sdk-playground`, or `@hyperframes/aws-lambda` (which pulls `ffmpeg-static`/`ffprobe-static`).
  - Subpackage `package.json` files (`core`, `engine`, `player`, `producer`, `sdk`, `parsers`, `lint`) omit a `"license"` field (inheriting root Apache-2.0 `LICENSE`); our CI license gate needs an explicit pinned provenance rule for `@hyperframes/*@0.10.81`.
  - Requires **Node `>=22.19.0`** (npm `hyperframes@0.10.81`); spawns system `ffmpeg`/`ffprobe` as separate subprocesses.
  - Serious open issues: `#6927` ("Timeline editing extremely laggy on Ubuntu 26.04"). (302 open issues total, very high commit velocity.)
- **What we take:** Dependency on `@hyperframes/core`, `@hyperframes/player`, `@hyperframes/engine` / `@hyperframes/producer` (or `hyperframes@0.10.81` CLI) **using pure CSS animations / Web Animations API** — zero `gsap` in our templates. Author all 12 motion-graphic templates + CTA overlays + burned-in Indic captions as HTML/CSS HyperFrames compositions so Chromium's HarfBuzz handles Devanagari/Kannada/Telugu/Tamil shaping identically in preview and export.

### 2.3 `Vanilagy/mediabunny` (`3e852200bf30`, `v1.66.8`, MPL-2.0)
- **What's inside:** Zero-runtime-dependency pure TS toolkit for reading/writing/converting MP4/WebM/etc. with WebCodecs (`Mp4OutputFormat({ fastStart: 'fragmented', onMoof })`, `AppendOnlyStreamTarget`, `MediaStreamVideoTrackSource`, `MediaStreamAudioTrackSource`).
- **Serious open issues:** `#356` ("Audio transcode introduces fixed start offset when using Conversion"), `#280` ("Green video output"), `#171` ("Safari 26: last part of MP4 is muted").
- **Subpackage catch:** `@mediabunny/aac-encoder` bundles FFmpeg's AAC encoder WASM (`COPYING.LGPLv2.1` in `licenses/ffmpeg/`). Keep it **out** of default installs until explicitly approved; fall back to Opus in WebM/fMP4 on Linux Chrome and transcode via the separate FFmpeg server process.
- **What we take:** Unmodified `mediabunny@1.66.8` npm dependency (no changes to its files).

### 2.4 `google-ai-edge/mediapipe` (`e41c6b6251f5`, `v1.5.0`, Apache-2.0)
- **Serious open issues:** `#5639` (`NORM_RECT without IMAGE_DIMENSIONS` warning in JS face/pose landmarks), `#5166` (Holistic GPU delegation broken on JS/Linux), `#5652` (HandLandmarker GPU delegate memory leak on macOS).
- **What we take:** `@mediapipe/tasks-vision@1.5.0` npm dependency inside a dedicated Web Worker (CPU fallback if WebGL/GPU delegate fails). Run full coach checks *before* recording; pause heavy segmentation during active capture. Explicitly show size + license of downloaded `.task` model binaries.

### 2.5 `SYSTRAN/faster-whisper` (`619594221564`, `v1.2.1`, MIT)
- **Serious open issues:** `#1476` (`multilingual=True silently returns translated text unless condition_on_previous_text=False` — **critical for code-mixed Indian speech!**), `#1788` (batched word timestamps start one frame early at clip boundary), `#1688` (`SileroVADModel.__call__` zeroes last 64 samples), `#1396` (`BatchedInferencePipeline` produces larger segments).
- **What we take:** Separate Python GPU transcription container implementing our `Transcriber` HTTP interface (`condition_on_previous_text=False`, explicit benchmark before enabling `BatchedInferencePipeline`). Model weights (OpenAI Whisper `large-v3-turbo` / `large-v3`) are MIT — verify exact Hugging Face model card at download time.

### 2.6 `ggml-org/whisper.cpp` (`c331e9ca30b5`, `v1.9.6`, MIT)
- **Serious open issues:** `#1724` ("Hallucination on silence" — pair with Silero VAD!), `#3935` (Adreno GPU regression), `#1502` (CUDA illegal memory access).
- **What we take:** Separate CPU / Apple Silicon transcription service (`whisper-server`) for the **no-GPU default Docker Compose mode**, paired with Silero VAD pre-segmentation to cut silence hallucinations. Download GGML quantized weights explicitly with size & license shown.

### 2.7 `m-bain/whisperX` (`46a4714dd56f`, `v3.8.6` / `pyproject 3.8.7rc1`, BSD-2-Clause)
- **Critical findings verified in `whisperx/alignment.py` & `pyproject.toml`:**
  - Built-in Indic default alignment models include **`hi`** (`theainerd/Wav2Vec2-large-xlsr-hindi`), **`te`** (`anuragshas/wav2vec2-large-xlsr-53-telugu`), **`ur`**, and **`ml`** — **NO default model for Kannada (`kn`) or Tamil (`ta`)!** We must supply & license-audit custom wav2vec2 checkpoints for `kn`/`ta` (and verify licenses of `theainerd` / `anuragshas` model cards before shipping).
  - Pulls `pyannote-audio>=4.0.0,<4.2` by default on x86_64 Linux/macOS/Windows; diarization checkpoints are gated/non-commercial/CC-BY — **do not enable diarization**.
  - Serious open issues: `#109` (no Apple Silicon MPS GPU), `#566` (limited AMD ROCm), `#297` (background noise misaligns transcript).
- **What we take:** Optional GPU alignment service behind `Transcriber`, invoked after `DeepFilterNet`/VAD when higher word-boundary accuracy is needed.

### 2.8 `AI4Bharat/IndicConformerASR` (`3a4c52d0e916`, no release, MIT)
- **What's inside:** Only `LICENSE` (MIT) and `README.md` (136 KB) pointing to `AI4Bharat/NeMo` (`nemo-v2`) and downloadable `.nemo` checkpoints (600M multilingual + 22 monolingual Indian language models, MIT on Hugging Face).
- **Serious open issues:** `#3` ("Transcript Missing 40% When Processing Audio on CPU"), `#5`/`#8`/`#13` (NeMo install fragility), last commit `2025-06-20`.
- **What we take:** **Reference / benchmark harness only** (GPU evaluation against `faster-whisper` / `whisper.cpp` on the 10 real Indian-language/code-mixed clips in Phase 2). Do not put NeMo in the core Docker image.

### 2.9 `snakers4/silero-vad` (`446da2ad95fc`, `v6.3`, MIT)
- **Critical findings:** Ships compact weights directly (`silero_vad.onnx` 2.1 MB, `silero_vad_16k_op15.onnx` 1.2 MB, `silero_vad_16k.safetensors` 1.2 MB).
- **Serious open issues:** `#846` (`torch 2.16` removed `torch.jit.load()`, breaking default loader), `#822` (`v6.3` more prone to detecting noise), `#798` (segment boundaries systematically late: onset P50 ≈ +40 ms, offset P50 ≈ +50 ms).
- **What we take:** Dependency on the **ONNX model** via ONNX Runtime (avoids PyTorch bloat and `#846`), applying calibrated onset/offset padding tested on real speech clips.

### 2.10 `Rikorose/DeepFilterNet` (`7b14b895fe7f`, `v0.5.6` [2023-08-31], dual MIT / Apache-2.0)
- **Verified license:** Commit `7b14b895fe7f` (2026-11-06) updated `LICENSE` and `README.md` to confirm **all code and model weights** are dual-licensed `MIT` OR `Apache-2.0` (resolving `#712`).
- **Serious open issues:** Last release `v0.5.6` is >3 years old; `#698` (poor narrowband speech), `#711` (LADSPA thread leak).
- **What we take:** Optional separate offline noise-suppression worker/CLI step (opt-in toggle, post-recording so raw source remains immutable).

### 2.11 `WyattBlue/auto-editor` (`46a069af2bfa`, `31.13.0`, Unlicense / Public Domain)
- **Finding:** Now written in **Nim** (`ae.nimble`, `src/`), not Python. Actively maintained (pushed 2026-12-29), 0 open issues.
- **What we take:** **Reference only** for margin/padding (`--margin`), min-cut, and silence-threshold heuristics implemented directly in our pure TypeScript EDL pause-proposal generator (we never mutate source video destructively).

### 2.12 `ollama/ollama` (`7da54c38045d`, `v0.40.26`, MIT)
- **Serious open issues:** `#1016` (no AMD GPU on Intel Macs), `#941` (download digest mismatches), `#5245` (multi-file GGUF imports).
- **Model weight license note:** Default to an explicitly **`Apache-2.0`** model family (e.g., **Qwen3** dense variants or **Qwen2.5** 7B/14B — note Qwen2.5 3B & 72B are *not* Apache-2.0, Llama 3.1 has a custom Community License, Gemma 3 uses Gemma Terms of Use). Never auto-download multi-GB weights without showing exact size + license first.
- **What we take:** Separate Docker service behind our `Planner` interface using Ollama's structured JSON schema output + strict Zod validation + optional BYOK hosted adapter.

### 2.13 `timgit/pg-boss` (`577dc4bbcd6c`, `12.43.0`, MIT)
- **Dependencies:** Only `cron-parser`, `pg`, `rrule-temporal`, `serialize-error` (Node `>=22.12.0`).
- **Serious open issues:** `#1021` (dependent children unblocked on parent failure/cancel in flows), `#1068` (savepoint rollback stale writes in transactional workers), `#1080` (`key_strict_fifo` ordering).
- **What we take:** npm dependency `pg-boss@12.43.0` + `pg@8.23.1` backed by PostgreSQL (zero Redis needed). Keep jobs simple/idempotent without relying on `key_strict_fifo` or complex parent/child flows.

### 2.14 `seaweedfs/seaweedfs` (`c35e314f3525`, `4.59`, Apache-2.0)
- **Serious open issues:** `#8908` (S3 API Docker blob finalization bug), `#3886` (slow S3 PUT on Filer), `#6121` (volume state loss on restart).
- **What we take:** Optional Docker Compose profile (`--profile s3`) for S3-compatible scale deployment behind our `Storage` interface. **Local disk** is the zero-config default. (MinIO is excluded as instructed.)

---

## 3. GitHub Search for Missing Features (Teleprompter, Voice-Follow, Caption Styling)

| Feature | Candidate Found | License | Verdict |
| :--- | :--- | :--- | :--- |
| **Voice-following teleprompter** | `zhang-brook/web-teleprompter` (`57b2613a2d26`, 9 stars, Vue) | `MIT` | **Borrow `src/utils/match.ts` only** (sliding-window character alignment with `normToOrig`/`origToNorm` indices). **Do not** copy `useSpeechRecognition.ts` (uses Chrome cloud Web Speech API, violating no-outside-service default). Pair `match.ts` with local `whisper.cpp` streaming or optional opted-in Web Speech. |
| **Word-by-word prompter + markup** | `snowtema/sufler` (`9abf3dfe9c2e`, 9 stars, vanilla JS) | `MIT` | **Reference / borrow** `parser.js` inline pace markup idea + `navigator.wakeLock` screen-awake pattern. Its `MediaRecorder` is in-memory only (do not use). |
| **Teleprompter (rejected)** | `Cuperino/QPrompt-Teleprompter` (636 stars), `jjrojoc/Jteleprompter` | `GPL-3.0` | **Rejected** (GPL policy). |
| **Teleprompter (macOS/iOS ref)** | `f/textream` (4,618 stars, Swift) | `MIT` | Reference only (native Apple app, not web). |
| **Animated / styled captions** | **HyperFrames HTML/CSS** (already chosen!) | `Apache-2.0` | **Recommended!** Same HTML/CSS + Noto Sans Indic webfonts in browser preview and headless Chrome export. |
| **Caption WASM renderer (flagged)** | `ThaUnknown/jassub` (218 stars; npm `2.5.41`) | GitHub says `MIT`, **npm bundle is `LGPL-2.1-or-later AND (FTL OR GPL-2.0-or-later) AND ...`** | **Do not adopt** without explicit approval (bundled FreeType/HarfBuzz/FriBidi WASM licenses). |
| **Caption JS renderer (rejected)** | `weizhenye/ASS` (`0.1.12`, 670 stars) | `MIT` | **Rejected** (open issue `#66`: "Karaoke not working, shows plain text"). |
| **Caption/short-form editors (rejected)** | `francozanardi/tscaps` (173 stars), `ahamkalt/assSubtitles` | `AGPL-3.0` | **Rejected** (AGPL policy). |
| **HTML video alternative** | `nexu-io/html-video` (`016f888f1947`, 5,084 stars) | `Apache-2.0` | **Reference only** (several open variable/Windows audio bugs: `#51`, `#67`, `#68`, `#73`). |
| **Desktop clip editor ref** | `GrepCut/OpenClipper` (`f2321441cb00`, 86 stars, Tauri) | `MIT` | Reference only for Phase 7 long-to-short UX. |

---

## 4. License, Patent & Local Toolchain Risk Register

1. **FFmpeg build & codec patents (requires user sign-off):**
   - Local Homebrew `/usr/local/bin/ffmpeg` (`8.1.2_1`) is compiled with `--enable-gpl --enable-version3 --enable-libx264 --enable-libx265 --enable-libsvtav1 --enable-libopus --enable-libvpx --enable-libdav1d --enable-libvmaf --enable-videotoolbox --enable-audiotoolbox` → **GPL-3.0-or-later** binary.
   - It does **not** include `libfdk_aac` (non-free) and does **not** include `libass`/`freetype`/`harfbuzz`/`fribidi` (confirming why HyperFrames HTML/CSS captions beat FFmpeg `ass=` filter!).
   - We run FFmpeg strictly as a **separate subprocess** (never linked into our Apache-2.0 code). In Docker images, document whether Debian/Ubuntu's `ffmpeg` package is GPL (`libx264`) or a custom LGPL build.
   - **Patent notice (flag for user):** Encoding/distributing **H.264** (`libx264`) and **AAC** software may carry patent licensing obligations depending on commercial distribution and jurisdiction. (OpenH264 / VP9 / AV1 options exist; Safari/iOS/Instagram/YouTube still favor H.264/AAC MP4.)
2. **`gsap` (proprietary):** Excluded from our codebase. HyperFrames `@hyperframes/core`, `player`, `engine`, `producer` only keep `gsap` in `devDependencies` (not runtime). Author templates strictly with CSS/WAAPI.
3. **`@mediabunny/aac-encoder` (`LGPL-2.1-or-later` FFmpeg WASM):** Excluded by default unless you approve LGPL-2.1+ bundling. Linux Chrome falls back to Opus and server FFmpeg transcodes to AAC.
4. **`@ffmpeg/core` (`GPL-2.0-or-later`):** Excluded completely.
5. **Model weights:** Document & gate downloads with explicit size + license prompt:
   - Whisper (`openai/whisper-large-v3-turbo` / GGML conversions): `MIT` (verify exact HF repo card at download).
   - IndicConformer: `MIT` (per AI4Bharat Hugging Face cards).
   - Silero VAD ONNX: `MIT`.
   - DeepFilterNet checkpoints: dual `MIT` / `Apache-2.0`.
   - Ollama default model: select an explicit `Apache-2.0` weight (e.g., Qwen3 dense or Qwen2.5 7B/14B — avoid Qwen2.5 3B/72B, Llama 3.1, Gemma 3 unless approved).
   - WhisperX `hi`/`te` wav2vec2 checkpoints & custom `kn`/`ta` checkpoints: verify each Hugging Face model card before pinning. Exclude `pyannote-audio` gated diarization models.
6. **Fonts:** `Instrument Sans` (`OFL-1.1`, Latin only) + `Noto Sans Devanagari`, `Noto Sans Kannada`, `Noto Sans Telugu`, `Noto Sans Tamil` (`OFL-1.1`, npm `@fontsource/*@6.0.0`). Check any future caption fonts individually.
7. **Node & TypeScript:** Local Node is `v25.5.0` (odd non-LTS; satisfies `hyperframes >=22.19.0` and `pg-boss >=22.12.0`, outside `vitest@5.1.2` `engines.node` range `^22.12.0 || ^24.0.0 || >=26.0.0`). Docker image should pin **Node 24 LTS** (or `22.20+` LTS). Recommend pinning `typescript@5.9.3` (classic JS API) until HyperFrames/ESLint are verified against TypeScript 7.1.2.
