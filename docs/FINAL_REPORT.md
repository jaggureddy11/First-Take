# Final Delivery Report — `firsttake`

**Date:** 30 December 2026
**Repository:** `firsttake` (Apache-2.0) — codename centralized in `src/lib/config/app.ts`
**Test Host:** macOS `x86_64`, `Intel(R) Core(TM) i7-1068NG7 CPU @ 2.30GHz` (4C/8T), `32.0 GB` RAM, built-in `720p` FaceTime HD camera, MacBook Pro mic (`48 kHz` mono)
**Toolchain:** Node `v26.15.1` (Node 26 LTS), `pnpm 10.30.1`, TypeScript `7.1.2`, Next.js `16.5.3` (Turbopack, `sharp` excluded), FFmpeg/ffprobe `8.1.2_1` (separate subprocess), Google Chrome `159.0.8154.113`
**Local API cost:** **\$0.00 / video minute** (zero paid APIs, zero accounts, zero cloud uploads)

---

## 1. What Works (Verified End-to-End)

- **Home Library (`/`):** Create, open, inline rename, resume, export, and delete (with confirmation) local projects stored in `.firsttake-data/projects/`. Interrupted OPFS recordings trigger a recovery banner at the top. Footer pinned cleanly; hidden developer diagnostics live at `/dev`.
- **Start (`/start`):** Choose **Reel / Short** (`9:16`, length guidance, safe zones, export preset) or **YouTube video** (`16:9`), optional ratio override (`9:16`, `16:9`, `1:1`, `4:5`) and title.
- **Plan (`/projects/[id]/plan`):** Topic/script input, local **`qwen3:4b`** (`Apache-2.0`) draft outline + 3 hooks + CTA (`16.1 s` live on Intel CPU), editable key points checklist & script copied directly into the Record notepad. Completely skippable; clear error state when Ollama is off.
- **Set up (`/projects/[id]/setup`):** Real on-device checks — camera resolution (matches Record max), front lighting & backlight pixel analysis, offline MediaPipe `FaceLandmarker` headroom check (`/mediapipe/wasm` + `/api/models/face_landmarker.task`), WebAudio mic level / noise floor / decaying clipping warning, browser storage budget, optional screen fill light, Reel vs YouTube tips, and 10-second test take with playback.
- **Record (`/projects/[id]/record`):** Locked **WebCodecs + Mediabunny** (`H.264 High` + `AAC-LC`, fragmented MP4, OPFS crash recovery, unexpected track-end auto-save). `Camera`, `Screen + mic`, and `Camera + screen` capture modes. Shared `CropPreview` (all 4 ratios, live drag/arrow framing, `Rotate 90°` writing MP4 `tkhd` display matrix, safe-zone toggle, upscale warning), `ScriptNotepad` isolated per project (key points, script, `16–48 px` zoom, scroll/auto-scroll, Left/Right/Top-centre, shortcut isolation), 3 s countdown, fixed-speed teleprompter mode, wake lock, and redo/section markers.
- **Captions & Edit by Text (`/projects/[id]/edit`):** Local **`whisper-cli` `1.9.6`** (`MIT`) with **two models**: fast draft (`ggml-base.bin`) and accurate (`ggml-large-v3-turbo-q5_0.bin`). Word-level timestamps, custom word list, editable words (double-click), click to cut/restore words (updates video & output duration immediately), pause/filler/repeat detection and removal preserving earlier cuts, Undo/Redo (`Cmd/Ctrl+Z`, `Cmd/Ctrl+Shift+Z`), SRT export, and HTTP `206` `Range` seeking preview. Active-word highlight tracks **output** timestamps accurately across cuts.
- **AI Edit Director (`/projects/[id]/edit`):** Local **`qwen3:4b`** (`Apache-2.0`) via Ollama with `think: false`, grammar-constrained JSON schema (`format`), `temperature: 0`, and strict per-event Zod + `sourceWordIds` + quote/stat grounding checks. Live verified: `Clean` / `Lively` / `Punchy`, `"less zooming"` chat patch disabled zoom cleanly (`zoomsEnabled: 0, zoomsDisabled: 1`), and ungrounded/malformed events were safely rejected without corrupting the EDL.
- **Graphics, Brand Kit & CTAs (`/projects/[id]/brand`):** All **12 shared HTML/CSS/SVG templates** (`title`, `lower_third`, `keyword`, `numbered_list`, `step`, `comparison`, `quote`, `stat`, `chapter`, `progress_bar`, `screen_callout`, `end_card`), **7 custom-drawn CTA buttons** (`like`, `share`, `subscribe`, `bell`, `follow`, `comment`, `custom` — zero copied platform logos), 4 caption styles (`clean`, `bold`, `boxed`, `minimal`), logo/channel image/licensed music uploads (SVG uploads blocked for XSS; global brand assets copied cleanly into every new project), contrast-aware accent text, dark pill backdrop on handle/logo watermark, and YouTube 5–20 s clean end-screen tail. Offline `OFL-1.1` **Indic font shaping** (`Devanagari`, `Kannada`, `Telugu`, `Tamil`) visually verified in headless Chrome with zero tofu boxes.
- **Export (`/projects/[id]/export`):** Renders the **exact same HTML/CSS/SVG composition markup** via headless Chrome transparent PNG `ffconcat` stream + separate-process FFmpeg (`libx264`, native `aac`, cuts, reorder, crop, unbaked `transpose` rotation, upscale warning, batch ratios, two-pass EBU R128 `loudnorm` with **actual post-export loudness measurement**, sidecar `.srt`, and `.jpg` thumbnail). Verified pixel-sharp `9:16` (`1080×1920`) and `16:9` (`1920×1080`) exports with exact stream sync (`vDur === aDur === fmtDur`) and `0` decode errors.
- **Checks & License Gate:** `pnpm typecheck` passed, `pnpm test` passed (`6/6` files, `64/64` tests), `pnpm check:licenses` passed (`84` packages, `caniuse-lite` `CC-BY-4.0` attributed exception, `BlueOak-1.0.0` allowed, zero banned packages, zero `gsap`), `pnpm build` passed (`sharp` absent).
- **Independent QA Review:** Separate reviewer subagent audited all 16 screenshots (`1366×650` and `1440×900`) and live-probed security/validation endpoints. All CRITICAL and HIGH findings were fixed and re-verified (SVG XSS blocked `400`, inherited brand assets return `200`, malformed JSON returns `400`, invalid EDL segment `from > to` returns `400`, missing project returns `404`, `notesStore` isolated per project, Brand fits above fold at `1366×650`, OS blue controls replaced with monochrome accents, tally red removed from default brand accent).

