# Progress — `firsttake` (`docs/GOAL.md`)

**Updated:** 3 January 2027
**Current Stage:** All sections of `docs/LAUNCH.md` (`1, 2, 7, 3, 4, 6, 5`) complete (`docs/FINAL_REPORT.md` updated). Zero stray servers/tunnels running; real `.firsttake-data/` untouched.
**Active Baseline:** `main` (verified `pnpm check:licenses` `90` pkgs, `pnpm typecheck`, `13/13` files / `97/97` unit tests, `next build` without `sharp`, `5/5` real-Chrome Playwright E2E, Docker `amd64` & `arm64` smoke tests)

## `docs/LAUNCH.md` Checklist
- [x] **1. Prove what is claimed:** GH Actions `53341361595` PASS (`2m9s`); clean clone PASS (`CLEAN_CLONE_RC=0`); fixed `Dockerfile` (`npm install -g pnpm@10.30.1`, `592a6a4`); Docker `linux/amd64` & `linux/arm64` smoke tests PASS.
- [x] **2. Security before sharing:** Independent audit + fixed `1 CRITICAL + 10 HIGH + key MEDIUM/LOW` (`cafc635`).
- [x] **7. Run and share:** `Start firsttake.command`, `Share firsttake.command` (`--allowed-mail` Quick Tunnel OTP gate + `caffeinate` + `Ctrl+C` cleanup), `scripts/check-owner-exists.mjs`, `scripts/launchagent.sh` (`da5f25b`).
- [x] **3. Auto edit:** One-button chained flow with remembered choice, cancel, retry, per-change undo & undo all (`b87dd6d`).
- [x] **4. Beginner experience:** 3-step nav + `More ▾`, Quick start guide, auto-transcribe on record/import, beginner screenshot review fixes (`a912e3c`).
- [x] **6. Reliability:** Chunked `4 MB` resumable imports, 1× restart job retry, `statfsSync` disk warning + temp-only cleanup, live preview music ducking (`f2b63ee`).
- [x] **5. Accuracy without homework:** Consent-gated per-user correction logging, `/accuracy` WER ("based on corrected words only"), repeated-fix dictionary suggestions never applied silently.

## `docs/PRODUCTION.md` Checklist
- [x] **Stage 1 — Protect data:** Audited vanished projects (`docs/BUGS.md` `B7`: `fs.rmSync` hard delete + live-dir smoke tests + non-atomic dictionary/waveform writes). Added 7-day Trash (`moveProjectToTrash` / `restoreProjectFromTrash` / `purgeExpiredTrash`, `/api/trash`, `/api/trash/[id]`, Trash UI on `/`), `fsyncSync` atomic writes across JSON & assets, dynamic `FIRSTTAKE_DATA_DIR` getters, `scripts/backup.mjs` (`pnpm backup`) & `scripts/restore.mjs` (`pnpm restore`) with SHA-256 verification and traversal checks. Removed `sarvam_test.py` and unused `GEMINI_API_KEY` from `.env.example`. Verified with `tests/unit/project-store.test.ts` (isolated temp dir). Real `.firsttake-data/projects/proj-20270101120611-56dc59` untouched.
- [x] **Stage 2 — Prove the editor works:** Added `playwright.config.ts` and `tests/e2e/editor.spec.ts` using real Google Chrome `159` and isolated temp `FIRSTTAKE_DATA_DIR` on port `3099`. Covers import matrix (`MP4`, `MOV`, `WebM`, portrait, no-audio, corrupt), Trash UI, record screen (fake camera/mic regression), SVG upload rejection, PNG logo + WAV music, cloud consent dialog (zero model names), styles, safe zones, mute, `?` shortcuts, cuts/reset/single-step undo, rules-first AI + `"less zooming"`, graphics/CTA/SFX, SRT, 4-ratio export (`9:16`, `16:9`, `1:1`, `4:5`, `h264/aac 48kHz stereo`, duration drift `<200ms`, audio `volumedetect`, zero decode errors), thumbnail JPEG title render, viewports `1280×600` / `1366×650` / `1440×900`, zero console errors, and pixel-verified preview vs export parity (`docs/BUGS.md` `B8`).
- [x] **Stage 3 — Caption & AI edit accuracy:** Benchmarked 5 real clips (`docs/STAGE_3_REPORT.md`): `codemix+keyterms` beat `translit` (preserved `K.S.`, dropped humming); `sarvam-105b-conversations` beat `sarvam-105b` (`5/5` valid JSON, `709 ms`, `18/18` anchored vs `0/5`). Pure silence & 440 Hz tone produced `0` words. Added pre-`loudnorm` volume guard, non-speech marker filter, chunk-seam dedupe, opt-in tracked dictionary (default `false`; `"gunde"→"undi"` untouched pending user confirmation). *(Open human input: reference transcripts for variant-insensitive WER across EN/Tenglish/Hinglish.)*
- [x] **Stage 4 — Multi-user safety:** Added `src/lib/server/auth.ts` (`scrypt`, SHA-256-hashed `HttpOnly` sessions, invite-only signup, login rate limit), `/api/auth/*`, `/api/usage`, `/api/health`, `/login`, owner Invites UI + quota bar on `/`, strict ownership enforcement across all project/media/export/asset/SRT/waveform/trash/dictionary/brand/job routes (`404` on cross-user IDs), resumable `4 MB` chunked recording upload (`/api/projects/[id]/media/upload` + `src/lib/upload/chunked-upload.ts`, OPFS kept until complete), persisted concurrency-limited queue (`jobs.json`, `1` export / `2` transcribe, restart recovery), magic-byte validation + `sanitizeSvg()`, friendly `402`/`429`/`503`/`507` errors. Verified by `tests/unit/security-auth.test.ts` and `5/5` real-Chrome Playwright E2E (`55.8s`).
- [x] **Stage 5 — Deployment:** Multi-stage `Dockerfile` (`node:26-bookworm-slim` + `ffmpeg` + `chromium`, non-root user, healthcheck, zero local AI models, `linux/amd64` + `linux/arm64`), `.dockerignore`, `docker-compose.yml` (localhost-bound port, persistent volume, `/api/health` check, `restart: unless-stopped`, rotated logs, nightly `backup` sidecar retaining 14 archives), `docs/DEPLOY.md` (Tailscale Serve HTTPS + Oracle Always Free ARM 2 OCPU / 12 GB limits & 7-day idle reclamation policy). Measured 2-min `9:16` export on 2 CPU threads (`-threads 2`): **`52 s` encode + `8 s` loudnorm = `60 s` total** (`6.4 MB`). *(Docker daemon stopped locally — container build/up not executed.)*
- [x] **Stage 6 — Finish:** Updated `AGENTS.md`, `docs/SPEC.md`, and `README.md` for Sarvam AI + multi-user auth. Upgraded `.github/workflows/ci.yml` (license gate, typecheck, unit tests, build, Playwright E2E with temp dir, secret scan). Added beginner guide `docs/FIRST_RUN.md` and `docs/FINAL_REPORT.md`.

