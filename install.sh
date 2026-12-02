#!/usr/bin/env bash
# Install gentle-acc for the current user (no sudo).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
install -D -m 755 "$here/bin/gentle-acc" "$HOME/.local/bin/gentle-acc"
install -D -m 644 "$here/share/rotate.ts" "${XDG_DATA_HOME:-$HOME/.local/share}/gentle-acc/rotate.ts"
echo "installed: $HOME/.local/bin/gentle-acc (make sure ~/.local/bin is on PATH)"
