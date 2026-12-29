#!/bin/sh
# Install ios-loopback static binary (aarch64-unknown-linux-musl) from GitHub
# Releases (latest by default, or pinned via IOS_LOOPBACK_VERSION), verify its
# SHA-256 against the release's SHA256SUMS.txt (or IOS_LOOPBACK_SHA256), and
# register the CLI + cellular reconnect helper.
set -eu

IOS_LOOPBACK_REPO="${IOS_LOOPBACK_REPO:-zh0ngtian/ios-loopback}"
IOS_LOOPBACK_VERSION="${IOS_LOOPBACK_VERSION:-latest}"
IOS_LOOPBACK_ASSET="ios-loopback-aarch64-unknown-linux-musl"
IOS_LOOPBACK_SHA256="${IOS_LOOPBACK_SHA256:-}"
IOS_LOOPBACK_URL="${IOS_LOOPBACK_URL:-}"
IOS_LOOPBACK_SHA256_URL="${IOS_LOOPBACK_SHA256_URL:-}"

SCRIPT_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
TARGET_BIN="/usr/local/bin/ios-loopback"
TARGET_RECONNECT="/usr/local/bin/ios-loopback-reconnect"
CONF_DIR="${HOME:-/root}/.config/ios-loopback"
LOCAL_BIN="${IOS_LOOPBACK_LOCAL_BIN:-}"

while [ "$#" -gt 0 ]; do
  case "$1" in
    --local) LOCAL_BIN="$2"; shift 2 ;;
    --version) IOS_LOOPBACK_VERSION="$2"; shift 2 ;;
    -h|--help)
      echo "Usage: sh scripts/setup.sh [--version <tag|latest>] [--local /path/to/ios-loopback]"
      exit 0
      ;;
    *) echo "error: unknown option: $1" >&2; exit 2 ;;
  esac
done

ARCH="$(uname -m)"
if [ "$ARCH" != "aarch64" ] && [ "$ARCH" != "arm64" ]; then
  echo "error: ios-loopback static binary targets aarch64 Linux (detected: $ARCH)" >&2
  exit 1
fi

download_file() {
  _url="$1"
  _out="$2"
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL "$_url" -o "$_out"
  elif command -v wget >/dev/null 2>&1; then
    wget -qO "$_out" "$_url"
  else
    echo "error: curl or wget is required to download ios-loopback" >&2
    exit 1
  fi
}

mkdir -p /usr/local/bin "$CONF_DIR"
chmod 700 "$CONF_DIR"

TMP_BIN="$(mktemp /tmp/ios-loopback-install.XXXXXX)"
TMP_SUMS="$(mktemp /tmp/ios-loopback-sums.XXXXXX)"
trap 'rm -f "$TMP_BIN" "$TMP_SUMS"' EXIT

if [ -n "$LOCAL_BIN" ]; then
  [ -f "$LOCAL_BIN" ] || { echo "error: local binary not found: $LOCAL_BIN" >&2; exit 1; }
  cp "$LOCAL_BIN" "$TMP_BIN"
  echo "[ios-loopback] Installing from local binary: $LOCAL_BIN"
else
  if [ "$IOS_LOOPBACK_VERSION" = "latest" ]; then
    BASE_URL="https://github.com/${IOS_LOOPBACK_REPO}/releases/latest/download"
  else
    BASE_URL="https://github.com/${IOS_LOOPBACK_REPO}/releases/download/${IOS_LOOPBACK_VERSION}"
  fi
  [ -n "$IOS_LOOPBACK_URL" ] || IOS_LOOPBACK_URL="${BASE_URL}/${IOS_LOOPBACK_ASSET}"
  [ -n "$IOS_LOOPBACK_SHA256_URL" ] || IOS_LOOPBACK_SHA256_URL="${BASE_URL}/SHA256SUMS.txt"

  echo "[ios-loopback] Downloading (${IOS_LOOPBACK_VERSION}) from ${IOS_LOOPBACK_URL}..."
  download_file "$IOS_LOOPBACK_URL" "$TMP_BIN"

  if [ -n "$IOS_LOOPBACK_SHA256" ]; then
    EXPECTED_SHA="$IOS_LOOPBACK_SHA256"
  else
    echo "[ios-loopback] Fetching checksum from ${IOS_LOOPBACK_SHA256_URL}..."
    download_file "$IOS_LOOPBACK_SHA256_URL" "$TMP_SUMS"
    EXPECTED_SHA="$(awk -v f="$IOS_LOOPBACK_ASSET" '$2 == f || $2 == "*" f { print $1; exit }' "$TMP_SUMS")"
  fi

  if ! printf '%s\n' "$EXPECTED_SHA" | grep -Eq '^[0-9a-fA-F]{64}$'; then
    echo "error: failed to obtain a valid SHA-256 checksum for ${IOS_LOOPBACK_ASSET}" >&2
    exit 1
  fi

  if command -v sha256sum >/dev/null 2>&1; then
    ACTUAL_SHA="$(sha256sum "$TMP_BIN" | awk '{print $1}')"
  else
    ACTUAL_SHA="$(shasum -a 256 "$TMP_BIN" | awk '{print $1}')"
  fi

  if [ "$(printf '%s' "$ACTUAL_SHA" | tr 'A-F' 'a-f')" != "$(printf '%s' "$EXPECTED_SHA" | tr 'A-F' 'a-f')" ]; then
    echo "error: SHA-256 mismatch!" >&2
    echo "  expected: $EXPECTED_SHA" >&2
    echo "  actual:   $ACTUAL_SHA" >&2
    exit 1
  fi
  echo "[ios-loopback] SHA-256 verified: $ACTUAL_SHA"
fi

chmod 755 "$TMP_BIN" "$SCRIPT_DIR/reconnect.sh"
mv "$TMP_BIN" "$TARGET_BIN"
ln -sf "$SCRIPT_DIR/reconnect.sh" "$TARGET_RECONNECT"

echo "Installed: $TARGET_BIN"
echo "Installed: $TARGET_RECONNECT -> $SCRIPT_DIR/reconnect.sh"
echo "Config dir: $CONF_DIR (mode 0700)"

SHORTCUT_SRC="$SCRIPT_DIR/../assets/Loopback Reconnect.shortcut"
if [ -f "$SHORTCUT_SRC" ] && [ -d /var/minis/attachments ]; then
  cp "$SHORTCUT_SRC" "/var/minis/attachments/Loopback Reconnect.shortcut"
  echo "Shortcut staged: /var/minis/attachments/Loopback Reconnect.shortcut (tap in Minis to install 'Loopback Reconnect' for 5G reconnect)"
fi

echo "Place your Remote Pairing file at: $CONF_DIR/pairing.plist (chmod 600)"
"$TARGET_BIN" doctor || true
