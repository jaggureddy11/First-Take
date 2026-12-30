# Progress — `firsttake` (`docs/GOAL.md`)

**Updated:** 30 December 2026
**Current Stage:** DONE — All stages (`A → G`) shipped, verified, and tagged (`stage-g`). See `docs/FINAL_REPORT.md`.
**Active Baseline:** `main` (verified `pnpm typecheck`, `64/64` unit tests, `check:licenses` `84` pkgs, `next build` without `sharp`)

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
1. Read `docs/GOAL.md` and `docs/PROGRESS.md`.
2. `source ~/.nvm/nvm.sh && nvm use 26`
3. Start server: `pnpm start` (or run `OLLAMA_HOST=127.0.0.1:11434 OLLAMA_MODELS=$PWD/models/ollama ./bin/ollama serve` for local AI).
4. Once `task-1101` (`qwen3:4b`) completes, run the live Ollama Plan + Edit Director + `"less zooming"` check, write `docs/FINAL_REPORT.md`, commit, and tag `stage-g`.
