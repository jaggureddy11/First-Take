# Project rules (always active)

## What we are building
A desktop-web, fully open-source (Apache-2.0) studio — codename **`firsttake`**, defined in one config file (`src/lib/config/app.ts`) so it is easy to change — where a creator records, captions, edits, and exports Reels and YouTube videos with **no paid API and no account on any outside service**. The user may be a complete beginner.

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
- CI must run typecheck, tests, build, and a license check that fails on disallowed packages **and** `gsap` imports/CDN URLs.

## How you work
- Plan first. For each phase, write an implementation plan and wait for approval before coding.
- Build one phase at a time. A phase is done only when its acceptance tests pass in a real Chrome window and you show the evidence.
- Before using any library or API, check its current official docs. Pin exact versions. Record the choice and license in `docs/DECISIONS.md`.
- Never fake a feature. No mock AI responses, placeholder metrics, or buttons that do nothing. If something is blocked, say so.
- Ask before adding a paid service, a new dependency with a restrictive license, downloading multi-GB model weights, or changing the data model.
- Small commits, one concern each.

## Engineering
- Runtime: **Node 26 LTS** (supported by all Phase 0+ deps; never Node 25). TypeScript `strict` (no `any` without a comment explaining why). Pin TypeScript `5.9.3` only if a dependency breaks on `7.x`, and record why in `docs/DECISIONS.md`.
- Validate every external input and every AI response with Zod.
- API keys (for optional user-supplied BYOK hosted models) stay on the server. Never ship them to the client.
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
