#!/usr/bin/env bash
# Ensure Bun is on PATH for Gitea Actions (and local CI smoke).
#
# The apehost act-runner uses a NixOS host executor that often lacks the
# `unzip` binary required by https://bun.sh/install. This script:
#   1. reuses an existing `bun` if already on PATH
#   2. otherwise downloads the official linux-x64 zip and extracts it with
#      `unzip` when present, else Python's zipfile (no system unzip needed)
#
# Usage (from a workflow step):
#   bash scripts/ci-ensure-bun.sh
# Env:
#   BONOBO_CI_BUN_VERSION  default 1.3.10 (match recent Dockerfile 1.3.x)

set -euo pipefail

BUN_VERSION="${BONOBO_CI_BUN_VERSION:-1.3.10}"
BUN_INSTALL="${BUN_INSTALL:-$HOME/.bun}"
BIN_DIR="$BUN_INSTALL/bin"

log() { echo "==> $*" >&2; }
die() { echo "error: $*" >&2; exit 1; }

arch="$(uname -m)"
case "$arch" in
  x86_64|amd64) BUN_ARCH="x64" ;;
  aarch64|arm64) BUN_ARCH="aarch64" ;;
  *) die "unsupported arch '$arch' for Bun bootstrap" ;;
esac

if command -v bun >/dev/null 2>&1; then
  log "bun already on PATH: $(command -v bun) ($(bun --version))"
else
  command -v curl >/dev/null || die "curl is required"
  command -v python3 >/dev/null || die "python3 is required to extract Bun without unzip"

  zip_name="bun-linux-${BUN_ARCH}"
  url="https://github.com/oven-sh/bun/releases/download/bun-v${BUN_VERSION}/${zip_name}.zip"
  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' EXIT

  log "downloading Bun v${BUN_VERSION} (${zip_name})"
  curl -fsSL "$url" -o "$tmp/bun.zip"

  if command -v unzip >/dev/null 2>&1; then
    unzip -q "$tmp/bun.zip" -d "$tmp"
  else
    log "unzip missing - extracting with python3 zipfile"
    python3 - "$tmp/bun.zip" "$tmp" <<'PY'
import sys, zipfile
zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])
PY
  fi

  mkdir -p "$BIN_DIR"
  if [[ -f "$tmp/${zip_name}/bun" ]]; then
    install -m 755 "$tmp/${zip_name}/bun" "$BIN_DIR/bun"
  else
    # Fallback: first executable named bun under tmp
    found="$(find "$tmp" -type f -name bun | head -1)"
    [[ -n "$found" ]] || die "bun binary not found after extract"
    install -m 755 "$found" "$BIN_DIR/bun"
  fi
  export PATH="$BIN_DIR:$PATH"
  log "installed bun $(bun --version) -> $BIN_DIR/bun"
fi

# Persist for subsequent Gitea Actions / GitHub Actions steps.
if [[ -n "${GITHUB_PATH:-}" ]]; then
  echo "$BIN_DIR" >> "$GITHUB_PATH"
fi
export PATH="$BIN_DIR:$PATH"
command -v bun >/dev/null || die "bun still not on PATH after bootstrap"
bun --version
