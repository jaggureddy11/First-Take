# Final Delivery Report — `firsttake` Production Readiness (`docs/PRODUCTION.md`)

**Date:** 3 January 2027
**Repository:** `firsttake` (`Apache-2.0`, `https://github.com/jaggureddy11/First-Take.git`)
**Test Host:** macOS `x86_64`, `Intel(R) Core(TM) i7-1068NG7 CPU @ 2.30GHz` (4C/8T), `32.0 GB` RAM, built-in `720p` camera
**Toolchain:** Node `v26.15.1` (Node 26 LTS), `pnpm 10.30.1`, FFmpeg/ffprobe, Google Chrome `159.0.8154.113`
**Speech & AI Backend:** Server-side **Sarvam AI** (`SARVAM_API_KEY` strictly in server `.env`, zero model names in UI, one-time cloud processing consent dialog). Local `whisper.cpp` remains an optional offline fallback when no key is set.
*(The prior 30 December 2026 local-Whisper/Ollama `stage-g` report remains preserved in git history.)*

---

## 1. Per-Stage Pass / Fail Summary

| Stage | Status | Commit | Evidence & Verification |
| :--- | :--- | :--- | :--- |
| **1. Protect data** | **PASS** | `43aa942` | Found root cause of vanished test projects (`docs/BUGS.md` `B7`: `fs.rmSync` hard delete + live-dir smoke tests + non-atomic writes). Added 7-day Trash (`moveProjectToTrash`, `restoreProjectFromTrash`, `purgeExpiredTrash`, `/api/trash`, `/api/trash/[id]`, Trash drawer on `/`), `fsyncSync` atomic writes, dynamic `FIRSTTAKE_DATA_DIR` getters, SHA-256-verified `pnpm backup` / `pnpm restore` CLIs (`scripts/backup.mjs`, `scripts/restore.mjs`). Removed `sarvam_test.py` and unused `GEMINI_API_KEY` from `.env.example`. Verified in `tests/unit/project-store.test.ts` (isolated temp dir). Real project `.firsttake-data/projects/proj-20270101120611-56dc59` untouched. |
| **2. Prove the editor works** | **PASS** | `0736d83` | Added `playwright.config.ts` and `tests/e2e/editor.spec.ts` (real Google Chrome `159`, isolated temp `FIRSTTAKE_DATA_DIR`, port `3099`). Covered import matrix (`MP4`, `MOV`, `WebM`, portrait, no-audio, corrupt), Trash UI, record screen (fake camera/mic regression), SVG upload rejection, PNG logo + WAV music, cloud consent dialog, 11 caption styles, safe zones, mute, `?` shortcuts, cuts/reset/single-step undo, rules-first AI + `"less zooming"`, graphics/CTA/SFX, SRT, 4-ratio export (`9:16`, `16:9`, `1:1`, `4:5`), thumbnail JPEG title overlay, viewports `1280×600` / `1366×650` / `1440×900`, zero console errors, and pixel-checked preview vs export parity. Fixed 8 bugs (`docs/BUGS.md` `B8`). |
| **3. Caption & AI edit accuracy** | **PARTIAL** *(awaiting human WER text)* | `1fd9ea1` | Read-only benchmark via `scripts/benchmark-stage3.mjs` on 5 real clips + synthetic silence/440 Hz tone ([STAGE_3_REPORT.md](STAGE_3_REPORT.md)). `saaras:v4` `codemix + keyterms` beat `translit` (preserved `"K.S."`, dropped humming). Silence and 440 Hz tone returned `0` words. `sarvam-105b-conversations` beat `sarvam-105b` (`5/5` valid JSON vs `0/5`). Added pre-`loudnorm` silence guard (`maxDb < -42 \|\| meanDb < -52`), `filterNonSpeechWords()`, `dedupeChunkBoundaryWords()`, and opt-in tracked dictionary (`applyDictionary` default `false`). **Pending:** human-corrected EN/Tenglish/Hinglish transcripts for variant-insensitive WER and decision on `.firsttake-data/dictionary.json` (`{"gunde": "undi"}`). |
| **4. Multi-user safety** | **PASS** | `ba3cf6f` | Added `src/lib/server/auth.ts` (`scrypt` + `timingSafeEqual`, SHA-256-hashed `HttpOnly` / `SameSite=Lax` / `Secure`-on-HTTPS sessions, single-use 7-day invites, `8/15m` login rate limit, per-user dictionary/brand/quotas), `upload-security.ts` (`sanitizeSvg`, magic-byte MIME check), persisted concurrency-limited queue (`jobs.json`, `1` export / `2` transcribe, restart recovery), resumable `4 MB` chunked upload (`src/lib/upload/chunked-upload.ts`, OPFS kept until confirmed), `/api/auth/*`, `/api/usage`, `/api/health`, `/login`, owner Invites UI + quota bar on `/`, and ownership checks across every API route (`404` on cross-user IDs). Verified with `tests/unit/security-auth.test.ts` and `5/5` real-Chrome Playwright E2E (`55.8 s`). `child_process` audit clean (zero `shell:true` / `exec()`). |
| **5. Deployment** | **PARTIAL** *(Docker stopped locally)* | `22bcef0` | Multi-stage `Dockerfile` (`node:26-bookworm-slim` + `ffmpeg` + `chromium`, non-root `firsttake` user, `/api/health` check, zero local AI models, `linux/amd64` + `linux/arm64`), `.dockerignore`, `docker-compose.yml` (localhost-bound `127.0.0.1:3000`, persistent `firsttake-data` volume, healthcheck, `restart: unless-stopped`, rotated logs, nightly `backup` sidecar retaining 14 archives), and [DEPLOY.md](DEPLOY.md) (Path A: Tailscale Serve HTTPS; Path B: Oracle Cloud Always Free `VM.Standard.A1.Flex` 2 OCPU / 12 GB limits & 7-day idle reclamation policy). Measured 2-min `9:16` export throttled to `-threads 2`: **`60 s` total** (`6.4 MB`). **Not executed:** `docker build` / `docker compose up` (Docker daemon stopped locally). |
| **6. Finish** | **PASS** *(CI pending GitHub push run)* | Stage 6 commit | Updated [AGENTS.md](../AGENTS.md), [SPEC.md](SPEC.md), and [README.md](../README.md) for Sarvam AI + multi-user auth. Upgraded [.github/workflows/ci.yml](../.github/workflows/ci.yml) (installs FFmpeg & Chromium, runs `check:licenses`, `typecheck`, `test`, `build`, Playwright E2E with temp `FIRSTTAKE_DATA_DIR`, and secret scan). Added plain-language beginner guide [FIRST_RUN.md](FIRST_RUN.md) and updated this report. |