## Recent Milestones (`a407511` → HEAD)
- [x] **Editor polish & bug fixes (this commit):** Removed duplicate caption-style `<select>` and duplicate `⌘Z` listener (fixed double-undo); added `Reset cuts` button (undoable), preview-only `Safe zones` toggle (`getSafeZoneInsets`), `Mute` (`M`) synced to `<video>` and WebAudio SFX preview, `?` keyboard shortcuts dialog, EOF playhead clamping after cuts, `Shift+click` transcript word jump, `Reframe` track visibility on `FX` lane, capitalized event labels, and click-event-to-seek without input/button bubbling. Verified `MODEL_NAME_MATCHES=0` in rendered DOM, real `59.8s` take captioned in **`4.28s`** (`92` words, `11` acoustic pauses, exact names/acronyms).
- [x] **Captions accuracy (`aa84149`):** Silence-aware chunking (`planSilenceAwareChunks`), `codemix` mode preserving exact English/acronyms, `auto` detect default.
- [x] **Streaming video import (`aabeaeb`):** Direct MP4/MOV/WebM/MKV import via `POST /api/projects/import` straight into `/edit`.
- [x] **Procedural SFX synthesis & mixing (`91f284d`):** `pop`, `click`, `chime`, `whoosh` synthesized via FFmpeg (`38.1x` realtime, `normalize=0`, zero copyright risk) with playhead triggers in `/edit`.
- [x] **Waveform & Dictionary UI (`4ef284c`):** Cached FFmpeg `601`-bin audio waveform rendered inside `V1` clips (`/api/projects/[id]/waveform`) + collapsible Saved Replacements manager (`/api/dictionary`).
- [x] **CapCut/NLE editing upgrades (`255eca7`):** Magnetic snap + visual guide, `0.5×–2×` playback speed, auto-scroll playhead, readable clip pill badge, Duplicate overlay, transcript search (click-to-jump), full `J/K/L` + arrow + `S`/`⌘B`/`Delete`/`⌘Z` shortcuts.
- [x] **Audit fixes (this commit):** `handleCtaPointerDrag` Undo transaction, `/api/projects/[id]/srt` `captionWordsPerLine` parity, `V1` trim-edge magnetic snapping, and `progress_bar` moved off the `GFX` lane onto `FX` so overlays never hide behind it.

