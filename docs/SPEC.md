# Master specification: creator recording and editing studio

> Updated 2 January 2027 to align with `docs/PRODUCTION.md` (`D-28`–`D-31`): Sarvam AI server-side STT & Edit Director (with user consent, no model names in UI), invite-only accounts, 7-day Trash, resumable chunked uploads, and atomic backups. See `docs/OPEN_SOURCE.md`, `docs/REPOS.md`, `docs/MODEL_LICENSES.md`, and `docs/FFMPEG_AND_CODECS.md` for dependency and license rules.

## Role
You are the lead product engineer and designer. You are building a production, open-source (Apache-2.0) web app, not a demo. Challenge anything in this spec that is technically wrong.

## Product
Codename: **`firsttake`** (defined in one config file, `src/lib/config/app.ts`, so it is easy to rename).

A creator opens a laptop, signs in to their private account (invite-only for friends), records or imports a video, gets Roman-script or native-script captions with one-time consent for cloud speech processing (**Sarvam AI** server-side, `SARVAM_API_KEY`; optional local `whisper.cpp` fallback), edits by deleting words, applies rules-first or AI edit suggestions, and exports platform-ready H.264/AAC MP4 files matching the preview.

Users: (1) a first-time creator who does not know framing, light, or hooks; (2) a regular creator who wants speed and a consistent brand.

Core flow: Choose format → Plan → Check setup → Record → Review transcript → Approve AI edit → Brand → Export.

Target: Chrome and Edge on **laptop and desktop only** (`1280×600` and larger viewports; smaller viewports show a plain message — no mobile layout). Detect unsupported features and explain them. Safari and Firefox come later.

## Features

### 1. Start
Two paths, Reel/Short and YouTube video, each with its own guidance, length advice, layout, and export presets. Ratios: `9:16`, `16:9`, `1:1`, `4:5`.

### 2. Plan
- Creator types a topic or pastes a script.
- AI edit planning uses `SarvamPlanner` (`sarvam-105b-conversations`, server-side only; `docs/STAGE_3_REPORT.md` measured `5/5` valid JSON vs `0/5` on `sarvam-105b`) returning an outline, three hook options, and a call to action. Editable and skippable.
- **Script notepad (Phase 1, laptop only):** Calm notes panel beside the camera preview, visible before and during recording (never recorded).
  - Two tabs/sections: **Key points** (checkable list, tickable while recording by click or keyboard) and **Script** (free text).
  - Text zoom (`A−` / `A+` buttons and `Ctrl`/`Cmd` `+`/`−` while focused in the panel, never zooming the page): `16–48 px`.
  - Mouse/trackpad scroll plus optional auto-scroll with speed control.
  - Resize, collapse, and move: **left**, **right**, or **top-centre under the camera** (with one line of help noting that top-centre keeps eyes nearest the lens).
  - Autosaves text, zoom, position, and size locally across reloads and crashes.
  - While typing/focused inside notes, recording shortcuts (`Space`, `R`) must not fire. Editing notes must not drop video frames.
- Teleprompter (later Phase 1 step / optional upgrade): sits at the top of the screen beside the camera. Modes: voice-following scroll (using MIT sliding-window text alignment paired with **local** mic ASR by default; any browser Web Speech API option must be off by default with clear data-leaving-device disclosure), fixed speed, bullet cards. **Measure voice-following scroll while recording; if it drops frames, default to fixed speed.** Use Screen Wake Lock (`navigator.wakeLock`) during takes.

### 3. Setup coach (runs on-device)
- Checks: camera resolution, exposure and backlight, face position and headroom, eye line, mic level, clipping, background noise, and **browser storage budget / persistence status** (`navigator.storage.estimate()` + `navigator.storage.persist()` + Incognito/tight-quota warning; note Chromium privacy caps prevent reporting exact OS free disk GB).
- One instruction at a time, in plain words ("Turn to face the window"). Green only when measured.
- Run heavy MediaPipe vision/segmentation checks *before* recording and pause segmentation during active capture so encoding does not drop frames on mid-range laptops.
- 10-second test take with playback before the real one.
- Optional screen fill light.
- Beginner mode explains why; it can be turned off.

