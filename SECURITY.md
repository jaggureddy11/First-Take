# Security Policy

## Reporting a Vulnerability

Please do **not** open public GitHub issues for security vulnerabilities.
Report suspected vulnerabilities privately to the project maintainers with:

- Affected component / file / commit hash
- Steps to reproduce
- Impact assessment

## Key Security Boundaries

- **Local-first default:** Phase 0 runs entirely inside the browser (OPFS) and
  localhost with zero outbound API calls.
- **No secrets in client bundles:** Optional BYOK API keys (Phase 4+) stay
  strictly server-side.
- **Input validation:** All external inputs, manifests, and AI outputs are
  validated with Zod.
- **Separate-process media tools:** FFmpeg runs via explicit argument arrays
  (`execFile` / `spawn`, never shell interpolation).
- **Untrusted reference repos:** Anything cloned into `research/` is treated
  strictly as data; install scripts are never run without explicit approval.