---

## 2. Measured Performance (Intel `i7-1068NG7`, CPU Only)

| Operation | Tool / Model | Input | Measured Wall Time | Notes |
| :--- | :--- | :--- | :--- | :--- |
| Draft captions | `whisper-cli` + `ggml-base.bin` | `12.1 s` English speech | **`2.58 s`** (`4.7×` real time) | 25 words; minor word slip (`"Mystics"` for fast synthetic `"mistakes"`) |
| Accurate captions | `whisper-cli` + `ggml-large-v3-turbo-q5_0.bin` | `12.1 s` English speech | **`25.49 s`** (`2.1×` real time) | 25 words; **100% word-accurate** (`"three mistakes"`, pause + `UM,` detected) |
| Plan outline & hooks | `ollama` + `qwen3:4b` (`think: false`) | Topic prompt | **`16.14 s`** | 3 outline bullets, 3 hooks, 1 CTA; zero invented stats |
| AI Edit Director | `ollama` + `qwen3:4b` (`think: false`, JSON schema) | 25-word transcript | **`42.14 s`** | 1 valid `zoom` anchored to `w3`; 2 invalid events rejected safely |
| Chat patch (`"less zooming"`) | `ollama` + `qwen3:4b` | Existing EDL + command | **`29.54 s`** | Disabled zoom (`zoomsEnabled: 0, zoomsDisabled: 1`) |
| Export `9:16` (`1080×1920`) | Chrome HTML `ffconcat` + FFmpeg `libx264`/AAC/`loudnorm` | `12.1 s` source (burned caps + logo) | **`14.73 s`** | Measured output loudness: **`−14.1 LUFS`**, `0` decode errors |
| Export `9:16` (`1080×1920`) cut | Same pipeline (`9.6 s` edited) | `12.1 s` → `9.6 s` | **`11.45 s`** | Exact `vDur = aDur = fmtDur = 9.600 s` |
| Export `16:9` (`1920×1080`) cut | Same pipeline (`9.6 s` edited) | `12.1 s` → `9.6 s` | **`10.39 s`** | Exact `vDur = aDur = fmtDur = 9.600 s` |
| GPU mode | — | — | **`not measured`** | Intel Mac has no supported GPU for AI/encoding benchmarks |

---

## 3. What Is Partial or Not Built

### Partial
- **Live Edit Director event richness on `qwen3:4b`:** Small 4B CPU model reliably passes `zoom` + `"less zooming"` patches; 2 of 3 proposed events in the live run failed strict Zod checks and were safely rejected. Larger models (on GPU or Apple Silicon) will yield higher multi-event pass rates.
- **Thumbnail title overlay:** Text note is saved as a sidecar `*-thumb-title.txt` (local Homebrew FFmpeg has no `libfreetype`/`drawtext`); the clean JPEG frame exports properly.
- **Audio SFX triggers & music ducking:** Music track upload & volume mixing are wired into FFmpeg export; per-event automatic speech sidechain ducking and synthesized SFX playback are not wired yet.
- **Export crop preview:** Ratio upscale warning and slider work, and preview uses shared framing; a live scrubbed thumbnail preview directly inside `/export` is a future polish item.
- **PostgreSQL / `pg-boss` / SeaweedFS:** Documented in `docker-compose.yml` under optional profiles (`db`, `s3`); runtime uses zero-config local disk under `.firsttake-data/`.

### Not Built (Out of Scope per `docs/GOAL.md`)
- Phone as camera, long-video-to-shorts, accounts/billing, direct publishing, AI avatars, voice cloning, voice-following teleprompter (fixed-speed default used to avoid frame drops).

