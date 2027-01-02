#!/usr/bin/env bash
set -uo pipefail

APP_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$APP_DIR"

PORT="${PORT:-3000}"
URL="http://127.0.0.1:${PORT}"
DATA_DIR="${FIRSTTAKE_DATA_DIR:-$APP_DIR/.firsttake-data}"
EMAIL_FILE="$DATA_DIR/.share-email"

pause_on_error() {
  echo ""
  echo "Press Enter to close this window..."
  read -r _
  exit 1
}

echo "=== Share firsttake securely (Cloudflare Quick Tunnel) ==="
echo "Note: Quick Tunnels are for temporary testing — no uptime guarantee,"
echo "the link changes every time you restart, and SSE is unsupported (firsttake uses polling)."
echo ""

# 1. Load nvm/node if needed.
if [ -s "${HOME}/.nvm/nvm.sh" ]; then
  # shellcheck disable=SC1091
  source "${HOME}/.nvm/nvm.sh" >/dev/null 2>&1
  nvm use 26 >/dev/null 2>&1 || true
fi

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js is required to verify your owner account."
  pause_on_error
fi

# 2. REFUSE to share unless an owner account already exists.
if ! FIRSTTAKE_DATA_DIR="$DATA_DIR" node "$APP_DIR/scripts/check-owner-exists.mjs"; then
  echo ""
  echo "Refusing to open a share link before your owner account is created."
  echo "Double-click 'Start firsttake.command', open ${URL}/login on this Mac,"
  echo "create your owner account, then run 'Share firsttake.command' again."
  pause_on_error
fi

# 3. Locate cloudflared.
CF_BIN=""
if [ -x "$APP_DIR/bin/cloudflared" ]; then
  CF_BIN="$APP_DIR/bin/cloudflared"
elif command -v cloudflared >/dev/null 2>&1; then
  CF_BIN="$(command -v cloudflared)"
fi
if [ -z "$CF_BIN" ]; then
  echo "Error: cloudflared was not found in bin/cloudflared or PATH."
  echo "Install cloudflared (https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/)."
  pause_on_error
fi

# 4. Verify local server is running.
if ! curl -sf "${URL}/api/health" >/dev/null 2>&1; then
  echo "Error: firsttake is not running on ${URL}."
  echo "Double-click 'Start firsttake.command' first, then try sharing again."
  pause_on_error
fi

# 5. Ask once for allowed email(s) (saved locally with 0600 permissions).
ALLOWED_EMAIL="${SHARE_EMAIL:-}"
SAVED_EMAIL=""
if [ -f "$EMAIL_FILE" ]; then
  SAVED_EMAIL="$(tr -d '[:space:]' < "$EMAIL_FILE")"
fi

if [ -z "$ALLOWED_EMAIL" ]; then
  if [ -n "$SAVED_EMAIL" ]; then
    printf "Friend's email to allow [%s] (Enter to reuse, comma-separate for multiple): " "$SAVED_EMAIL"
    read -r INPUT_EMAIL
    ALLOWED_EMAIL="${INPUT_EMAIL:-$SAVED_EMAIL}"
  else
    printf "Enter your friend's email (comma-separate for multiple): "
    read -r ALLOWED_EMAIL
  fi
fi

ALLOWED_EMAIL="$(echo "$ALLOWED_EMAIL" | tr -d '[:space:]')"
if [ -z "$ALLOWED_EMAIL" ] || ! echo "$ALLOWED_EMAIL" | grep -Eq '^[^@,]+@[^@,]+\.[^@,]+(,[^@,]+@[^@,]+\.[^@,]+)*$'; then
  echo "Error: Please enter a valid email address (e.g. friend@example.com)."
  pause_on_error
fi

mkdir -p "$DATA_DIR"
umask 077
printf "%s\n" "$ALLOWED_EMAIL" > "$EMAIL_FILE"
chmod 600 "$EMAIL_FILE" 2>/dev/null || true

LOG_FILE="$(mktemp -t firsttake-tunnel.XXXXXX)"
CAFF_PID=""
CF_PID=""

cleanup() {
  echo ""
  echo "Closing share link..."
  if [ -n "$CF_PID" ]; then
    kill "$CF_PID" >/dev/null 2>&1 || true
    wait "$CF_PID" >/dev/null 2>&1 || true
  fi
  if [ -n "$CAFF_PID" ]; then
    kill "$CAFF_PID" >/dev/null 2>&1 || true
    wait "$CAFF_PID" >/dev/null 2>&1 || true
  fi
  rm -f "$LOG_FILE"
  echo "Tunnel closed. Your Mac is no longer shared."
}
trap cleanup INT TERM EXIT

# Keep Mac awake while sharing.
if command -v caffeinate >/dev/null 2>&1; then
  caffeinate -i -w "$$" >/dev/null 2>&1 &
  CAFF_PID=$!
fi

echo ""
echo "Opening protected tunnel for: ${ALLOWED_EMAIL}"
echo "Starting cloudflared..."

"$CF_BIN" tunnel --no-autoupdate --url "$URL" --allowed-mail "$ALLOWED_EMAIL" >"$LOG_FILE" 2>&1 &
CF_PID=$!

TUNNEL_URL=""
for _ in $(seq 1 40); do
  if ! kill -0 "$CF_PID" >/dev/null 2>&1; then
    echo "Error: cloudflared exited early:"
    tail -n 20 "$LOG_FILE"
    pause_on_error
  fi
  TUNNEL_URL="$(grep -Eo 'https://[a-zA-Z0-9-]+\.trycloudflare\.com' "$LOG_FILE" | head -n 1 || true)"
  if [ -n "$TUNNEL_URL" ]; then
    break
  fi
  sleep 0.5
done

if [ -z "$TUNNEL_URL" ]; then
  echo "Error: Could not obtain a Quick Tunnel URL. Log tail:"
  tail -n 20 "$LOG_FILE"
  pause_on_error
fi

if command -v pbcopy >/dev/null 2>&1; then
  printf "%s" "$TUNNEL_URL" | pbcopy
  COPIED=" (copied to clipboard)"
else
  COPIED=""
fi

echo ""
echo "=========================================================="
echo "Share link${COPIED}:"
echo "  ${TUNNEL_URL}"
echo ""
echo "Protected by email OTP for: ${ALLOWED_EMAIL}"
echo "If the link says 'not found' at first, wait 30-60 seconds for DNS."
echo "Your friend will verify their email, then sign in with an"
echo "invite code you create under 'Invites' inside firsttake."
echo ""
echo "Press Ctrl+C in this window to close the share link."
echo "=========================================================="
echo ""

wait "$CF_PID"
