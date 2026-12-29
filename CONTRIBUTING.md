# Contributing to `firsttake`

Thank you for contributing to `firsttake`. This project is licensed under
Apache-2.0 and requires **no paid API and no external account** to run locally.

## Ground Rules

1. **Licenses:** Only add dependencies under `MIT`, `BSD`, `ISC`, `Apache-2.0`,
   `OFL-1.1` (fonts), `Unlicense`, or unmodified `MPL-2.0`. Do **not** add
   `GPL`/`AGPL`/`SSPL`/source-available libraries, `gsap` (including templates
   or CDN links), `sharp`, `@ffmpeg/core`, or `@mediabunny/aac-encoder`.
2. **Checks before PR:**
   - `pnpm typecheck`
   - `pnpm test`
   - `pnpm check:licenses`
   - `pnpm build`
3. **Commits:** Keep commits small and single-concern.
4. **Honest measurements:** Never fabricate benchmark numbers or weaken test
   thresholds. On hardware without a discrete GPU, mark GPU metrics
   `"not measured"`.
5. **Models & external tools:** Never auto-download model weights. Document
   exact byte size, source, and license in `docs/MODEL_LICENSES.md`.
6. **AI output:** Validate all external and AI inputs with Zod. Never invent
   words, stats, or quotes in a creator's voice.

## Reporting Bugs

Include OS, CPU/RAM, Chrome version, exact steps to reproduce, and any console
or `ffprobe` output. Never include secrets or private video files.
