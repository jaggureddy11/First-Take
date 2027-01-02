# Bugs and Root Causes — Reproduced on Real User Take

Reproduced against `.firsttake-data/projects/proj-20261230100645-fe15f5` (`"Reel 30 Dec"`, `66.389 s`, `38.9 MB`, `1280×720 @ 30.01 fps`, `48 kHz` mono AAC). **`source.mp4` was never modified or deleted.**

## B1. Captions: severe hallucination loop & collapsed timestamps (Critical)
- **Steps:** Open `"Reel 30 Dec"` (`/projects/proj-20261230100645-fe15f5/edit`), click Transcribe with `ggml-large-v3-turbo-q5_0` (`language: "en"`).
- **Expected:** Accurate Roman-script transcript aligned to the speech, with distinct timestamps per word.
- **Actual:**
  - `transcript.json` looped `"The people who are living in the world are living in the world..."` across the entire 66 s clip.
  - Timestamps collapsed: e.g. `w39`–`w51` all jammed into `34.00–34.04 s` (13 words in 40 ms), `w65`–`w77` into `49.00–49.04 s`.
  - When re-run with `-l auto` on raw audio, `whisper-cli` misdetected Tamil (`ta`, `p = 0.369`) instead of Telugu/Hindi/English.
- **Root causes (`src/lib/server/whisper-transcriber.ts`):**
  1. **No audio loudness normalization** before ASR: source audio has `mean_volume: -34.3 dB`, `max_volume: -13.8 dB`. Speech floor sits near noise floor; `silencedetect=noise=-35dB:d=0.6` finds 0 silences.
  2. **No `--max-context 0` (`-mc 0`)**: Whisper feeds its previous hallucinated text back into the next 30 s window, causing runaway loops.
  3. **No repetition-loop or collapsed-timestamp sanitizer**: collapsed 40 ms word bursts pass directly into `transcript.json` and captions.
  4. **Wrong language modes:** UI lacked **Hinglish** (Roman script) and **Tenglish** (Roman script) modes. Asking Whisper `-l en` on non-English audio forces English hallucination.
  5. **No Hinglish Apex model** (`Oriserve/Whisper-Hindi2Hinglish-Apex`, Apache-2.0) and **no Telugu→Roman transliteration** pipeline.

## B2. Fast word editing tools missing (High)
- **Steps:** Try to fix a caption mistake in `/edit`.
- **Expected:** Click word to fix, merge/split words, shift timing (`±50 ms`), replace all, undo/redo, and save corrections into a reusable custom dictionary.
- **Actual:** Only inline word edit + delete + undo exist. No merge, split, timing shift, replace-all, or persistent custom dictionary.
- **Root cause:** `src/app/projects/[id]/edit/page.tsx` and `src/lib/schemas/transcript.ts` lacked those operations and dictionary storage.

## B3. Caption styles & OFL fonts limited (High)
- **Steps:** Look for caption template picker in `/edit` or `/brand`.
- **Expected:** 8–12 distinct live-preview templates on the user's video with OFL display fonts (`Montserrat`, `Poppins`, `Anton`, `Bebas Neue`, `Archivo Black`, `Bangers`) and controls for font, size, colors, outline, drag position, and words per line.
- **Actual:** Only 4 plain text styles (`clean`, `bold`, `boxed`, `minimal`) rendered with `Instrument Sans` / system fonts and no live preview thumbnails, no outline/size/words-per-line controls, and no drag positioning.
- **Root cause:** `src/lib/composition/templates.ts` and `src/lib/schemas/brand.ts` only exposed 4 basic CSS classes.

## B4. AI edit director depends on slow CPU LLM (High)
- **Steps:** Click AI Edit in `/edit` with Ollama stopped or slow on Intel i7-1068NG7 CPU.
- **Expected:** One click produces a useful edit immediately (silence/filler/repeat cuts, loudness punch-in zooms, face-tracked reframing, keyword highlight, end CTA), even when Ollama is offline.
- **Actual:** AI Edit fails or takes ~42 s waiting on `qwen3:4b`. `silencedetect` also finds nothing on quiet audio unless loudness-normalized first.
- **Root cause:** `src/lib/server/ollama-planner.ts` runs the LLM for everything instead of **rules first, LLM second** (hook, keywords, graphic copy only).

## B5. Graphics & CTAs cannot be positioned, resized, or edited inline (High)
- **Steps:** Try to add a Subscribe / Like / Follow / Lower third at the playhead and adjust its placement or text.
- **Expected:** Add at playhead, drag on preview, resize, set start/end timing, edit text, delete, undo — and prove each in both `9:16` and `16:9` exported frames.
- **Actual:** Graphics/CTAs are mostly static preset pills with fixed positions (only global CTA X/Y sliders in `/brand`) and no per-overlay drag/resize/timing editor in `/edit`.
- **Root cause:** `src/lib/schemas/edl.ts` graphic/CTA events lacked optional `x`, `y`, `scale` fields, and `src/app/projects/[id]/edit/page.tsx` lacked interactive overlay controls.

