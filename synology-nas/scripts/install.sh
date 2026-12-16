#!/bin/sh
# Install the `nas` CLI (synology-nas-cli) and verify it runs.
#
#   sh install.sh [target-dir]
#
# Clones the repo (default: ~/synology-nas-cli), links bin/nas onto PATH
# (default: /usr/local/bin/nas, falls back to ~/bin when that is not writable),
# then prints the version. Credentials are configured separately with
# NAS_ORIGINS / NAS_USER / NAS_PASSWORD — this script never asks for them.
set -eu

REPO="https://github.com/akari-sora/synology-nas-cli.git"
DEST="${1:-$HOME/synology-nas-cli}"
BIN_DIR="${BIN_DIR:-/usr/local/bin}"

if [ ! -x "$DEST/bin/nas" ]; then
    if [ -d "$DEST/.git" ]; then
        echo ">> updating $DEST"
        git -C "$DEST" pull --ff-only
    else
        echo ">> cloning $REPO into $DEST"
        git clone --depth 1 "$REPO" "$DEST"
    fi
fi

if [ -w "$BIN_DIR" ] || [ -d "$BIN_DIR" ]; then
    ln -sf "$DEST/bin/nas" "$BIN_DIR/nas" 2>/dev/null || BIN_DIR="$HOME/bin"
fi
if [ "$BIN_DIR" = "$HOME/bin" ]; then
    mkdir -p "$BIN_DIR"
    ln -sf "$DEST/bin/nas" "$BIN_DIR/nas"
    echo ">> linked $BIN_DIR/nas (make sure it is on PATH)"
else
    echo ">> linked $BIN_DIR/nas"
fi

"$DEST/bin/nas" --version
echo
echo "Next: set NAS_ORIGINS / NAS_USER / NAS_PASSWORD, then run  nas whoami"
