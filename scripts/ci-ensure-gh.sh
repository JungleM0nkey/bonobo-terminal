#!/usr/bin/env bash
# Ensure `gh` (GitHub CLI) is on PATH for Gitea Actions / local CI smoke.
#
# Strategy:
#   1. reuse `gh` already on PATH
#   2. materialize via `nix-shell -p gh` into $HOME/bin
#   3. download the official linux amd64/arm64 tarball into $HOME/bin
#
# Usage: bash scripts/ci-ensure-gh.sh

set -euo pipefail

# shellcheck source=ci-apehost-path.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/ci-apehost-path.sh"

GH_VERSION="${BONOBO_CI_GH_VERSION:-2.67.0}"
BIN_DIR="${HOME:-/tmp}/bin"

log() { echo "==> $*" >&2; }
die() { echo "error: $*" >&2; exit 1; }

add_path() {
  local dir="$1"
  export PATH="$dir:$PATH"
  if [[ -n "${GITHUB_PATH:-}" ]]; then
    echo "$dir" >> "$GITHUB_PATH"
  fi
}

if command -v gh >/dev/null 2>&1; then
  log "gh already on PATH: $(command -v gh) ($(gh --version | head -1))"
  add_path "$(dirname "$(command -v gh)")"
  exit 0
fi

mkdir -p "$BIN_DIR"

if command -v nix-shell >/dev/null 2>&1; then
  log "trying nix-shell -p gh"
  # shellcheck disable=SC2016
  if nix-shell -p gh --run "install -m 755 \"\$(command -v gh)\" \"$BIN_DIR/gh\"" 2>/tmp/bonobo-nix-gh.err; then
    add_path "$BIN_DIR"
    gh --version | head -1
    exit 0
  fi
  log "nix-shell unavailable or failed (missing nixpkgs?) — falling back to download"
  if [[ -s /tmp/bonobo-nix-gh.err ]]; then
    sed -n '1,8p' /tmp/bonobo-nix-gh.err >&2 || true
  fi
fi

command -v curl >/dev/null || die "curl is required to download gh"
command -v tar >/dev/null || die "tar is required to extract gh"

arch="$(uname -m)"
case "$arch" in
  x86_64|amd64) GH_ARCH="amd64" ;;
  aarch64|arm64) GH_ARCH="arm64" ;;
  *) die "unsupported arch '$arch' for gh bootstrap" ;;
esac

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
url="https://github.com/cli/cli/releases/download/v${GH_VERSION}/gh_${GH_VERSION}_linux_${GH_ARCH}.tar.gz"
log "downloading gh v${GH_VERSION} (${GH_ARCH})"
curl -fsSL "$url" -o "$tmp/gh.tgz"
tar -xzf "$tmp/gh.tgz" -C "$tmp"
install -m 755 "$tmp/gh_${GH_VERSION}_linux_${GH_ARCH}/bin/gh" "$BIN_DIR/gh"
add_path "$BIN_DIR"
gh --version | head -1
