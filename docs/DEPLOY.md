# Deployment Guide — `firsttake`

`firsttake` runs as a single Node 26 server + separate-process FFmpeg + Chromium (no local AI models, no external database daemon required). Speech-to-text and edit suggestions use Sarvam AI server-side via `SARVAM_API_KEY`.

> **Before sharing any URL:** Open `/login` and create the **owner** account first (optionally guard first-run setup with `FIRSTTAKE_ADMIN_SETUP_TOKEN` in `.env`). All other users can only join with a single-use invite code you create from **Invites** on the home page.

---

## Measured 2-Core Export Benchmark
Measured on Intel `i7-1068NG7` throttled to **2 CPU threads** (`-threads 2`), `120 s` `1280×720 @ 30 fps` input → `1080×1920` (`9:16`) `libx264 -preset veryfast -crf 20` + `aac 192k 48 kHz` + `loudnorm`:
- **Video/audio encode:** `52 s`
- **`loudnorm` pass:** `8 s`
- **Total FFmpeg time:** **`60 s`** (`6.4 MB` MP4 — ~`2×` faster than realtime)
- **Plus Chrome overlay pass:** expect ~`15–40 s` extra when burning captions/graphics, so a typical 2-minute video exports in roughly `1.5–2 min` on 2 CPU cores. *(Oracle Ampere A1 ARM timing was not measured on real ARM hardware.)*

---

## Path A: Share privately from your Mac via Tailscale Serve (HTTPS)

Best for **you + a few friends** with zero cloud bill and zero router port-forwarding.

### 1. Start `firsttake` locally on port `3000`
```bash
source ~/.nvm/nvm.sh && nvm use 26
pnpm build
pnpm start
```
*(Ensure `.env` contains `SARVAM_API_KEY=...` — never commit `.env`.)*

### 2. Install & sign in to Tailscale
Install Tailscale on your Mac and enable **HTTPS Certificates** and **MagicDNS** in your Tailscale Admin Console (`DNS` tab).

### 3. Share port `3000` over HTTPS inside your tailnet
Per official Tailscale Serve documentation:
```bash
tailscale serve --bg 3000
tailscale serve status
```
- Tailscale automatically provisions a valid HTTPS certificate for `https://<your-mac>.<your-tailnet>.ts.net` and forwards `x-forwarded-proto: https`, so `firsttake` automatically marks session cookies `Secure` + `HttpOnly` + `SameSite=Lax`.
- Share your node privately with your friend in the Tailscale Admin Console (do **not** use `tailscale funnel` — keep it private inside your tailnet).
- To stop sharing:
  ```bash
  tailscale serve --https 443 off
  ```

### 4. Nightly backups on Mac
Add a cron/launchd job running:
```bash
cd "/path/to/WEB APP" && pnpm backup -- --out ./backups --keep 14
```
Restore safely to a fresh directory anytime:
```bash
pnpm restore -- --archive ./backups/firsttake-backup-YYYYMMDDTHHMMSSZ.tar.gz --data-dir ./restored-data
```

---

## Path B: Oracle Cloud Always Free ARM server (2 OCPU, 12 GB RAM) with HTTPS

### Current Official Oracle Cloud Always Free Limits (checked 2 January 2027)
- **Compute (`VM.Standard.A1.Flex`, Ampere ARM64):** **2 OCPUs + 12 GB RAM** total across the tenancy (`1,500` OCPU-hours / `9,000` GB-hours per month). Can run as 1× (`2 OCPU / 12 GB`) or 2× (`1 OCPU / 6 GB`).
- **Block Volume storage:** **200 GB** total (minimum `47 GB` boot volume per instance).
- **Outbound egress:** **10 TB / month** across the tenancy.
- **Idle instance reclamation policy:** Oracle reserves the right to reclaim an Always Free instance if **all three** persist for **7 days**:
  1. 95th-percentile CPU utilization `< 20%`
  2. Network utilization `< 20%`
  3. Memory utilization `< 20%` *(Ampere A1 only)*
  - **Always copy `./backups/` off-host** regularly so a reclaimed VM can never lose recordings.
- *(Verify current terms on Oracle's official documentation before creating an account.)*

### 1. Provision the VM (manual step)
Create an Ubuntu ARM64 `VM.Standard.A1.Flex` instance (**2 OCPU, 12 GB RAM**, `100 GB` boot volume). Open ingress TCP ports `80` and `443` in both Oracle's VCN Security List and host firewall (`ufw`). Keep port `3000` closed to the public internet.

### 2. Install Docker & Caddy on the server
```bash
sudo apt-get update && sudo apt-get install -y docker.io docker-compose-plugin caddy git
sudo usermod -aG docker "$USER"
```

### 3. Clone, configure `.env`, and start `docker compose`
```bash
git clone https://github.com/jaggureddy11/First-Take.git
cd First-Take
cp .env.example .env
# Edit .env: set SARVAM_API_KEY and a random FIRSTTAKE_ADMIN_SETUP_TOKEN
chmod 600 .env
docker compose up -d --build
docker compose ps
```
`docker-compose.yml` configures:
- Persistent volume `firsttake-data` mounted at `/data` (projects, trash, auth, usage, dictionaries, jobs).
- Built-in healthcheck polling `GET /api/health` every `30 s`.
- `restart: unless-stopped`.
- Log rotation (`json-file`, `10m × 3` on `app`, `5m × 2` on `backup`) — no secrets are printed to logs.
- Nightly backup sidecar (`backup`) writing SHA-256-verified `.tar.gz` archives to `./backups/` (retains 14).
- Concurrency caps: `FIRSTTAKE_MAX_EXPORTS=1`, `FIRSTTAKE_MAX_TRANSCRIBES=2` so 12 GB RAM stays comfortable.

### 4. Multi-arch image build (optional registry publish)
```bash
docker buildx build --platform linux/amd64,linux/arm64 -t ghcr.io/<you>/firsttake:latest .
```
*(No local AI models are included in the image.)*

### 5. HTTPS with Caddy
Replace `studio.example.com` with your domain pointing at the VM's public IP in `/etc/caddy/Caddyfile`:
```caddy
studio.example.com {
    reverse_proxy 127.0.0.1:3000
}
```
Reload Caddy:
```bash
sudo systemctl reload caddy
```
Caddy automatically obtains and renews TLS certificates and sends `X-Forwarded-Proto: https`.

### 6. First sign-in & invite friends
1. Visit `https://studio.example.com/login`.
2. Create the **owner** account (entering `FIRSTTAKE_ADMIN_SETUP_TOKEN`).
3. Click **Invites** on `/` to create single-use 7-day invite links with per-user monthly caption-minute and storage limits.
4. Confirm backups land in `./backups/` daily and copy them off-host periodically.

---

## Local Verification Status
- **Docker daemon:** Not running on this Mac during Stage 5 (`DOCKER_RUNNING=no`), so `docker build` / `docker compose up` were **not executed locally**. Run `docker compose config` and `docker compose up -d --build` on a host with Docker running before opening access to friends.
- **License note:** Container builds installing Debian's GPL `ffmpeg` package carry GPL source compliance obligations if redistributed publicly — see [FFMPEG_AND_CODECS.md](file:///Users/apple/Desktop/PROJECTS/WEB%20APP/docs/FFMPEG_AND_CODECS.md).
