# firsttake — Local Open-Source Video Studio (Apache-2.0)

`firsttake` lets a creator open a laptop, plan key points, check camera/light/mic setup, record locally, generate editable captions with `whisper.cpp`, cut video by deleting words, ask a local `Ollama` (`Apache-2.0`) model for an explainable edit list, apply brand overlays/CTAs using shared HTML/CSS compositions, and export H.264/AAC MP4 files via separate-process `FFmpeg`.

**No paid API. No account. No cloud uploads by default.**

## One-command local start

Requirements:
- Node **26 LTS** (`nvm use 26`) and `pnpm 10.30.1`
- `ffmpeg` / `ffprobe` on `PATH` (separate subprocess; see `docs/FFMPEG_AND_CODECS.md`)
- Google Chrome or Chromium on desktop (laptop viewports `>= 1280×600`)
- Optional local AI binaries: `bin/whisper-cli` (MIT) + `models/ggml-base.bin` / `models/ggml-large-v3-turbo-q5_0.bin` (MIT), and `bin/ollama` (MIT) + `qwen3:4b` (Apache-2.0)

```bash
pnpm install --ignore-scripts=false && pnpm build && pnpm start
```

Open `http://127.0.0.1:3000/` in Chrome or Edge. Developer diagnostics live at `/dev`.

*(Note: `sharp` is intentionally excluded via `.pnpmfile.cjs` because its bundled `libvips` binaries are `LGPL-3.0`.)*

## Docker Compose

```bash
docker compose up --build
```

Optional profiles:
- `docker compose --profile db up` — starts PostgreSQL (for optional `pg-boss` scale deployments)
- `docker compose --profile s3 up` — starts SeaweedFS (Apache-2.0 S3-compatible object storage; MinIO is excluded)

> **Honest status note:** Docker daemon was stopped on the Intel Mac build host (`Cannot connect to the Docker daemon at unix:///Users/apple/.docker/run/docker.sock`), so `docker compose up` was **not runtime-tested** on this machine. Please verify in a host with Docker running.

## Architecture & Licenses

- Application code: **Apache-2.0** (`LICENSE`).
- Zero `gsap`, `Remotion`, `MongoDB`, `MinIO`, `@ffmpeg/core`, `@mediabunny/aac-encoder`, `jassub`, or `sharp`.
- **FFmpeg** runs strictly as a separate subprocess (typically GPL when built with `libx264`; see `docs/FFMPEG_AND_CODECS.md` for redistribution obligations and H.264/AAC codec patent notes).
- Captions and motion graphics render from the **exact same HTML/CSS/SVG composition generator** (`src/lib/composition/templates.ts`) in both live preview and headless Chrome + FFmpeg export, using bundled `OFL-1.1` `Instrument Sans` and `Noto Sans` Indic fonts (`Devanagari`, `Kannada`, `Telugu`, `Tamil`).
- GPU benchmarks are marked **`"not measured"`** on the Intel `i7-1068NG7` test host (CPU only).

## Verification checks

```bash
pnpm typecheck
pnpm test
pnpm check:licenses
pnpm build
```

See `docs/PROGRESS.md`, `docs/DECISIONS.md`, `docs/MODEL_LICENSES.md`, `docs/PHASE_0_REPORT.md`, `docs/PHASE_1A_REPORT.md`, and `THIRD_PARTY_NOTICES.md`.
