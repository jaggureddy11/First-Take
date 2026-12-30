# Third-Party Notices

`firsttake` is licensed under the Apache License, Version 2.0 (`LICENSE`).
This file lists third-party packages, exceptions, borrowed modules, fonts, and
external tools used by this project.

## Direct Runtime & Build Dependencies (Phase 0)

| Package | Version | License | Notes |
| :--- | :--- | :--- | :--- |
| `next` | `16.5.3` | `MIT` | Web framework (`sharp` optional dep excluded — see below) |
| `react`, `react-dom` | `19.3.1` | `MIT` | UI runtime |
| `tailwindcss`, `@tailwindcss/postcss` | `4.3.5` | `MIT` | Styling |
| `zod` | `4.6.7` | `MIT` | Schema validation |
| `zustand` | `5.1.1` | `MIT` | Client state management |
| `mediabunny` | `1.66.8` | `MPL-2.0` | Used unmodified as an npm dependency (no modifications to MPL files) |
| `@fontsource/instrument-sans` | `6.0.0` | `OFL-1.1` | UI typeface (Latin) |
| `@fontsource/montserrat` | `6.0.1` | `OFL-1.1` | Caption display typeface |
| `@fontsource/poppins` | `6.0.0` | `OFL-1.1` | Caption display typeface |
| `@fontsource/anton` | `6.0.1` | `OFL-1.1` | Caption display typeface |
| `@fontsource/bebas-neue` | `6.0.0` | `OFL-1.1` | Caption display typeface |
| `@fontsource/archivo-black` | `6.0.0` | `OFL-1.1` | Caption display typeface |
| `@fontsource/bangers` | `6.0.1` | `OFL-1.1` | Caption display typeface |
| `@fontsource/noto-sans-devanagari` | `6.0.0` | `OFL-1.1` | Indic script fallback (Hindi) |
| `@fontsource/noto-sans-kannada` | `6.0.0` | `OFL-1.1` | Indic script fallback (Kannada) |
| `@fontsource/noto-sans-telugu` | `6.0.0` | `OFL-1.1` | Indic script fallback (Telugu) |
| `@fontsource/noto-sans-tamil` | `6.0.0` | `OFL-1.1` | Indic script fallback (Tamil) |
| `@mediapipe/tasks-vision` | `1.5.0` | `Apache-2.0` | On-device face landmark checks (Setup coach) |
| `vitest` | `5.1.2` | `MIT` | Unit tests (dev) |
| `@playwright/test` | `1.66.1` | `Apache-2.0` | E2E regression tests (dev) |

## Permitted `BlueOak-1.0.0` Dependencies

This project permits dependencies licensed under the **Blue Oak Model License
1.0.0** ([https://blueoakcouncil.org/license/1.0.0](https://blueoakcouncil.org/license/1.0.0)).
Current transitive package under `BlueOak-1.0.0`:

- **`graceful-fs`** (`4.2.12`, via `@tailwindcss/postcss` →
  `@tailwindcss/node` → `enhanced-resolve` → `graceful-fs`, repository:
  `https://github.com/isaacs/node-graceful-fs`):
  Licensed under the Blue Oak Model License, Version 1.0.0 —
  [https://blueoakcouncil.org/license/1.0.0](https://blueoakcouncil.org/license/1.0.0).
  As far as the law allows, this software comes as is, without any warranty or
  condition, and no contributor will be liable for any damages related to this
  software or license.

## Named License-Gate Exception

- **`caniuse-lite`** (`CC-BY-4.0`, transitive dependency of Next.js / Browserslist):
  Data derived from [caniuse.com](https://caniuse.com/) by Alexis Deveria,
  licensed under the Creative Commons Attribution 4.0 International License
  (`https://creativecommons.org/licenses/by/4.0/`).

## Explicitly Excluded Optional Dependencies

- **`sharp`** (optional Next.js dependency): Excluded because its prebuilt
  `libvips` binaries are `LGPL-3.0`. Other optional platform dependencies
  (such as `@next/swc-*` and `@esbuild/*`) remain enabled.
- **`@mediabunny/aac-encoder`**: Excluded (`LGPL-2.1+` FFmpeg WASM). Browser
  falls back to Opus when native WebCodecs AAC is unavailable; server FFmpeg
  transcodes to AAC.
- **`gsap`**: Excluded (proprietary Webflow Standard "no charge" license).
- **`@ffmpeg/core` / `@ffmpeg/core-mt`**: Excluded (`GPL-2.0-or-later`).

## External Separate-Process Tools

- **FFmpeg / ffprobe**: Invoked strictly as separate subprocesses; never linked
  into or copied into `firsttake`. Local macOS Homebrew builds (`8.1.2_1`) are
  `GPL-3.0-or-later` (`--enable-gpl --enable-version3`). See
  `docs/FFMPEG_AND_CODECS.md` for Docker redistribution obligations and H.264/AAC
  patent notices.
- **`whisper.cpp` (`whisper-cli` `1.9.6`)**: `MIT` license. Compiled from audited
  source into git-ignored `bin/` and invoked as a separate subprocess.
- **`ollama` (`0.40.26`)**: `MIT` license. Official prebuilt release binary
  placed in git-ignored `bin/` and invoked over loopback HTTP (`127.0.0.1:11434`).

## Local Downloaded Model Weights (git-ignored `models/`)

- `ggml-base.bin` (`141 MB`, `MIT`, `https://huggingface.co/ggerganov/whisper.cpp`)
- `ggml-large-v3-turbo-q5_0.bin` (`547 MB`, `MIT`, `https://huggingface.co/ggerganov/whisper.cpp`)
- `ggml-hindi2hinglish-apex-q5_1.bin` (`595 MiB`, `Apache-2.0`, `https://huggingface.co/voquill/whisper-hindi2hinglish-apex-ggml`, converted from `Oriserve/Whisper-Hindi2Hinglish-Apex`)
- `face_landmarker.task` (`3.6 MB`, `Apache-2.0`, Google MediaPipe)
- `qwen3:4b` (`~2.5 GB`, `Apache-2.0`, Ollama library / Qwen)

## Design References & Borrowed Patterns

- **`francozanardi/tscaps`** (`presets/` and `packages/engine` ONLY, commit `2e9b24e73d3651a11673ec4e99675c87bd30a4d3`): `MIT` License (`Copyright (c) 2026 Franco Zanardi`). Used as visual/CSS design reference for caption style presets (`Ada Pill`, `Boxed Hug`, `Bold Pop`, `Yellow Punch`, `Editorial`, `Comic Pop`, `Lyric Fade`). `apps/studio` (`AGPL-3.0`) is **strictly excluded and never copied or imported**.
