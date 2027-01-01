#!/bin/sh
# Install prebuilt `haro` CLI and `haro-mcp` binaries from HaroMemory GitHub Releases.
#
#   sh scripts/install.sh [version]
#
# Defaults to v0.3.1. Detects architecture and libc (uses static musl builds on Alpine
# / Minis iSH-ARM64 / PRoot Linux sandboxes so zero glibc dependencies are required),
# verifies the SHA-256 checksum, installs into /usr/local/bin (or ~/.local/bin), and
# inside Minis prepares persistent cross-session storage at /var/minis/shared/haro-memory/.
set -eu

VERSION="${1:-v0.3.1}"
REPO="harlliu/HaroMemory"
OS="$(uname -s)"
ARCH="$(uname -m)"

case "$OS" in
    Linux)
        case "$ARCH" in
            aarch64|arm64) TARGET="aarch64-unknown-linux-musl" ;;
            x86_64|amd64)  TARGET="x86_64-unknown-linux-musl" ;;
            *)
                echo "Unsupported Linux architecture: $ARCH" >&2
                exit 1
                ;;
        esac
        ;;
    Darwin)
        case "$ARCH" in
            arm64|aarch64) TARGET="aarch64-apple-darwin" ;;
            x86_64)        TARGET="x86_64-apple-darwin" ;;
            *)
                echo "Unsupported macOS architecture: $ARCH" >&2
                exit 1
                ;;
        esac
        ;;
    *)
        echo "Unsupported OS: $OS (download Windows .zip from https://github.com/$REPO/releases)" >&2
        exit 1
        ;;
esac

ARCHIVE="haro-mcp-${VERSION}-${TARGET}.tar.gz"
BASE_URL="https://github.com/${REPO}/releases/download/${VERSION}"
TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

echo ">> Downloading ${ARCHIVE} (${VERSION})..."
curl -fsSL "${BASE_URL}/${ARCHIVE}" -o "${TMP_DIR}/${ARCHIVE}"
curl -fsSL "${BASE_URL}/${ARCHIVE}.sha256" -o "${TMP_DIR}/${ARCHIVE}.sha256"

echo ">> Verifying SHA-256 checksum..."
(
    cd "$TMP_DIR"
    if command -v sha256sum >/dev/null 2>&1; then
        sha256sum -c "${ARCHIVE}.sha256"
    elif command -v shasum >/dev/null 2>&1; then
        shasum -a 256 -c "${ARCHIVE}.sha256"
    else
        echo "Warning: neither sha256sum nor shasum found; skipping checksum check" >&2
    fi
)

tar -xzf "${TMP_DIR}/${ARCHIVE}" -C "$TMP_DIR"
EXTRACTED="${TMP_DIR}/haro-mcp-${VERSION}-${TARGET}"

BIN_DIR="${BIN_DIR:-/usr/local/bin}"
if ! [ -w "$BIN_DIR" ] 2>/dev/null; then
    BIN_DIR="${HOME}/.local/bin"
    mkdir -p "$BIN_DIR"
fi

# Remove existing binaries first to avoid macOS Apple Silicon AMFI SIGKILL on in-place overwrite
rm -f "${BIN_DIR}/haro" "${BIN_DIR}/haro-mcp"
install -m 755 "${EXTRACTED}/haro" "${BIN_DIR}/haro"
install -m 755 "${EXTRACTED}/haro-mcp" "${BIN_DIR}/haro-mcp"

# Inside Minis, keep persistent cross-session DB & non-secret config in /var/minis/shared/haro-memory/
# so data survives Reset Rootfs and is included in Shared Files backups.
if [ -d "/var/minis/shared" ]; then
    SHARED_DIR="/var/minis/shared/haro-memory"
    mkdir -p "$SHARED_DIR" "${HOME}/.haro"
    if [ ! -e "${HOME}/.haro/config.json" ] && [ ! -L "${HOME}/.haro/config.json" ]; then
        ln -s "${SHARED_DIR}/config.json" "${HOME}/.haro/config.json"
        echo ">> Linked ${HOME}/.haro/config.json -> ${SHARED_DIR}/config.json"
    fi
fi

echo ">> Installed to ${BIN_DIR}:"
"${BIN_DIR}/haro" --version
"${BIN_DIR}/haro-mcp" --version
echo ""
if [ -d "/var/minis/shared" ]; then
    echo "Next: set HARO_API_KEY in Minis Settings -> Environment Variables, and create /var/minis/shared/haro-memory/config.json (without plaintext api_key)."
else
    echo "Next: create ~/.haro/config.json (chmod 600) or export HARO_BASE_URL / HARO_API_KEY / HARO_WRITER_MODEL / HARO_COMPARE_MODEL."
fi
