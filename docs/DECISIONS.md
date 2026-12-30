# Architecture & Dependency Decisions (`docs/DECISIONS.md`)

**Updated:** 30 December 2026

| # | Decision | Choice | License | Rationale |
| :--- | :--- | :--- | :--- | :--- |
| D-01 | App codename | `firsttake` (in one config file: `src/lib/config/app.ts`) | Apache-2.0 | Easy rename later without sweeping refactors. |
| D-02 | App license | Apache-2.0 | Apache-2.0 | Per `docs/OPEN_SOURCE.md`; no source-available/SSPL/GPL code copied or linked. |
| D-03 | Node runtime | **Node 26 LTS (`Lithium`)** | MIT | Active LTS since 2026-10-28 (EOL 2029-04-30). Checked `engines.node`: `vitest@5.1.2` (`>=26`), `pg-boss@12.43.0` (`>=22.12`), `next@16.5.3` (`>=20.9`), `hyperframes@0.10.81` (`>=22.19`), `@playwright/test@1.66.1` (`>=20`). Never Node 25. |
| D-04 | TypeScript pin | Evaluate `7.1.2` first; pin `5.9.3` only if a dep breaks | Apache-2.0 | Native Go port `7.1.2` removed classic JS Compiler API in 7.0; verify ESLint/Next/HyperFrames compatibility in Phase 0 before pinning `5.9.3`. |
| D-05 | Composition & graphics | `hyperframes@0.10.81` (`core`, `player`, `engine`/`producer`) + CSS/WAAPI or `animejs@5.1.0` | Apache-2.0 / MIT | Replaces Remotion (source-available). **No GSAP** anywhere (including templates & CDN links). CI gate catches `gsap`. Exclude `@hyperframes/studio`, `@hyperframes/sdk-playground`, `@hyperframes/aws-lambda`. |
| D-06 | FFmpeg execution | Separate subprocess only; no `libass` | GPL (separate binary) | See `docs/FFMPEG_AND_CODECS.md` for obligations & H.264/AAC patent notes. Local Homebrew `8.1.2_1` has no `libass`/`harfbuzz`/`libfdk_aac`. |
| D-07 | Browser AAC fallback | Opus in browser; server FFmpeg transcodes to AAC | — | Excludes `@mediabunny/aac-encoder` (`LGPL-2.1+` FFmpeg WASM). |
| D-08 | Media muxing/reading | `mediabunny@1.66.8` (unmodified) | MPL-2.0 | Pure TS, zero deps; supports fMP4 `onMoof` streaming. |
| D-09 | Database & queue | PostgreSQL + `pg-boss@12.43.0` (`pg@8.23.1`) | PostgreSQL / MIT | Replaces MongoDB (SSPL) & Redis+BullMQ. |
| D-10 | Storage | Local disk default; optional `seaweedfs` (`4.59`) S3 profile | Apache-2.0 | MinIO excluded (archived). |
| D-11 | ASR (local Mac / CPU) | `whisper.cpp` (`v1.9.6`) + `silero-vad` (`v6.3`) ONNX | MIT | Intel Mac (`i7-1068NG7`, 32 GB RAM, no Metal GPU) runs `whisper.cpp` CPU. Use ONNX weights (avoids `torch.jit.load` issue #846). |
| D-12 | ASR (GPU server) | `faster-whisper` (`v1.2.1`, `condition_on_previous_text=False`) + optional `whisperX` (`v3.8.6`) | MIT / BSD-2-Clause | Exclude `pyannote-audio` diarization and unlicensed Indic aligners (`theainerd`, `vakyansh-kn/te`). See `docs/MODEL_LICENSES.md`. |
| D-13 | Denoising | `DeepFilterNet` (`v0.5.6`, HEAD `7b14b895fe7f`) | Dual MIT / Apache-2.0 | Optional post-record worker; code and weights both dual-licensed. |
| D-14 | Local LLM (`Planner`) | `ollama` (`v0.40.26`), **deferred to Phase 4**; **Apache-2.0 models only** | MIT / Apache-2.0 | Model weight rule: `MIT`/`BSD`/`Apache-2.0` allowed for ASR/VAD/align/denoise; `Apache-2.0`-only applies specifically to the Ollama LLM. Nothing downloaded yet. |
| D-15 | UI & Indic fonts | `@fontsource/instrument-sans@6.0.0` + `@fontsource/noto-sans-{devanagari,kannada,telugu,tamil}@6.0.0` | OFL-1.1 | `Instrument Sans` lacks Indic glyphs; bundled fonts guarantee consistent shaping in preview and Linux Chrome export. |
| D-16 | OpenReel (`Augani/openreel-video`) | **Approved: Borrow pure-TS MIT modules, do NOT fork** | MIT (repo) | Audit every borrowed module's imports before copying to ensure zero `gsap` or banned deps leak in. Keep copyright headers + `THIRD_PARTY_NOTICES.md`. |
| D-17 | License-gate exceptions & exclusions | Allow `caniuse-lite` (`CC-BY-4.0`, with attribution); exclude `sharp` (`LGPL-3.0` libvips) only | CC-BY-4.0 (named exception) | Do not disable all optional deps; exclude `sharp` specifically and verify build passes. Ask user on any other license found. |
| D-18 | Phase 0 start | **Closed (Pipeline B locked)** | — | Real FaceTime HD camera (`1280×720 @ 30 fps`) + MacBook Pro mic (`48 kHz mono`). 1-min dry run (`+3.7/-6.2 ms` claps), 10-min take (`600.02 s`, `30.01 fps`, `0` encoder drops, `0` decode errors, `0:10` snap `-17.4..+16.6 ms`; `5:00`/`9:50` waived — creator confirmed synced, not clap-measured), unexpected mic track-end save, and closed-tab recovery (`0 B` trimmed, ~`0.27 s` tail) passed. See `docs/PHASE_0_REPORT.md`. |
| D-19 | `BlueOak-1.0.0` license | **Allowed generally** | `BlueOak-1.0.0` | User approved `BlueOak-1.0.0` generally in `scripts/check-licenses.mjs` (not just `graceful-fs`), with license URL and notice in `THIRD_PARTY_NOTICES.md`. |
| D-20 | Capture pipeline lock | **`webcodecs-mediabunny` (`H.264 High` + `AAC-LC`, fMP4)** | `MPL-2.0` (unmodified) | Pre-configured & warmed-up `VideoEncoder`/`AudioEncoder` with `bitrateMode: "variable"`, `latencyMode: "realtime"`, and 3-frame live `T0` drain gate. `MediaRecorder` retained only as fallback baseline. GPU metrics `"not measured"` on Intel Mac. |