### 4. Recorder
- Request the highest resolution and frame rate the camera actually offers, and show the real values (`getSettings()` vs `getCapabilities()`). Never label upscaled video as 4K or HD.
- Camera, screen, and camera + screen, saved as separate tracks with a unified master clock (audio sample clock + normalized `T0` offset).
- Write chunks to OPFS during recording (`FileSystemSyncAccessHandle` in a Dedicated Web Worker with explicit `flush()` on every fragment and a journaled manifest). A crash or closed tab must be recoverable, verified by actually killing the tab/process.
- **Unexpected track end:** if any video or audio track ends unexpectedly (`track.onended`, unplugged device, OS revocation, or clicking "Stop sharing"), immediately flush remaining data, finalize the session cleanly, save the take, and show a clear notice — never discard the take silently.
- Codec strategy: native WebCodecs H.264/AAC where supported; **Opus fallback in the browser** when AAC is unavailable (e.g., Linux Chrome), transcoded to AAC by server FFmpeg on export. Do **not** bundle `@mediabunny/aac-encoder` (LGPL-2.1+ FFmpeg WASM).
- **Aspect-ratio selection with live crop preview (Phase 1):** Choose `9:16` (Reel/Short), `16:9` (YouTube), `1:1` (Square), or `4:5` (Portrait) before recording. Preview reshapes immediately and the layout rearranges around it with the notes panel beside it. **Always record the camera's full native frame** — store ratio, crop offset (`0..1`), and rotation as data so they can be changed after recording without re-encoding or cutting the source. Drag crop left/right (and Arrow keys) to frame yourself; lock ratio, rotation, and crop during a take. Show the true cropped pixel size (e.g., from `1280×720`: `9:16 = 405×720`, `4:5 = 576×720`, `1:1 = 720×720`) and warn plainly when export would upscale. Include a **Rotate 90°** control (writing track rotation metadata on WebCodecs+Mediabunny so vertically mounted cameras preview and record upright without re-encoding) and a toggleable **platform safe-zone overlay** (never recorded). Playback after recording applies the same crop and rotation as the live preview.
- Countdown, pause, "redo last sentence", section markers, keyboard shortcuts.
- Coach messages never appear in the recorded file.
- Phone as camera (later phase): pair by QR, record full quality on the phone, sync and upload afterwards.

### 5. Captions
- Word-level timestamps behind the `Transcriber` interface:
  - **Primary (deployed & multi-user):** `SarvamTranscriber` (`saaras:v4`, `mode="codemix"` + keyterms + pure-TS Indic→Roman transliteration, silence-aware chunking `<= 28 s`, raw-volume silence guard, non-speech marker stripping, opt-in tracked dictionary).
  - **Optional offline fallback (no `SARVAM_API_KEY`):** `WhisperCppTranscriber` (`whisper.cpp` MIT).
- Draft captions target: visible within 10 seconds of stopping a 60-second take on capable hardware; **measure and report both CPU-only and GPU latencies** (consider progressive chunked upload if uplink dominates).
- Languages: English, Hindi, Kannada, Telugu, Tamil, and code-mixed speech. Let the user pick the language and a custom word list.
- Indic alignment license rule: allow `MIT`, `BSD`, and `Apache-2.0` model weights (`Apache-2.0`-only applies to the Ollama LLM). Only use permissively licensed, ungated model weights listed in `docs/MODEL_LICENSES.md` (`hi` / `te` / `ta` approved candidates; for `kn`, default to Whisper cross-attention timestamps until a permissively licensed ungated aligner is verified; benchmark `AI4Bharat/IndicConformerASR` separately on GPU).
- Test accuracy on 10 real clips before claiming a language works.
- Edit any word; styling presets with active-word highlight rendered via **HyperFrames HTML/CSS** (not `libass`); never cover the face or platform UI. Export burned-in and SRT.

