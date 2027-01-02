# firsttake — Open-Source Creator Video Studio (Apache-2.0)

`firsttake` lets creators (and invited friends on private accounts) plan key points, check camera/light/mic setup, record or import videos, generate editable captions, cut video by deleting words, apply explainable rules-first and AI edit suggestions, customize 11 caption styles and 12 graphic templates/CTAs, and export H.264/AAC MP4s that match the live preview.

- **Speech-to-text & AI edit planning:** powered by **Sarvam AI** server-side (`SARVAM_API_KEY` in `.env`, never exposed to the browser, with a one-time consent prompt and no model names shown in the UI). Local `whisper.cpp` remains available as an optional offline fallback when `SARVAM_API_KEY` is empty.
- **Multi-user safe:** invite-only accounts, strict per-user isolation across projects, media, exports, trash, and dictionaries, monthly caption-minute and storage limits, 7-day Trash recovery, atomic `fsyncSync` writes, resumable chunked uploads, and a concurrency-limited persisted job queue.

Start here if you are new: **[Beginner First-Run Guide (`docs/FIRST_RUN.md`)](docs/FIRST_RUN.md)**.

---

## Local quick start

Requirements:
- **Node 26 LTS** (`nvm use 26`) and `pnpm 10.30.1`
- `ffmpeg` and `ffprobe` on `PATH` (separate subprocess; see `docs/FFMPEG_AND_CODECS.md`)
- Google Chrome or Chromium on desktop (`>= 1280×600`)
- `SARVAM_API_KEY` in `.env` (copy `.env.example` → `.env`)

```bash
cp .env.example .env
# Add your SARVAM_API_KEY (and optional FIRSTTAKE_ADMIN_SETUP_TOKEN) to .env
pnpm install --frozen-lockfile && pnpm build && pnpm start
```

Open `http://127.0.0.1:3000/login` to create the **owner** account. All additional users join strictly via single-use invite links from the **Invites** panel on `/`.

*(Note: `sharp` is excluded via `.pnpmfile.cjs` because its bundled `libvips` binaries are `LGPL-3.0`.)*

---

## Backups & Restore

```bash
pnpm backup -- --out ./backups --keep 14
pnpm restore -- --archive ./backups/firsttake-backup-YYYYMMDDTHHMMSSZ.tar.gz --data-dir ./restored-data
```

Both verify SHA-256 checksums, block path traversal, and refuse to overwrite a non-empty directory unless `--force` is passed (which still moves old data aside safely).

---

## Docker Compose & Deployment

See **[`docs/DEPLOY.md`](docs/DEPLOY.md)** for full instructions covering:
- **Path A:** Private HTTPS sharing from your Mac with **Tailscale Serve**
- **Path B:** **Oracle Cloud Always Free ARM64** (`2 OCPU`, `12 GB RAM`) with Docker Compose + Caddy HTTPS

```bash
docker compose up -d --build
```

> **Honest status note:** Docker daemon was stopped on the Intel Mac build host during verification, so `docker compose up` was **not runtime-tested** locally.

---

## Architecture & Licenses

- Application code: **Apache-2.0** (`LICENSE`).
- Zero `gsap`, `Remotion`, `MongoDB`, `MinIO`, `@ffmpeg/core`, `@mediabunny/aac-encoder`, `jassub`, or `sharp`.
- **FFmpeg** runs strictly as a separate subprocess (see `docs/FFMPEG_AND_CODECS.md` for GPL redistribution & H.264/AAC patent notes).
- Live preview and headless-Chrome + FFmpeg export share the **exact same HTML/CSS/SVG composition generator** (`src/lib/composition/templates.ts`) and bundled `OFL-1.1` fonts (`Instrument Sans`, `Montserrat`, `Poppins`, `Anton`, `Bebas Neue`, `Archivo Black`, `Bangers`, `Noto Sans` Devanagari/Kannada/Telugu/Tamil).

---

## Verification checks

```bash
pnpm check:licenses
pnpm typecheck
pnpm test
pnpm build
pnpm test:e2e
```

See `docs/PRODUCTION.md`, `docs/FINAL_REPORT.md`, `docs/STAGE_3_REPORT.md`, `docs/BUGS.md`, `docs/DECISIONS.md`, `docs/PROGRESS.md`, and `THIRD_PARTY_NOTICES.md`.
