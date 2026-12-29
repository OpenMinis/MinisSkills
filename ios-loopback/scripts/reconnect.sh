#!/bin/sh
# Smart connect/reconnect helper for ios-loopback on Wi-Fi and pure cellular (5G).
# 1. Reuses live persistent tunnel if already connected (unless --force).
# 2. Tries direct connect first (instant on Wi-Fi, zero network disruption).
# 3. On pure cellular (ConnectionRefused), starts a retry window in the shared
#    daemon and triggers an iOS Shortcut via `apple-open` to briefly toggle
#    Airplane Mode / Cellular Data (2-3s) and return via x-callback-url.
set -eu

BIN="${IOS_LOOPBACK_BIN:-$(command -v ios-loopback || echo /usr/local/bin/ios-loopback)}"
SHORTCUT="${IOS_LOOPBACK_SHORTCUT:-Loopback Reconnect}"
SHORTCUT_INPUT="${IOS_LOOPBACK_SHORTCUT_INPUT:-}"
CALLBACK_SCHEME="${IOS_LOOPBACK_CALLBACK_SCHEME:-minis}"
RETRY_SECS="${IOS_LOOPBACK_RETRY_SECS:-20}"
REVERIFY_DELAY="${IOS_LOOPBACK_REVERIFY_DELAY:-3}"
FORCE=0
NO_SHORTCUT=0

while [ "$#" -gt 0 ]; do
  case "$1" in
    --force) FORCE=1; shift ;;
    --shortcut) SHORTCUT="$2"; shift 2 ;;
    --input) SHORTCUT_INPUT="$2"; shift 2 ;;
    --no-input) SHORTCUT_INPUT=""; shift ;;
    --callback) CALLBACK_SCHEME="$2"; shift 2 ;;
    --retry-secs) RETRY_SECS="$2"; shift 2 ;;
    --no-shortcut) NO_SHORTCUT=1; shift ;;
    -h|--help)
      cat << 'EOF'
Usage: ios-loopback-reconnect [OPTIONS]

Options:
  --force                  Force reconnect even if tunnel is already alive
  --shortcut NAME          iOS Shortcut name (default: $IOS_LOOPBACK_SHORTCUT or "Loopback Reconnect")
  --input TEXT             Optional text input passed to Shortcut (default: $IOS_LOOPBACK_SHORTCUT_INPUT or none)
  --no-input               Invoke Shortcut without text input
  --callback SCHEME        URL scheme to return to after Shortcut (default: "minis")
  --retry-secs N           Cellular retry window in seconds (default: 20)
  --no-shortcut            Do not invoke apple-open; wait for manual cellular/airplane toggle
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

# Step 3: pure cellular path — start retry loop in background, then trigger Shortcut.
TMP_OUT="$(mktemp /tmp/ios-loopback-reconnect.XXXXXX)"
trap 'rm -f "$TMP_OUT"' EXIT

"$BIN" connect --retry-secs "$RETRY_SECS" $FORCE_FLAG >"$TMP_OUT" 2>&1 &
CONN_PID=$!
sleep 0.4

if [ "$NO_SHORTCUT" -eq 0 ]; then
  OPENER="$(command -v apple-open || true)"
  if [ -z "$OPENER" ]; then
    echo "warning: apple-open not found; toggle Cellular or Airplane Mode manually for 2-3s..." >&2
  else
    URL="$(python3 - "$SHORTCUT" "$SHORTCUT_INPUT" "$CALLBACK_SCHEME" << 'PY'
import sys, urllib.parse
name, text, scheme = sys.argv[1:4]
params = [("name", name)]
if text:
    params += [("input", "text"), ("text", text)]
cb = f"{scheme}://"
params += [("x-success", cb), ("x-cancel", cb), ("x-error", cb)]
print("shortcuts://x-callback-url/run-shortcut?" + urllib.parse.urlencode(params, quote_via=urllib.parse.quote))
PY
)"
    "$OPENER" "$URL" >/dev/null 2>&1 || echo "warning: apple-open failed to trigger Shortcut '$SHORTCUT'" >&2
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
