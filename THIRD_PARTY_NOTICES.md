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
| `vitest` | `5.1.2` | `MIT` | Unit tests (dev) |
| `@playwright/test` | `1.66.1` | `Apache-2.0` | E2E regression tests (dev) |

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

## Borrowed Modules

*(None copied yet in Phase 0. Any module borrowed from `Augani/openreel-video`
(MIT) or other audited MIT repos in later phases will retain original copyright
headers and be listed here with exact source path and commit hash.)*