---

## 2. Measured Numbers

### Test & Build Verification (latest code run at Stage 4 `ba3cf6f`; Stage 5–6 touched docs/Docker/CI only)
- **Unit tests (`pnpm test`):** `11/11` files, **`91/91` tests PASS**
- **License gate (`pnpm check:licenses`):** **`90` packages PASS** (zero banned packages, zero `gsap`, `sharp` excluded, `caniuse-lite` `CC-BY-4.0` attributed exception)
- **Typecheck & Build:** `pnpm typecheck` and `pnpm build` (without `sharp`) **PASS**
- **Playwright real-Chrome E2E (`pnpm test:e2e`):** **`5/5` tests PASS (`55.8 s`)** against isolated temp `FIRSTTAKE_DATA_DIR` on port `3099`
- **Secret scan (`git grep`):** **`0` hits**

### Caption & AI Edit Benchmarks (`docs/STAGE_3_REPORT.md`)
| Check | Result |
| :--- | :--- |
| Real clip raw loudness | `-39.1 dB` mean (`reel-1jan-13s`), `-34.1 dB` (`take-...07-28-39`), `-31.8 dB` (`take-...08-00-02`) |
| `saaras:v4` `codemix + keyterms` | Kept `"K.S."` exact (`translit` mangled it to `"K S N"`), dropped humming on `te-IN` clip |
| Pure silence (`5 s`) & `440 Hz` tone (`5 s`) | **`0` words**, empty text (zero hallucinated text) |
| Edit Director — `sarvam-105b-conversations` | **`5/5` valid JSON (`100%`)**, **`709 ms` avg**, **`18/18` anchored**, **`0` ungrounded** |
| Edit Director — `sarvam-105b` | `0/5` valid JSON (`0%`), `2,159 ms` avg (`Unexpected end of JSON input`) |

