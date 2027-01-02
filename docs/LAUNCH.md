# GOAL: make firsttake ready to use and share, with almost no work from me

I have no time to test, configure or answer questions. Do it yourself, decide yourself, and prove it.

**Finish line:** I double-click one file on my Mac, firsttake opens, I sign in, record or import, press **Auto edit**, check the result and export. A second double-click gives my friend a secure link.

## Where things stand
Stages 1-6 of PRODUCTION.md are committed and pushed (1883a5c). Read docs/FINAL_REPORT.md, PROGRESS.md, BUGS.md and AGENTS.md, then verify in code. Still open: GitHub CI result unknown, Docker never run, no sharing launcher, server dies on restart, caption accuracy unmeasured.

## Authority
Do not ask for approval or routine choices. Record decisions in DECISIONS.md.
Pre-approved: free open-source dependencies that pass the license gate; installing cloudflared and Playwright browsers; starting Docker Desktop if installed; a per-user macOS LaunchAgent; commit and push to origin main after green checks and a secret scan.
Already decided: keep Sarvam; leave my dictionary entry as it is (it is opt-in); no new paid services; no hosting account.
Stop only for: payment, sudo, deleting or rewriting my data, or force-pushing. If one task is blocked, note it and continue.

## Never
Never print or commit keys. Never create my owner account or choose my password. Never test on my real data directory. Never leave a public link running. Never fake a result or weaken a test. Do not change capture code without a failing test. No model names in the UI.

## 1. Prove what is claimed
- Check the GitHub Actions run. Fix until green. If you cannot read it, say so.
- Build and smoke-test the Docker image for amd64 and arm64, locally or in CI.
- Rerun typecheck, unit, license gate, build and Playwright from a clean clone.

## 2. Security before sharing
A reviewer subagent who did not write the code attacks it: owner takeover, invite abuse, reading another user's files, path traversal, CSRF, session cookies, login rate limit behind a proxy, upload abuse, SVG, quota bypass.
Critical: the first visitor to /login must not be able to become owner over a public link. Require owner setup from this Mac or with a one-time code shown in my terminal. Fix every high finding and add a test for each.

## 3. Auto edit (one button)
Chain what already exists: captions, then remove long pauses and fillers, then caption style, a few word-anchored zooms, keyword callouts and an end CTA, then show the preview.
- Ask only language and style (Clean, Lively, Punchy). Remember the choice.
- Show plain progress, allow cancel, and list every change with one-click undo per change and for all.
- A failed step keeps earlier results and offers retry.
- Never invent words or numbers.

## 4. Beginner experience
- Three clear steps on screen: Record or import, Edit, Export. Advanced tools stay behind "More".
- Short first-run guide, one main button per screen, plain errors that say what to do.
- Start transcription automatically after recording or import.
- A reviewer subagent acts as a first-time user at 1280x600 and 1440x900; fix what confuses them.

## 5. Accuracy without homework
- When a user corrects captions, save original and corrected text privately, per user, with consent.
- Compute word error rate per language from those corrections and show it on a private page. Label it as based on corrected words only, since uncorrected words may still be wrong.
- Offer to add repeated corrections to the custom dictionary. Never apply silently.

## 6. Reliability
- Chunked, resumable upload for imports too, so large files pass through a tunnel.
- Retry interrupted export and caption jobs once after restart.
- Warn before the disk fills. Clean temporary files only, never projects.
- Make music ducking in preview match export.

## 7. Run and share
- "Start firsttake.command": double-click; checks Node, FFmpeg, .env key present and port, builds if needed, starts, opens Chrome. Readable errors.
- Optional LaunchAgent that restarts the server after crashes and reboots, with an off switch.
- "Share firsttake.command": refuses unless an owner account exists; asks once for my friend's email; starts a Cloudflare Quick Tunnel with --allowed-mail; keeps the Mac awake; prints and copies the link; Ctrl+C closes it.
- Read the current Quick Tunnel docs first. It is for testing, has no uptime guarantee, changes URL each time and does not support server-sent events. Check the app against these limits.
- Test sharing once with a temporary data directory, then close the tunnel.

## Working method
Order: 1, 2, 7, 3, 4, 6, 5. Commit after each. Keep PROGRESS.md current. If credits run low, finish the current step, commit and stop.

## Final report
Under one page: pass or fail per section with evidence, what is still unproven, and no more than three steps for me.