### 6. Edit by text
Delete words to cut video. Find pauses (inspired by `auto-editor` heuristics + Silero VAD), filler words, and repeated takes; show them highlighted for approval. Non-destructive, unlimited undo.

### 7. AI edit director
Input: transcript with timings, pause and loudness data, face track, format, brand kit, chosen intensity (`Clean`, `Lively`, `Punchy`).
Output: a schema-validated EDL only, never code.

EDL v1 separates **source-time `segments`** (supporting cuts and Hook-pass reordering from immutable source recordings) from **overlays**. **Speech-related zooms and graphics anchor to `sourceWordIds` (never hardcoded output times)** — output start/end times are calculated at render from the active ordered `segments`, so cuts and Hook-pass reordering never shift them off the words:

```json
{
  "version": 1,
  "ratio": "9:16",
  "segments": [
    {"id": "s1", "sourceId": "cam", "from": 0.00, "to": 4.20, "enabled": true},
    {"id": "s2", "sourceId": "cam", "from": 4.20, "to": 5.05, "enabled": false, "reason": "long pause"},
    {"id": "s3", "sourceId": "cam", "from": 5.05, "to": 14.00, "enabled": true}
  ],
  "events": [
    {"id": "e1", "type": "zoom", "anchor": {"kind": "words", "sourceWordIds": ["w7", "w8", "w9"]}, "scale": 1.12, "reason": "main claim", "enabled": true},
    {"id": "e2", "type": "graphic", "template": "keyword", "anchor": {"kind": "words", "sourceWordIds": ["w12", "w13"]}, "props": {"text": "3 mistakes"}, "reason": "list begins", "enabled": true}
  ]
}
```
- Allowed overlay events: `zoom`, `reframe`, `caption_style`, `graphic`, `b_roll` (from the user's own uploads), `music` (licensed, with ducking), `sound_effect`, `cta`.
- Non-speech global overlays (e.g., `progress_bar`, `end_card`) may use explicit `{ "kind": "program_span", "from": ..., "to": ... }` anchors; speech-related zooms, graphics, and quotes **must** use `{ "kind": "words", "sourceWordIds": [...] }` so output timing recalculates automatically on every cut/reorder and AI cannot invent words or statistics in the creator's voice.
- Hook pass: suggest reordering the creator's strongest existing segment to the start. Show before and after.
- Chat commands ("less zooming") patch the EDL.
- No virality scores and no promises about reach.

### 8. Motion graphics
12 well-designed **HyperFrames** HTML/CSS templates (pure CSS, WAAPI, or `animejs` MIT adapters — **no GSAP, including CDN links**) with typed Zod-validated props: title, lower third, keyword, numbered list, step, comparison, quote, stat, chapter card, progress bar, screen callout, end card. The AI chooses and fills them. Do not generate animation code at runtime.

### 9. Brand kit and calls to action
Upload logo and channel image; set colours, fonts, handle. CTA pack: like, share, subscribe, bell, follow, comment, custom. Draw our own buttons; do not copy platform logos. Drag to position, preview timing. For YouTube, offer a clean 5–20 second end section so the creator can add clickable end screens in YouTube Studio (burned-in buttons are not clickable).

### 10. Export
- Face-tracked reframing per ratio, with manual keyframe override. Warn when a crop would upscale.
- Platform safe-zone overlays, kept in one config file and checked against current official guidance.
- Preview uses HTTP `Range`-capable serving (or byte-range reader) — never rely solely on `blob:` URLs for long-file seeking.
- **HyperFrames** renders frames via headless Chrome using the exact same HTML/CSS compositions as preview; **separate-process FFmpeg** encodes H.264/AAC MP4 (transcoding browser Opus to AAC, 1080p or 4K only if source supports it, two-pass loudness target ~−14 LUFS). Do not rely on `libass`.
- Parity is defined as shared composition code, layout, timing, crop boxes, and bundled fonts (not bit-identical pixels across OS font hinters/color pipelines).
- Batch export several ratios. Thumbnail frame picker with title text.

### Later
Long video to short clips, style memory from the creator's accepted edits, direct publishing, team brand kits.

### Out of scope
AI avatars, voice cloning, fake B-roll of real events.

## Architecture
- **App shell:** Next.js (App Router), TypeScript strict, Tailwind CSS, Zustand, Zod. Build our own Apache-2.0 shell; **borrow audited MIT modules from OpenReel** after checking each module's imports so `gsap` and banned packages never come with it (see `docs/REPOS.md`). *(Approved 30 Dec 2026: borrow, do not fork.)*
- **Runtime:** **Node 26 LTS** (never Node 25).
- **Capture:** `getUserMedia`, `getDisplayMedia`, `WebCodecs` vs `MediaRecorder` (decided by measurements), `mediabunny` (`MPL-2.0`, unmodified) for fMP4 muxing/reading. No `@mediabunny/aac-encoder`.
- **On-device vision:** `@mediapipe/tasks-vision` (`Apache-2.0`) in a Web Worker.
- **Preview & compositions:** **HyperFrames** (`Apache-2.0`: `@hyperframes/core`, `@hyperframes/player`, `@hyperframes/engine`/`producer` or CLI) using CSS, WAAPI, or `animejs` (`MIT`) adapters. **No GSAP**, no `@hyperframes/studio`, no `@hyperframes/aws-lambda`.
- **Server & queue:** Node API + **PostgreSQL** + **pg-boss** (`MIT`). No MongoDB, no Redis/BullMQ.
- **Storage:** **Local disk** by default behind `Storage` interface; optional **SeaweedFS** (`Apache-2.0`) S3 profile (`--profile s3`). Do not use MinIO (archived).
- **Transcription:** Behind `Transcriber`: `whisper.cpp` (CPU / Intel Mac / Apple Silicon) and `faster-whisper` (GPU) + `Silero VAD` ONNX + optional `whisperX` (no `pyannote`) + optional `DeepFilterNet`.
- **GPU reporting:** This Intel Mac (`i7-1068NG7`) cannot test GPU mode; mark GPU benchmark numbers **"not measured"** until run on real GPU hardware.
- **Edit planning:** Behind `Planner`: **Ollama** (`MIT`, **deferred to Phase 4 — nothing downloaded yet**) with **Apache-2.0 models only** (e.g., Qwen3 / Qwen3.5), structured JSON output + Zod validation; optional BYOK hosted adapter.
- **Rendering:** Separate-process **HyperFrames** + **FFmpeg** (GPL/patent obligations documented in `docs/FFMPEG_AND_CODECS.md`).
- **Model downloads:** Explicit CLI/UI prompt showing exact size, source, and license (`docs/MODEL_LICENSES.md`).
- **Auth & privacy:** Self-hosted optional auth for multi-user scale, per-user quotas, delete-my-data. State clearly what leaves the device (nothing by default).

## Design
The video is the brightest and most important thing on screen. The app should feel like a calm, well-built studio.

- Library, planning, settings (light): background `#F6F6F7`, surface `#FFFFFF`, text `#17181A`, muted `#5F6368`, line `#DFE0E3`.
- Record and edit stage (dark neutral, so colours are judged correctly): `#1B1C1E`, controls `#EDEDEF`.
- One signal colour, tally red `#E5322D`, only for recording state and the record button.
- Type: one UI family (`Instrument Sans`, `OFL-1.1`) plus explicit **`OFL-1.1` Indic script fallbacks** (`Noto Sans Devanagari`, `Noto Sans Kannada`, `Noto Sans Telugu`, `Noto Sans Tamil`) for Hindi, Kannada, Telugu, and Tamil text in app chrome and compositions. Caption fonts are a separate, user-facing set.
- Record screen (`1280×600`+ laptop/desktop only): preview is the largest element with the chosen ratio; one large record button with the ratio picker beside it; calm high-contrast script notepad (left, right, or top-centre under the camera); settings hidden in a side drawer; plain message on viewports below `1280×600`.
- Editor: preview in the middle, transcript left, AI suggestions right, simple timeline below. Advanced controls appear on request.
- Motion only in response to user actions.
- A first-time user must record and export without a tutorial video.

## Open-source repository standards
- Apache-2.0 `LICENSE`, `THIRD_PARTY_NOTICES.md`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, `SECURITY.md`, `.env.example`, README with screenshots, hardware requirements, and 5-minute setup.
- CI checks: typecheck, unit/E2E tests, build, and license gate failing on disallowed dependencies **and** any `gsap` package/import/CDN URL (allows `caniuse-lite` `CC-BY-4.0` as a named exception with attribution; excludes `sharp` only — not all optional deps — with build verified; asks user on any other license found).
- Both CPU-only and GPU Docker Compose modes; mark GPU numbers **"not measured"** on this Intel Mac until tested on GPU hardware.

## Phases and acceptance tests
0. **Spike.** Record 10 minutes using **real camera and mic** (not fake devices): audio/video drift under 100 ms, recovery after killing the tab, unexpected track-end saves the take cleanly, playable MP4. Report real camera resolution and dropped frames.
1. **Recorder + script notepad + aspect-ratio crop preview + coach + teleprompter (laptop/desktop `1280×600`+ only).**
   - *Slice 1A (Script notepad + aspect-ratio recording, blocked until Phase 0 passes):* Notes panel (`Key points` + `Script`, `16–48 px` zoom, auto-scroll, resize/collapse, left/right/top-centre, local autosave, shortcut isolation), ratio picker (`9:16`, `16:9`, `1:1`, `4:5`) with live draggable crop preview, true cropped pixel readout + upscale warning, `Rotate 90°`, safe-zone toggle, matching post-record playback crop, full native sensor frame recorded with ratio/crop/rotation stored as data. Acceptance (real camera, visible Chrome): (1) preview & playback crops match across all 4 ratios with screenshots at `1280×600`, `1366×650`, and `1440×900` (and small-screen message verified below `1280×600`); (2) 2-minute `9:16` take while zooming, scrolling, and ticking notes shows 0 encoder drops and clap offsets `< 100 ms`; (3) typing Space and `r` in notes never starts/stops recording; (4) reload restores notes and settings; (5) vertically rotated camera (or simulated rotated input) previews and records upright in Chrome, QuickTime, and FFmpeg. *(Out of scope in Slice 1A: cropped-file export [Phase 3], automatic face tracking, voice-following scroll, phone camera.)*
   - *Slice 1B (Setup coach + optional teleprompter upgrade):* On-device framing/audio/storage coach and 10 s test take; measure voice-following teleprompter while recording and default to fixed speed if it drops frames. A new user completes a good take unaided.
2. **Captions + text editing.** Timing and accuracy measured on 10 real clips (CPU `whisper.cpp` and GPU `faster-whisper`); speed target reported.
3. **HyperFrames reframe + export.** All four ratios from one take; export matches preview; CPU & GPU export times reported.
4. **AI edit director (Ollama).** Deferred model install/benchmark until Phase 4. Invalid AI output is rejected safely; every event is explainable and reversible; small vs mid-size Apache-2.0 Qwen benchmarked on this Mac (32 GB RAM).
5. **12 HyperFrames templates, brand kit, CTAs.** Templates hold up with long text and every ratio, zero GSAP.
6. **Optional multi-user, SeaweedFS profile, quotas, phone camera.**
7. **Long-to-short, polish, clean-machine `docker compose up` proof with no API key.**

After each phase: show screenshots, test results, known gaps, and measured CPU/GPU times (plus optional BYOK cost per video minute if configured).