### 2-Core Export Benchmark (`docs/DEPLOY.md`)
- Input: `120 s` `1280×720 @ 30 fps` → Output: `1080×1920` (`9:16`), `libx264 -preset veryfast -crf 20` + `aac 192k 48 kHz` + `loudnorm`, throttled with **`-threads 2`** on Intel `i7-1068NG7`:
  - Video/audio encode: **`52 s`**
  - `loudnorm` pass: **`8 s`**
  - Total FFmpeg time: **`60 s`** (`6.4 MB` MP4; add ~`15–40 s` for Chrome overlay pass when burning captions/graphics)

---

## 3. What Is Still Weak or Untested

1. **No human-scored WER yet:** `computeVariantInsensitiveWer()` is implemented in `scripts/benchmark-stage3.mjs`, but no human-corrected reference transcripts exist yet for English, Tenglish, and Hinglish (quiet, noisy, fast speech).
2. **Docker runtime not tested locally:** Docker daemon was stopped on this Mac (`DOCKER_RUNNING=no`), so `docker build` / `docker compose up` and ARM64 multi-arch builds were not run here.
3. **ARM64 export speed not measured:** The `60 s` 2-core export measurement ran on Intel `x86_64`, not real Oracle Ampere A1 ARM hardware.
4. **Live preview music ducking:** Export applies FFmpeg `sidechaincompress` ducking under speech, whereas live `<audio>` preview in `/edit` plays background music at its flat configured volume.
5. **Phase 0 / real-camera open gaps:** `5:00` and `9:50` physical clap/snap sync check on a 10-minute take, and real-camera `Rotate 90°` MP4 opened visually in QuickTime Player, remain unmeasured.
6. **Capture pipeline untouched:** `src/lib/capture/*`, `src/workers/*`, and `src/components/crop-preview.tsx` were not modified during Stages 1–6.
7. **GitHub Actions CI run:** `.github/workflows/ci.yml` is updated and YAML-valid; first full remote CI run triggers upon pushing Stage 6.

---

## 4. Steps Only You Can Do

1. **Rotate API keys pasted earlier in chat:** Rotate your Sarvam AI key (and revoke/rotate the unused Gemini key if still active) in your provider dashboards, then update `.env` locally (never commit or paste keys into chat).
2. **Confirm dictionary entry:** Tell us whether to keep or remove `{"gunde": "undi"}` in `.firsttake-data/dictionary.json` (currently untouched and opt-in only).
3. **Provide reference transcripts for WER:** Share short corrected text for your English, Tenglish, and Hinglish clips (quiet/noisy/fast) so we can run `computeVariantInsensitiveWer()` and report measured WER and timing error.
4. **Create your owner account:** Start the app (`source ~/.nvm/nvm.sh && nvm use 26 && pnpm start`), open `http://127.0.0.1:3000/login`, and create the owner account (optionally set `FIRSTTAKE_ADMIN_SETUP_TOKEN` in `.env` first).
5. **Verify Docker & choose hosting path ([DEPLOY.md](DEPLOY.md)):**
   - Start Docker Desktop (or run on an Oracle Cloud Always Free ARM64 `VM.Standard.A1.Flex` 2 OCPU / 12 GB VM) and run `docker compose up -d --build`.
   - Or share privately from your Mac over HTTPS with `tailscale serve --bg 3000` (no `tailscale funnel`).
6. **Two-user live HTTPS check:** Invite a friend from **Invites** on `/`, have them sign in from their own laptop over HTTPS, confirm they can record/import/caption/export and **cannot** see your projects, and verify restart persistence (`docker compose restart` or restart `pnpm start`).
7. **Optional license note:** If you ever redistribute a public Docker image containing Debian's GPL `ffmpeg`, follow the source-compliance steps in [FFMPEG_AND_CODECS.md](FFMPEG_AND_CODECS.md).
