#!/usr/bin/env bash
set -uo pipefail

# Resolve repo root cleanly even when double-clicked from Finder (spaces safe).
APP_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$APP_DIR"

PORT="${PORT:-3000}"
HOST="127.0.0.1"
URL="http://${HOST}:${PORT}"
DATA_DIR="${FIRSTTAKE_DATA_DIR:-$APP_DIR/.firsttake-data}"

pause_on_error() {
  echo ""
  echo "Press Enter to close this window..."
  read -r _
  exit 1
}

open_chrome() {
  if [ -d "/Applications/Google Chrome.app" ]; then
    open -a "Google Chrome" "$URL" >/dev/null 2>&1 || open "$URL" >/dev/null 2>&1 || true
  else
    open "$URL" >/dev/null 2>&1 || true
  fi
}

echo "=== Starting firsttake ==="

# 1. Load nvm & Node 26 LTS if installed via nvm.
if [ -s "${HOME}/.nvm/nvm.sh" ]; then
  # shellcheck disable=SC1091
  source "${HOME}/.nvm/nvm.sh" >/dev/null 2>&1
  nvm use 26 >/dev/null 2>&1 || true
fi

if ! command -v node >/dev/null 2>&1; then
  echo "Error: Node.js is not installed."
  echo "Install Node 26 LTS (https://nodejs.org or 'nvm install 26') and double-click again."
  pause_on_error
fi

NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]")"
if [ "${NODE_MAJOR}" -lt 22 ]; then
  echo "Error: Node $(node -v) is too old. Please install Node 26 LTS ('nvm install 26')."
  pause_on_error
fi
echo "Node: $(node -v)"

# 2. Check FFmpeg / ffprobe.
if ! command -v ffmpeg >/dev/null 2>&1 || ! command -v ffprobe >/dev/null 2>&1; then
  echo "Error: FFmpeg or ffprobe was not found on PATH."
  echo "Install FFmpeg (for example, 'brew install ffmpeg') and double-click again."
  pause_on_error
fi
echo "FFmpeg: OK"

# 3. Check .env exists and contains a non-empty SARVAM_API_KEY (never print the key).
if [ ! -f "$APP_DIR/.env" ]; then
  echo "Error: Missing .env file in $APP_DIR"
  echo "Copy .env.example to .env and add your SARVAM_API_KEY."
  pause_on_error
fi
if ! grep -Eq '^SARVAM_API_KEY=[^[:space:]#]+' "$APP_DIR/.env"; then
  echo "Warning: SARVAM_API_KEY is empty in .env."
  echo "Captions will use local offline fallback if available, or fail until the key is added."
else
  echo "Speech key: configured (value hidden)"
fi

# 4. If firsttake is already healthy on this port, open Chrome right away.
if curl -sf "${URL}/api/health" >/dev/null 2>&1; then
  echo "firsttake is already running at ${URL}."
  echo "Opening Chrome..."
  open_chrome
  exit 0
fi

# 5. Check if another program is already using the port.
if command -v lsof >/dev/null 2>&1 && lsof -iTCP:"${PORT}" -sTCP:LISTEN -t >/dev/null 2>&1; then
  echo "Error: Port ${PORT} is already in use by another program."
  echo "Close that app or start with a different port: PORT=3001 \"$0\""
  pause_on_error
fi

# 6. Install deps or build only if needed.
if [ ! -d "$APP_DIR/node_modules" ]; then
  if ! command -v pnpm >/dev/null 2>&1; then
    echo "Error: pnpm is not installed. Run 'npm install -g pnpm@10.30.1' and try again."
    pause_on_error
  fi
  echo "Installing dependencies (first time only)..."
  pnpm install --frozen-lockfile || pause_on_error
fi

if [ ! -f "$APP_DIR/.next/BUILD_ID" ] || [ "$APP_DIR/package.json" -nt "$APP_DIR/.next/BUILD_ID" ]; then
  if ! command -v pnpm >/dev/null 2>&1; then
    echo "Error: pnpm is not installed. Run 'npm install -g pnpm@10.30.1' and try again."
    pause_on_error
  fi
  echo "Building firsttake (one-time setup)..."
  pnpm build || pause_on_error
fi

mkdir -p "$DATA_DIR"

echo "Starting server at ${URL}..."
echo "Keep this window open while using firsttake. Press Ctrl+C to stop."
echo ""

export FIRSTTAKE_DATA_DIR="$DATA_DIR"
export NODE_ENV="production"
node "$APP_DIR/node_modules/next/dist/bin/next" start -p "$PORT" -H "$HOST" &
SERVER_PID=$!

cleanup() {
  echo ""
  echo "Stopping firsttake..."
  kill "$SERVER_PID" >/dev/null 2>&1 || true
  wait "$SERVER_PID" >/dev/null 2>&1 || true
  echo "Stopped cleanly."
}
trap cleanup INT TERM EXIT

READY=0
for _ in $(seq 1 40); do
  if curl -sf "${URL}/api/health" >/dev/null 2>&1; then
    READY=1
    break
  fi
  if ! kill -0 "$SERVER_PID" >/dev/null 2>&1; then
    echo "Error: Server stopped unexpectedly. Check the messages above."
    pause_on_error
  fi
  sleep 0.5
done

if [ "$READY" -eq 1 ]; then
  echo "Ready! Opening ${URL} in Chrome..."
  open_chrome
else
  echo "Warning: Server did not respond within 20 seconds, still waiting..."
fi

wait "$SERVER_PID"
