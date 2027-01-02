# GOAL: make firsttake reliable, accurate and safely usable by me and my friends

The features exist. This phase is about **working correctly**, not adding more. Users: me and one friend now, up to 10 later.

Read AGENTS.md, docs/PROGRESS.md, BUGS.md and DECISIONS.md. Trust the code over past summaries.

## Rules
- Speech-to-text and editing use Sarvam, server-side only. No new providers or paid services without asking.
- Never print, log, commit or ask for keys. Never delete or overwrite my projects or recordings.
- Do not change the capture pipeline without a failing test.
- No model names in the UI. Do tell users that audio and transcript are processed by a cloud speech service, and ask consent once.
- Never claim something works unless you ran it. A screenshot of a black video is not a pass.
- Work stage by stage. Commit after each green stage, run a secret scan, then push to origin main. Never force-push. Keep PROGRESS.md current so work can resume if credits run out.

## Stage 1: Protect data
- Earlier test projects vanished from .firsttake-data. Find out why. Tests and scripts must use a temporary data directory and never touch real data.
- Deleting a project moves it to a 7-day trash. Autosave is atomic. Add backup and restore commands.
- Remove sarvam_test.py and the unused GEMINI_API_KEY from .env.example and docs.

## Stage 2: Prove the editor works
Add Playwright tests in real Chrome (headed if video does not decode headless), with a temporary data directory. Cover: record, import (MP4, MOV, WebM, portrait, no audio, corrupt), caption, edit words, cut, split, trim, reorder, undo/redo, zoom, reframe, graphics, CTAs, music, sound effects, styles, export in all four ratios, SRT.
- For every control: it does what its label says, shows in preview, and appears in the export. Fix it or remove it.
- Compare preview and exported frames at the same timestamps. Check export audio, sync and duration.
- Fix console errors. Check 1280x600, 1366x650 and 1440x900.

## Stage 3: Caption accuracy
- Build a test set from clips I provide: English, Tenglish, Hinglish; quiet, noisy and fast speech. Ask me once for corrected text. Ignore harmless spelling variants.
- Compare codemix and translit plus keyterms on that set. Report word error rate and timing error. Pick by numbers, per language.
- Check chunk joins for missing or repeated words, and timestamps after cuts.
- The custom dictionary must be per user and visible; never silently rewrite words. Ask before keeping the existing "gunde" to "undi" entry.
- Silence, singing or unclear audio must give an honest message, not invented text.
- AI edit suggestions: test on 5 real clips. Each must be anchored to spoken words and useful; benchmark sarvam-105b against sarvam-105b-conversations.

## Stage 4: Multi-user safety (required before anyone else gets a link)
- Login with invite-only accounts. Each user sees only their own projects, media, exports and dictionary. Test that one user cannot fetch another's files by URL.
- Per-user monthly caption-minute limit and storage limit, with a usage display, because everyone shares my Sarvam credits.
- Resumable chunked upload of recordings, with retry. Keep the local copy until the server confirms a complete file.
- Export and transcription queue with limited concurrency, progress, cancel and recovery after restart.
- Validate uploads, limit size, never pass user text to a shell, sanitise uploaded SVG, rate-limit login.
- Clear errors for no credits, rate limit, network loss and full disk.

## Stage 5: Deployment
- A Docker image with Node 26, FFmpeg and Chromium that builds for linux/arm64 and amd64, without local AI models.
- docker compose with persistent data volume, health check, restart policy, logs without secrets, and nightly backup.
- Write docs/DEPLOY.md for two paths: (A) my Mac shared privately with Tailscale Serve over HTTPS; (B) an Oracle Cloud Always Free ARM server (2 OCPU, 12 GB) with HTTPS. Check current official docs for limits and terms.
- Measure export time for a 2-minute video on 2 CPU cores. Do not create accounts or deploy; give me exact steps.

## Stage 6: Finish
- Update AGENTS.md, SPEC.md and README: they still describe the app as API-free and local AI.
- CI on GitHub: typecheck, unit, end-to-end, license gate, build.
- First-run guide for a beginner: record or import, caption, edit, export.

## Done
A friend signs in on their own laptop over HTTPS, records or imports, gets captions with a measured error rate, edits, exports a file that matches the preview, and cannot see my projects. Restarting the server loses nothing.

Final report: per stage pass/fail with evidence, measured numbers, what is still weak, and the steps only I can do.