## B6. Export parity & `@tscaps/engine` evaluation (Medium)
- **Steps:** Check whether `@tscaps/engine` can replace our composition renderer without breaking license policy or server-side AAC/LUFS export.
- **Findings (spike in `docs/DECISIONS.md`):**
  - `@tscaps/engine` (`MIT`) is **browser-only** (*"The engine does not run in Node"*) and depends on `@huggingface/transformers@^4.2.0` + `onnxruntime-web@^1.27.0`. Using it for export would require WebCodecs in-browser AAC encoding (which pulls the banned LGPL `@mediabunny/aac-encoder`) or Opus without our verified FFmpeg `-14 LUFS` H.264 High + AAC-LC pipeline.
  - However, `tscaps/presets/` (`MIT`, commit `2e9b24e73d3651a11673ec4e99675c87bd30a4d3`) has zero banned deps and zero `gsap`/`sharp` — ideal CSS caption & graphic design patterns to bring into our **single shared HTML/CSS/SVG composition renderer** (`src/lib/composition/templates.ts`).
  - `tscaps/apps/studio` (`AGPL-3.0`) is **strictly excluded**.

## B7. Vanished projects & non-atomic JSON writes (Critical — Stage 1 Fixed)
- **Steps:** Audit earlier disappearance of `proj-20261230100645-fe15f5` / `proj-20261230085611-0b6835` (and later `proj-20261230182855-1a5cae` / `proj-20261230183427-31a0fc`) from `.firsttake-data/projects/`.
- **Root causes found:**
  1. `deleteProject(id)` in `src/lib/server/project-store.ts` ran `fs.rmSync(dir, { recursive: true, force: true })` immediately with zero trash/recovery window.
  2. Earlier smoke-test scripts ran directly against the live `.firsttake-data/` directory instead of an isolated temporary `FIRSTTAKE_DATA_DIR`.
  3. `src/app/api/dictionary/route.ts`, `waveform/route.ts`, and `assets/route.ts` wrote files with plain `fs.writeFileSync` (not atomic/fsynced), and `whisper-transcriber.ts` / `dictionary/route.ts` computed `DATA_ROOT` at module import time rather than dynamically.
- **Note on exact deletion event:** Transcript audit (`transcript_full.jsonl`) confirmed `proj-20261230100645-fe15f5` existed at `2026-12-30T17:58Z` (`L2120`); no agent tool called `DELETE` on `fe15f5` or `0b6835` (`L2156` only deleted its own newly created test IDs `$ID1`/`$ID2`). Any UI delete or external delete permanently erased files instantly because of `fs.rmSync`.
- **Fix (Stage 1):**
  - Replaced hard delete with 7-day Trash (`moveProjectToTrash`, `restoreProjectFromTrash`, `purgeExpiredTrash`, `/api/trash`, `/api/trash/[id]`, and Trash drawer on `/`).
  - Converted all JSON/asset writes to `writeFileAtomic` / `writeJsonAtomic` (`fsyncSync` + rename + best-effort dir `fsyncSync`).
  - Added dynamic `getDataRoot()` / `getProjectsDir()` / `getTrashDir()` / `getDictionaryPath()` getters so tests can always isolate via `FIRSTTAKE_DATA_DIR`.
  - Added `scripts/backup.mjs` (`pnpm backup`) and `scripts/restore.mjs` (`pnpm restore`) with SHA-256 checksum verification, path-traversal checks, staging validation, and `--force` safety backup.
  - Verified in isolated temp dir (`tests/unit/project-store.test.ts`); real `.firsttake-data/projects/proj-20270101120611-56dc59` and `dictionary.json` untouched.

## B8. Preview-vs-export & visual parity bugs caught by real-Chrome Playwright (Stage 2 Fixed)
- **Found & fixed by `tests/e2e/editor.spec.ts` (real Chrome 159 + pixel/frame diff):**
  1. **Stale EDL race on `Suggest edits`:** Clicking `Suggest edits` within `300 ms` of clicking `Yellow Punch` caused `POST /director` to read stale `captionStyle: "clean"` from disk and overwrite `"yellow_punch"`. Fixed via `flushSaveAsync()` inside `runDirector()` (`src/app/projects/[id]/edit/page.tsx`).
  2. **White-on-white `keyword` and `step` badges:** `templates.ts` hardcoded `color:#ffffff` on `background:var(--ft-accent)` (default `#EDEDEF`). Fixed to `color:var(--ft-cta-fg)` for WCAG-contrast text.
  3. **Double-highlighted caption words at boundaries:** `[start-0.02, end+0.04]` lit up two adjacent words simultaneously. Fixed to select exactly one active word per frame, plus defensive `if (!res.event.enabled) continue;`.
  4. **Filler word in `rules-director` keyword phrase:** `"firsttake um"` appeared when a filler sat after the keyword. Fixed by filtering `w.kind !== "filler"` before selecting keyword phrases.
  5. **Thumbnail title text never burned onto JPEG:** Only wrote a `.txt` sidecar. Added headless Chrome `renderThumbnailWithTitle()` in `src/lib/server/ffmpeg-renderer.ts` (verified pixel diff + visual inspection on `thumb-16x9.jpg`).
  6. **Music preview & disabled music export mismatch:** Added synced `<audio>` music preview + YouTube end-screen `#1b1c1e` backdrop in `/edit`, respected disabled `music` events in `ffmpeg-renderer.ts`, fixed hardcoded `cropOffsetY: 0.5` + polling cleanup in `/export`, and switched CDP port to OS-assigned free port (`getFreePort()`).
  7. **404 favicon console error:** Added `src/app/icon.svg` matching the joined-`tt` monogram badge.
  8. **Cloud speech consent:** Added one-time consent dialog (`localStorage: firsttake:cloud-speech-consent:v1`) with plain copy and zero model names before cloud captioning / smart edit.