---

## 4. What Was Never Tested on Real Hardware / Untested Gaps
1. **Phase 0 `5:00` and `9:50` physical clap/snap sync measurement** on a 10-minute real-camera take (see `docs/PHASE_0_REPORT.md`).
2. **Slice 1A real-camera MP4 checks:** 2-minute `9:16` MP4 (earlier downloaded `take-...07-28-39-680Z-media (1).mp4` matched the Phase 0 dry run by SHA-256; 1-min telemetry JSON passed with `0` encoder / `0` preview drops) and real-camera `Rotate 90°` MP4 opened visually in QuickTime Player.
3. **Docker Compose (`docker compose up`):** Docker daemon was stopped on this Mac (`Cannot connect to the Docker daemon`), so `Dockerfile` / `docker-compose.yml` were **not runtime-tested**.
4. **Indic ASR accuracy (`hi`, `kn`, `te`, `ta`, code-mixed):** Offline font shaping is verified visually in Chrome; transcription accuracy on real Indic clips is **untested** and labelled `(untested)` in the UI.
5. **GPU acceleration / `faster-whisper` / `whisperX`:** **`not measured`** (Intel Mac CPU only).
6. **Screen / Camera+Screen capture:** Implemented via `getDisplayMedia` + canvas composite; tested code path compiles cleanly, not run against a live user OS screen-share dialog.
7. **Live MediaPipe `FaceLandmarker` on a human face:** Confirmed WASM + model load locally offline in headless Chrome (`Created TensorFlow Lite XNNPACK delegate for CPU`); real human headroom framing thresholds should be checked on your face.

---

## 5. Downloads & Local Installs (Budget: <= 10 GB)

| Item | Size | Source | License | Location |
| :--- | :--- | :--- | :--- | :--- |
| `whisper-cli` `1.9.6` | `866 KB` (+ dylibs `~2.7 MB`) | Compiled from audited `research/whisper.cpp` | `MIT` | `bin/` (git-ignored) |
| `ollama` `0.40.26` | `189 MB` tgz (`91 MB` binary) | `github.com/ollama/ollama` Releases | `MIT` | `bin/` (git-ignored) |
| `ggml-base.bin` | `141 MB` | `huggingface.co/ggerganov/whisper.cpp` | `MIT` | `models/` (git-ignored) |
| `ggml-large-v3-turbo-q5_0.bin` | `547 MB` | `huggingface.co/ggerganov/whisper.cpp` | `MIT` | `models/` (git-ignored) |
| `face_landmarker.task` | `3.6 MB` | Google MediaPipe storage | `Apache-2.0` | `models/` (git-ignored) |
| `qwen3:4b` | `2.5 GB` | Ollama library (`Qwen/Qwen3-4B`) | `Apache-2.0` | `models/ollama/` (git-ignored) |
| `@fontsource/noto-sans-*` (4) | npm | npm registry | `OFL-1.1` | `node_modules/` |
| `@mediapipe/tasks-vision@1.5.0` | npm (`19.1 MB`) | npm registry | `Apache-2.0` | `node_modules/` (+ WASM copied to git-ignored `public/mediapipe/wasm/`) |

**Total model/tool downloads:** **~3.38 GB** (well under the `10 GB` limit).

---

## 6. Your 10-Minute Manual Finishing Test

Both servers are already running locally:
- **App:** `http://127.0.0.1:3000/`
- **Local Ollama:** `http://127.0.0.1:11434` (`qwen3:4b`)

Run through this once with your real camera and microphone:
1. Open **`http://127.0.0.1:3000/`** → click **New project** → choose **Reel / Short** (`9:16`) → **Continue to Plan**.
2. Type a short topic → click **Draft outline & hooks** (~15–20 s on CPU) → **Copy to key points** (or add 2–3 bullets yourself) → **Continue to Set up**.
3. Check the live camera, lighting, mic meter, and headroom on your real face; try **Screen fill light** and a **10 s test take** → **Go to Record**.
4. Confirm your planned key points show beside the camera; press **Start recording**, record ~20–30 seconds of real speech (include a deliberate `"um"` and one short pause), then **Stop recording** → **Edit & caption this take →**.
5. In **Edit**, click **Generate captions** (`Fast draft (base)` ~5–8 s, or `Accurate (turbo)` ~45–60 s) → click the `"um"` or a sentence to cut it → press **Play** to confirm it skips cleanly → toggle **Undo/Redo** (`Cmd+Z`).
6. Click **Suggest edits** (~40 s on CPU) → toggle an AI suggestion on/off, try typing **`less zooming`**, or switch to **Graphics & CTA** and add a `Subscribe` button or `Keyword` card.
7. Open **Brand** → add your handle and a PNG logo → check the preview → **Save & export**.
8. On **Export**, select **`9:16`** (or both `9:16` + `16:9`) → **Export MP4** → download and watch the exported MP4 with burned-in captions, logo, CTA, and balanced volume.
9. *(Optional open-gap checks)* Record a 10-minute take with physical claps at `0:10`, `5:00`, `9:50` and a short `Rotate 90°` clip opened in QuickTime Player before any public release.