## Core Engine Fixes (`a407511`)
- [x] **Real acoustic pause detection** (`silencedetect=noise=-32dB:d=0.45` with `0.12 s` speech padding) merged with word-gap pauses via `mergePauses()` (`src/lib/server/whisper-transcriber.ts`, `src/lib/edl.ts`).
- [x] **Frame-accurate zoom & reframe sub-slicing** via `buildRenderSlices()` (`src/lib/edl.ts`, `src/lib/server/ffmpeg-renderer.ts`) so hook zooms and emphasis zooms inside a single long clip actually render — **plus** live `<video>` zoom/reframe preview in `/edit`.
- [x] **Real FFmpeg `sidechaincompress` music ducking** under speech when `duckUnderSpeech !== false`.
- [x] **NLE-style drag/trim Undo transactions** (`beginDrag` / `updateLive` / `endDrag` with `latestEdlRef`) — one Undo step per drag, zero PATCH flood.
- [x] **End-to-end export verified** (`exp-15cf1b00-16x9.mp4`): `h264 1920×1080` **`9.600000 s`** + `aac 48000 Hz stereo` **`9.600000 s`** (**`0.000 ms` duration drift**), **`0` decode errors**.

## OSS Upgrade Checklist (`docs/OSS_UPGRADE.md`)
- [x] **Step 0 (`docs/BUGS.md`):** Reproduced quiet-audio (`-34.3 dB`) hallucination loop & collapsed timestamps (`34.00–34.04 s`) on `proj-20261230100645-fe15f5` (`source.mp4` untouched). Detected Telugu speech once audio was normalized (`-l te` / `-l hi`).
- [x] **Step 2 (`@tscaps/engine` spike):** Evaluated `research/tscaps` (`2e9b24e73d3651a11673ec4e99675c87bd30a4d3`). `packages/engine` is browser-only and requires WebCodecs AAC + `@huggingface/transformers`, so we kept our FFmpeg `-14 LUFS` H.264/AAC renderer and adopted `tscaps/presets/` (`MIT`) CSS design patterns directly. `apps/studio` (`AGPL-3.0`) strictly excluded. Recorded in `docs/DECISIONS.md` (`D-26`).
- [x] **Step 3 (Captions — EN, Hinglish, Tenglish):** Added FFmpeg `highpass=f=80,loudnorm=I=-16:TP=-1.5:LRA=11` + `-mc 0` + repetition-loop & collapsed-timestamp sanitizer (`src/lib/captions/telugu-to-roman.ts`). Downloaded `ggml-hindi2hinglish-apex-q5_1.bin` (`595 MiB`, `Apache-2.0`). Built pure-TS Telugu→Roman transliterator with English loanword restoration + `/api/dictionary` persistence. Added `Save`, `All` (replace all + remember), `Merge`, `Split`, `−50ms / +50ms` timing shift in `/edit`.
- [x] **Step 4 (Styles & OFL fonts):** Installed pinned `OFL-1.1` fonts (`Montserrat`, `Poppins`, `Anton`, `Bebas Neue`, `Archivo Black`, `Bangers`) and added **11 caption styles** (`clean`, `pill`, `tiktok_box`, `bold_pop`, `yellow_punch`, `red_editorial`, `comic_stroke`, `lyric_fade`, `bold`, `boxed`, `minimal`).
- [x] **Step 5 (Rules-first AI edit):** Added `src/lib/ai/rules-director.ts` + EN/HI/TE filler lists + instant deterministic chat rules (`less zooming`, `no graphics`, `no cta`, `add progress`). Live verified on user take in **`33 ms`** with zero LLM dependency.
- [x] **Step 6 (Overlay controls):** Added per-CTA `X / Y / Size` sliders and inline text editing on graphics in `/edit`.
- [x] **Capture untouched:** `src/lib/capture/*`, `src/workers/*`, and `src/components/crop-preview.tsx` were never modified.

