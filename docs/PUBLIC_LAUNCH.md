# GOAL: deploy firsttake publicly as a polished product I can show on LinkedIn

Audience: friends, family, recruiters and curious visitors. Expect few users, but assume any stranger can find it and try to abuse it.

**Finish line:** a visitor opens my link, understands firsttake in 10 seconds, tries it without an account, signs up, is guided through a first video, and exports it. I can see and control usage.

Read AGENTS.md, docs/PROGRESS.md, FINAL_REPORT.md, DEPLOY.md and BUGS.md. Check claims against code.

## Authority and limits
Decide routine matters yourself and record them in DECISIONS.md. Free open-source dependencies that pass the license gate are approved. Commit, secret-scan and push after each green stage.
Ask before: spending money, creating any outside account, deleting or migrating real data without a verified backup, or making the site public.
Never print or commit secrets, fake a result, invent testimonials or user counts, or weaken a test. No new editing features, and no phone camera.

## 1. Backend for strangers
- Move users, sessions, projects, jobs and usage from JSON files to SQLite with migrations. Check current Node 26 SQLite support first. Back up, migrate, verify counts and keep a rollback.
- Fix every remaining medium security finding.
- Sign-up modes by setting: open (default), approval, invite. Strong password rules. Rate limits per account and IP. Optional Cloudflare Turnstile, off unless keys exist.
- Protect my Sarvam credits: per-user free minutes, a global daily and monthly cap, video length limit of 3 minutes, and a one-click pause. When a cap is hit, say so kindly.
- Protect the server: upload size and type checks, FFmpeg and Chrome timeouts and resource limits, non-root container, one export at a time with a visible queue position.
- Storage: per-user quota; delete media after 7 days with a clear warning on screen and a download button.
- Admin page for me only: users, usage, jobs, errors, disk, disable account, reset password, delete content, pause sign-ups. The first visitor must never become owner.

## 2. Public front door
- Landing page that works on phones and laptops: one clear sentence, real product screenshots, how it works in three steps, a demo video slot for me to fill, and Try demo and Sign up buttons. Link-preview image and title for LinkedIn.
- Most visitors will be on phones: let them watch and understand there, then "send this link to your laptop". The editor stays laptop Chrome/Edge.
- Demo without account: a sample project with a properly licensed or generated clip and captions already made. Visitors can edit and restyle it. It makes no paid calls and resets itself.
- Privacy and terms pages in plain words: what is stored, for how long, that audio and transcript go to a cloud speech service, and how to delete everything. Add working "Delete my account and data".
- Short About section: built by me with AI coding agents; links to github.com/jaggureddy11/First-Take and linkedin.com/in/jaggureddy.

## 3. Onboarding and tour
- After sign-up: two questions only (Reel or YouTube; caption language), then the sample project or record/import.
- A short tour of at most 5 steps, skippable, replayable from Help, never blocking. Build it simply or use a permissively licensed library.
- Contextual one-line hints the first time a screen is used. Camera and mic permission explained before the browser asks.
- A getting-started checklist: record or import, Auto edit, change a caption, export.
- Every empty, loading, error and limit state says what to do next.

## 4. Design
- Calm, premium, consistent with the firsttake wordmark. No gradient slop, glass, sparkle icons or rows of identical cards.
- One main action per screen. Plain words.
- A reviewer subagent, acting as someone who never edited video, runs the whole journey. Check phone widths for public pages, and 1280x600, 1366x650 and 1440x900 for the app. Check keyboard access and contrast. Fix the findings.

## 5. Deploy
- Target: Oracle Cloud Always Free ARM (2 OCPU, 12 GB) with Docker and HTTPS through Caddy. Free hostname by default, my own domain if I give one. Check current official limits and terms first.
- Write one script, deploy.sh, that takes the server's SSH address and does setup, firewall, HTTPS, secrets entry (typed by me, hidden), start, health check, nightly backup with a tested restore, and update and rollback.
- Add uptime check, log rotation, disk alerts.
- Measure on the real server: export time, memory, two users at once.
- If free capacity is unavailable, stop and show me paid options with current prices.

## 6. Prove it
End-to-end tests for visitor, demo, sign-up, tour, record/import, Auto edit, export, delete account, caps and admin. A separate security subagent attacks the public routes. Then test the live URL.

## Order and report
1, 2, 3, 4, 6 locally, then 5, then 6 again live. Keep PROGRESS.md current so a new session can resume.
Final report, under one page: live URL, pass or fail with evidence, what is unproven, monthly cost, and my remaining steps.
Also give me a 45-second demo video script and an honest LinkedIn post draft with no invented numbers.
