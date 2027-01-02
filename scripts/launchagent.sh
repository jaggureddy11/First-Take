#!/usr/bin/env bash
set -euo pipefail

APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
LABEL="com.firsttake.studio"
PLIST_PATH="${HOME}/Library/LaunchAgents/${LABEL}.plist"
LOG_DIR="${APP_DIR}/.firsttake-data/logs"
CMD="${1:-status}"

resolve_node() {
  if [ -s "${HOME}/.nvm/nvm.sh" ]; then
    # shellcheck disable=SC1091
    source "${HOME}/.nvm/nvm.sh" >/dev/null 2>&1
    nvm use 26 >/dev/null 2>&1 || true
  fi
  command -v node
}

case "$CMD" in
  enable)
    NODE_BIN="$(resolve_node)"
    if [ ! -f "${APP_DIR}/.next/BUILD_ID" ]; then
      echo "Build missing — run 'Start firsttake.command' or 'pnpm build' first."
      exit 1
    fi
    mkdir -p "${HOME}/Library/LaunchAgents" "$LOG_DIR"
    cat > "$PLIST_PATH" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LABEL}</string>
  <key>WorkingDirectory</key>
  <string>${APP_DIR}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${NODE_BIN}</string>
    <string>${APP_DIR}/node_modules/next/dist/bin/next</string>
    <string>start</string>
    <string>-p</string>
    <string>3000</string>
    <string>-H</string>
    <string>127.0.0.1</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>NODE_ENV</key>
    <string>production</string>
    <key>PATH</key>
    <string>$(dirname "$NODE_BIN"):/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin</string>
    <key>FIRSTTAKE_DATA_DIR</key>
    <string>${APP_DIR}/.firsttake-data</string>
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${LOG_DIR}/server.log</string>
  <key>StandardErrorPath</key>
  <string>${LOG_DIR}/server-error.log</string>
</dict>
</plist>
EOF
    chmod 644 "$PLIST_PATH"
    plutil -lint "$PLIST_PATH"
    launchctl bootout "gui/$(id -u)/${LABEL}" >/dev/null 2>&1 || true
    launchctl bootstrap "gui/$(id -u)" "$PLIST_PATH"
    echo "Enabled LaunchAgent ${LABEL}. firsttake will now stay running and restart on reboot/crash."
    echo "Turn off anytime with: scripts/launchagent.sh disable"
    ;;
  disable)
    launchctl bootout "gui/$(id -u)/${LABEL}" >/dev/null 2>&1 || true
    rm -f "$PLIST_PATH"
    echo "Disabled and removed LaunchAgent ${LABEL}."
    ;;
  status)
    if [ -f "$PLIST_PATH" ]; then
      echo "Installed: $PLIST_PATH"
      launchctl print "gui/$(id -u)/${LABEL}" 2>&1 | head -n 15 || true
    else
      echo "Not installed (run 'scripts/launchagent.sh enable' to auto-start on login)."
    fi
    ;;
  *)
    echo "Usage: $0 [enable|disable|status]"
    exit 1
    ;;
esac
