#!/usr/bin/env bash
# Ensure Bun is on PATH for Gitea Actions (and local CI smoke).
#
# The apehost act-runner uses a NixOS *host* executor with a minimal PATH
# (often no unzip/python3) and a per-job temporary HOME. Strategy:
#   1. reuse `bun` already on PATH
#   2. reuse a known runner install at
#      /var/lib/gitea-act-runner-apehost/.bun/bin/bun
#   3. materialize via `nix-shell -p bun` into $HOME/.bun/bin
#   4. last resort: download the official zip (unzip or python3 zipfile)
#
# Usage: bash scripts/ci-ensure-bun.sh

set -euo pipefail

# shellcheck source=ci-apehost-path.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/ci-apehost-path.sh"

BUN_VERSION="${BONOBO_CI_BUN_VERSION:-1.3.10}"
BUN_INSTALL="${BUN_INSTALL:-$HOME/.bun}"
BIN_DIR="$BUN_INSTALL/bin"
APEHOST_BUN="/var/lib/gitea-act-runner-apehost/.bun/bin"

log() { echo "==> $*" >&2; }
die() { echo "error: $*" >&2; exit 1; }

add_path() {
  local dir="$1"
  export PATH="$dir:$PATH"
  if [[ -n "${GITHUB_PATH:-}" ]]; then
    echo "$dir" >> "$GITHUB_PATH"
  fi
}

if command -v bun >/dev/null 2>&1; then
  log "bun already on PATH: $(command -v bun) ($(bun --version))"
  add_path "$(dirname "$(command -v bun)")"
  bun --version
  exit 0
fi

if [[ -x "$APEHOST_BUN/bun" ]]; then
  log "using apehost runner bun at $APEHOST_BUN/bun"
  add_path "$APEHOST_BUN"
  bun --version
  exit 0
fi

if command -v nix-shell >/dev/null 2>&1; then
  log "materializing bun via nix-shell -p bun"
  mkdir -p "$BIN_DIR"
  # shellcheck disable=SC2016
  nix-shell -p bun --run "install -m 755 \"\$(command -v bun)\" \"$BIN_DIR/bun\""
  add_path "$BIN_DIR"
  bun --version
  exit 0
fi

# --- zip download fallback (needs unzip or python3) --------------------------
arch="$(uname -m)"
case "$arch" in
  x86_64|amd64) BUN_ARCH="x64" ;;
  aarch64|arm64) BUN_ARCH="aarch64" ;;
  *) die "unsupported arch '$arch' for Bun bootstrap" ;;
esac

command -v curl >/dev/null || die "curl is required"
zip_name="bun-linux-${BUN_ARCH}"
url="https://github.com/oven-sh/bun/releases/download/bun-v${BUN_VERSION}/${zip_name}.zip"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

log "downloading Bun v${BUN_VERSION} (${zip_name})"
curl -fsSL "$url" -o "$tmp/bun.zip"

if command -v unzip >/dev/null 2>&1; then
  unzip -q "$tmp/bun.zip" -d "$tmp"
elif command -v python3 >/dev/null 2>&1; then
  log "unzip missing - extracting with python3 zipfile"
  python3 - "$tmp/bun.zip" "$tmp" <<'PY'
import sys, zipfile
zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])
PY
else
  die "need unzip, python3, or nix-shell to bootstrap bun"
fi

mkdir -p "$BIN_DIR"
if [[ -f "$tmp/${zip_name}/bun" ]]; then
  install -m 755 "$tmp/${zip_name}/bun" "$BIN_DIR/bun"
else
  found="$(find "$tmp" -type f -name bun | head -1)"
  [[ -n "$found" ]] || die "bun binary not found after extract"
  install -m 755 "$found" "$BIN_DIR/bun"
fi

add_path "$BIN_DIR"
command -v bun >/dev/null || die "bun still not on PATH after bootstrap"
log "installed bun $(bun --version) -> $BIN_DIR/bun"
bun --version
