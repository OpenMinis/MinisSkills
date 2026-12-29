#!/bin/sh
# Smart connect/reconnect helper for ios-loopback on Wi-Fi and pure cellular (5G).
# 1. Reuses live persistent tunnel if already connected (unless --force).
# 2. Tries direct connect first (instant on Wi-Fi, zero network disruption).
# 3. On pure cellular (ConnectionRefused), starts a retry window in the shared
#    daemon and triggers the bundled "Loopback Reconnect" iOS Shortcut via
#    `apple-open`, then returns to OpenMinis via x-callback-url.
set -eu

BIN="${IOS_LOOPBACK_BIN:-$(command -v ios-loopback || echo /usr/local/bin/ios-loopback)}"
SHORTCUT_URL="shortcuts://x-callback-url/run-shortcut?name=Loopback%20Reconnect&x-success=minis%3A%2F%2F&x-cancel=minis%3A%2F%2F&x-error=minis%3A%2F%2F"
RETRY_SECS=20
REVERIFY_DELAY=3
FORCE=0
NO_SHORTCUT=0

while [ "$#" -gt 0 ]; do
  case "$1" in
    --force) FORCE=1; shift ;;
    --retry-secs) RETRY_SECS="$2"; shift 2 ;;
    --no-shortcut) NO_SHORTCUT=1; shift ;;
    -h|--help)
      cat << 'EOF'
Usage: ios-loopback-reconnect [OPTIONS]

Options:
  --force         Force reconnect even if tunnel is already alive
  --retry-secs N  Cellular retry window in seconds (default: 20)
  --no-shortcut   Do not invoke apple-open; wait for manual cellular toggle
EOF
      exit 0
      ;;
    *) echo "unknown option: $1" >&2; exit 2 ;;
  esac
done

# Step 1: reuse live persistent tunnel when not forced.
if [ "$FORCE" -eq 0 ]; then
  STATUS_OUT="$("$BIN" status 2>/dev/null || true)"
  if printf '%s' "$STATUS_OUT" | grep -q '"connected":[[:space:]]*true'; then
    printf '%s\n' "$STATUS_OUT"
    exit 0
  fi
fi

# Step 2: try direct connect first (succeeds immediately on Wi-Fi without touching cellular).
FORCE_FLAG=""
[ "$FORCE" -eq 1 ] && FORCE_FLAG="--force"
if DIRECT_OUT="$("$BIN" connect $FORCE_FLAG 2>&1)"; then
  printf '%s\n' "$DIRECT_OUT"
  exit 0
fi

# Only fall back to offline-window reconnect if 10.7.0.1:49152 refused the cellular handshake.
if ! printf '%s' "$DIRECT_OUT" | grep -qi 'ConnectionRefused\|Connection refused'; then
  printf '%s\n' "$DIRECT_OUT" >&2
  exit 1
fi

# Step 3: pure cellular path — start retry loop in background, then trigger "Loopback Reconnect".
TMP_OUT="$(mktemp /tmp/ios-loopback-reconnect.XXXXXX)"
trap 'rm -f "$TMP_OUT"' EXIT

"$BIN" connect --retry-secs "$RETRY_SECS" $FORCE_FLAG >"$TMP_OUT" 2>&1 &
CONN_PID=$!
sleep 0.4

if [ "$NO_SHORTCUT" -eq 0 ]; then
  OPENER="$(command -v apple-open || true)"
  if [ -z "$OPENER" ]; then
    echo "warning: apple-open not found; toggle Cellular Data manually for 2-3s..." >&2
  else
    "$OPENER" "$SHORTCUT_URL" >/dev/null 2>&1 || \
      echo "warning: failed to launch Shortcut 'Loopback Reconnect' (install assets/Loopback Reconnect.shortcut first)" >&2
  fi
fi

if wait "$CONN_PID"; then
  if [ "$REVERIFY_DELAY" -gt 0 ]; then
    sleep "$REVERIFY_DELAY"
  fi
  "$BIN" status
  exit 0
else
  cat "$TMP_OUT" >&2
  exit 1
fi
