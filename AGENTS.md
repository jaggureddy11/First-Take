# Project rules (always active)

## What we are building
A desktop-web, open-source (**Apache-2.0**) studio — codename **`firsttake`**, defined in one config file (`src/lib/config/app.ts`) so it is easy to change — where a creator (or an invited friend on their own account) records or imports, captions, edits, and exports Reels and YouTube videos. Speech-to-text and AI edit planning use **Sarvam AI** strictly server-side (`SARVAM_API_KEY`, with one-time plain-language user consent and zero model names shown in the UI); local `whisper.cpp` remains an optional offline fallback when no key is set. The user may be a complete beginner.

Read these before planning any feature:
- `docs/SPEC.md` (product & architecture spec)
- `docs/OPEN_SOURCE.md` (wins on any conflict with `docs/SPEC.md`)
- `docs/REPOS.md` (audited candidate repos, commit pins, licenses)
- `docs/MODEL_LICENSES.md` (verified model-weight licenses & sizes)
- `docs/FFMPEG_AND_CODECS.md` (separate-process FFmpeg, GPL/patent obligations)

## Open-source & license policy
- Application license: **Apache-2.0**.
- Allowed dependencies: `MIT`, `BSD`, `ISC`, `Apache-2.0`, `OFL-1.1` (fonts), `Unlicense` (public domain). `MPL-2.0` is allowed unmodified (changes to MPL files stay MPL).
- Named license-gate exception (with attribution in `THIRD_PARTY_NOTICES.md`): `caniuse-lite` (`CC-BY-4.0`, transitive Next.js dep).
- `sharp` (optional Next.js dep; bundled `libvips` binaries are `LGPL-3.0`): **exclude `sharp` only** — do not disable all optional dependencies — and verify the production build works without it.
- Model weights: allow `MIT`, `BSD`, and `Apache-2.0` weights. **`Apache-2.0`-only applies specifically to the Ollama LLM.**
- `GPL` or `AGPL`: **ask first.** Never link or copy GPL/AGPL code into ours. Ask the user about **any other license** the license gate discovers.
- **Not allowed:** source-available or SSPL software (`Remotion`, `MongoDB`), proprietary animation libraries (**no `gsap` anywhere, including templates and CDN links**), `@ffmpeg/core`, `@mediabunny/aac-encoder` (LGPL-2.1+ FFmpeg WASM), `jassub` npm bundle (LGPL/FTL/GPL WASM), `MinIO` (archived), `sharp` (`LGPL-3.0` libvips), non-Apache-2.0 Ollama LLMs, or unlicensed / `CC-BY-NC` model weights.
- Borrowed modules (e.g., from OpenReel MIT): check every borrowed module's imports before copying so `gsap` and banned packages never come with it. Keep copyright headers and update `THIRD_PARTY_NOTICES.md`.
- FFmpeg runs strictly as a **separate subprocess**. Do not rely on `libass`.
- Pin exact versions or commit hashes. Keep copyright headers. Maintain `THIRD_PARTY_NOTICES.md`.
- Model downloads must be explicit, showing exact byte size, source, and license first.
- CI must run typecheck, unit tests, Playwright end-to-end tests, build, and a license check that fails on disallowed packages **and** `gsap` imports/CDN URLs.

## How you work
> Aligned with `docs/GOAL.md` (30 Dec 2026): where `docs/GOAL.md` conflicts with this file or `docs/SPEC.md` on process (approvals, phase order, testing), `docs/GOAL.md` wins. Product, license, and safety rules remain in full effect.
- Do not ask for plan approval, confirmation between stages, or routine choices. Decide, record in `docs/DECISIONS.md`, and keep `docs/PROGRESS.md` updated after every meaningful step.
- Pre-approved per `docs/GOAL.md`: additive data-model changes; dependencies that pass `pnpm check:licenses`; installing Ollama, PostgreSQL, and FFmpeg; permissively licensed model and font downloads up to 10 GB total (listed with exact size, source, and license).
- **Still stop and ask before:** adding a paid service; any license violation; deleting or rewriting user recordings/data; `sudo` or host changes beyond the installs above; pushing, publishing, or deploying anything.
- Work in stage order (`A → G` in `docs/GOAL.md`): build a thin working path, test it, then polish. Commit whenever checks are green and tag each finished stage.
- Before using any library or API, check its current official docs. Pin exact versions. Record the choice and license in `docs/DECISIONS.md`.
- Never fake a feature. No mock AI responses, placeholder metrics, or buttons that do nothing. If something is blocked, log why in `docs/PROGRESS.md` and continue with the rest.
- After three failed attempts at one problem, document what you tried, isolate it behind its interface, and move on; come back once.
- Small commits, one concern each.

## Engineering
- Runtime: **Node 26 LTS** (supported by all Phase 0+ deps; never Node 25). TypeScript `strict` (no `any` without a comment explaining why). Pin TypeScript `5.9.3` only if a dependency breaks on `7.x`, and record why in `docs/DECISIONS.md`.
- Validate every external input and every AI response with Zod.
- API keys (`SARVAM_API_KEY`) stay strictly on the server. Never ship, log, print, or commit them.
- Multi-user safety: invite-only accounts (`scrypt` + hashed `HttpOnly` sessions), strict per-user isolation on every project/media/export/dictionary/job route, monthly caption-minute and storage quotas, 7-day Trash, and atomic `fsyncSync` writes.
- Tests and scripts must always use a temporary `FIRSTTAKE_DATA_DIR` and never touch `.firsttake-data/`.
- UI must never show internal model names, and must obtain one-time consent before sending audio/transcript to the cloud speech service.
- Provider interfaces for transcription (`Transcriber`), edit planning (`Planner`), storage (`Storage`), and rendering (`Renderer`), so each can be swapped.
- Source recordings are immutable. Every edit is data in the edit decision list (EDL). Anchor speech-related zooms and graphics to source word IDs (`sourceWordIds`) and calculate output times at render, so cuts and reordering never shift them off the words.
- If any capture track ends unexpectedly (`track.onended`, unplug, permission revoke, or screen-share stop), flush and save the take cleanly — never discard it silently.
- Browser records Opus when native WebCodecs AAC is unavailable; server FFmpeg transcodes to AAC.
- Preview and export must use the same HyperFrames HTML/CSS composition code (using CSS, WAAPI, or `animejs` MIT adapters — **never GSAP**).
- Unit-test timeline maths (cuts, reordering, word-ID anchored overlay resolution, remapped caption times, crop boxes). Phase 0 acceptance runs on the user's real camera and microphone; automated Chrome runs with `--use-fake-device-for-media-stream` and `--use-fake-ui-for-media-stream` are regression checks only.
- Hardware reporting: this Intel Mac cannot test GPU mode — mark GPU numbers **"not measured"**.

## Interface
- Use the design tokens in `docs/SPEC.md`. No other colours or fonts in app chrome (aside from the listed `OFL-1.1` `Noto Sans` Indic script fallbacks).
- No purple or blue gradients, glassmorphism, glowing borders, sparkle icons, emoji as icons, or grids of identical feature cards.
- Plain words: "Remove pauses", not "AI-powered silence optimisation".
- Every screen has designed empty, loading, error, and permission-denied states.
- Full keyboard control, visible focus, WCAG AA contrast, reduced-motion support.

## AI output
- The AI proposes; the creator decides. Every AI edit shows a short reason and can be switched off.
- Never invent words, claims, statistics, or quotes in the creator's voice. Anchor generated quotes/stats to `sourceWordIds`.
- Fewer edits is better than decorative edits. Each zoom, graphic, or sound must mark something said.