## Stage Checklist
- [x] **Stage A:** Product shell (`/` library, `/start`, step flow header), server local-disk store (`.firsttake-data/`) with HTTP `206` `Range` seeking, hidden `/dev` diagnostics
- [x] **Stage B:** Real local `whisper-cli` `1.9.6` (`MIT`) captions (`ggml-base.bin` `141 MB` = `2.58 s` CPU / `ggml-large-v3-turbo-q5_0.bin` `547 MB` = `25.49 s` CPU on `12.1 s` speech, **100% word-accurate** with turbo!), pause/filler/repeat detection, Indic `OFL-1.1` font shaping verified offline, Edit-by-text, Undo/Redo, SRT export
- [x] **Stage C:** Real separate-process FFmpeg + headless Chrome shared-HTML overlay export (`ffconcat` pipeline), cuts/reorder/crop/rotation, burned-in active-word captions, real measured post-`loudnorm` LUFS (`−14.1 LUFS`), batch ratios (`9:16` `14.7 s` / `16:9` `10.4 s`), thumbnail `.jpg`, `.srt`, cancel/retry
- [x] **Stage D:** AI edit director (`Planner` via local Ollama `qwen3:4b` `Apache-2.0`, `think: false`, grammar-constrained JSON schema, per-event Zod validation + `sourceWordIds` grounding guard). Live verified: `Plan` `200` (`16.1 s`), `Director` `200` (`42.1 s`, 1 valid zoom applied, 2 invalid events safely rejected), `"less zooming"` chat patch `200` (`29.5 s`, `zoomsEnabled: 0, zoomsDisabled: 1`). Honest `503` when Ollama is offline/missing.
- [x] **Stage E:** 12 shared HTML/CSS/SVG templates (zero GSAP), Brand kit (logo, channel image, colors, fonts, handle, music upload, safe SVG rejection, global-to-project asset copy), 7 custom vector CTAs, YouTube 5–20 s clean end-screen tail
- [x] **Stage F:** On-device Setup coach (camera res, luma/backlight, MediaPipe `FaceLandmarker` loaded 100% offline via `/mediapipe/wasm` + `/api/models/face_landmarker.task`, WebAudio mic/noise/clipping meter, storage budget, fill light, 10 s test take), Plan screen, fixed-speed Teleprompter + Wake Lock, Camera / Screen / Camera+Screen capture
- [x] **Stage G:** Independent QA review complete (all CRITICAL & HIGH findings fixed & re-verified); README, Dockerfile, `docker-compose.yml`, `THIRD_PARTY_NOTICES.md`, `DECISIONS.md`, and `docs/FINAL_REPORT.md` complete. Tagged `stage-a` → `stage-g`.

## Open Gaps (Logged — Do Not Block)
- Phase 0 `5:00` and `9:50` physical clap/snap sync check on a 10-minute take.
- Real-camera MP4 checks for the 2-minute `9:16` take (`firsttake-telemetry-1798620030905.json` passed on 1-min `9:16`: `0` encoder / `0` preview drops) and real-camera `Rotate 90°` MP4.
- `docker compose up` not runtime-tested (Docker daemon stopped on host Mac).
- Indic languages (`hi`, `kn`, `te`, `ta`, `mixed`) have verified offline font shaping in Chrome, but ASR accuracy is **untested on real clips** (labelled `"untested"` in UI).
- GPU benchmarks: `"not measured"` (Intel `i7-1068NG7`, CPU only).

## Local Installs & Downloads (Budget: <= 10 GB)
| Item | Size | Source | License | Location |
| :--- | :--- | :--- | :--- | :--- |
| `whisper-cli` `1.9.6` | `866 KB` (+ dylibs `~2.7 MB`) | Built from audited `research/whisper.cpp` | `MIT` | `bin/` |
| `ollama` `0.40.26` | `189 MB` tgz (`91 MB` binary) | GitHub Releases (`ollama/ollama`) | `MIT` | `bin/` |
| `ggml-base.bin` | `141 MB` | `huggingface.co/ggerganov/whisper.cpp` | `MIT` | `models/` |
| `ggml-large-v3-turbo-q5_0.bin` | `547 MB` | `huggingface.co/ggerganov/whisper.cpp` | `MIT` | `models/` |
| `face_landmarker.task` | `3.6 MB` | Google MediaPipe storage | `Apache-2.0` | `models/` |
| `qwen3:4b` | `~2.5 GB` (pulling) | Ollama library (`Qwen/Qwen3-4B`) | `Apache-2.0` | `models/ollama/` |
| `@fontsource/noto-sans-*` + `@mediapipe/tasks-vision` | npm | npm registry | `OFL-1.1` / `Apache-2.0` | `node_modules/` |

Total downloaded: **~3.2 GB** (well under `10 GB` cap).

## How to Resume
1. Read [FINAL_REPORT.md](FINAL_REPORT.md), [STAGE_3_REPORT.md](STAGE_3_REPORT.md), [DEPLOY.md](DEPLOY.md), and [FIRST_RUN.md](FIRST_RUN.md).
2. `source ~/.nvm/nvm.sh && nvm use 26`
3. Start server: `pnpm start` (requires `SARVAM_API_KEY` in `.env`; local server is currently stopped).
4. Open `/login` to create the owner account, then complete the user-only checklist in `docs/FINAL_REPORT.md` §4 (rotate keys, `"gunde"→"undi"` decision, WER reference text, Docker/HTTPS check, 2-user live test).
