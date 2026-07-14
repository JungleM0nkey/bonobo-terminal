#!/usr/bin/env bash
# Idempotently ensures the Linux build dependencies for `cargo tauri dev` /
# `cargo tauri build` are installed. Ported (list + check-before-install
# pattern) from ~/apehost-connect's scripts/install.sh section 1: check each
# package with `dpkg -s` first and only invoke `apt-get` for what's actually
# missing, rather than blindly re-running `apt-get install` every time.
#
# NixOS hosts (e.g. melmbox apehost act-runner) have no apt — use
# scripts/ci-desktop-build.sh which builds inside a Debian container instead.
#
# See docs/roadmaps/desktop-app-tauri-v2.md Phase 0.
#
# Usage: scripts/install-tauri-deps.sh

set -euo pipefail

c_grn=$'\033[32m'; c_dim=$'\033[2m'; c_off=$'\033[0m'
info() { echo "${c_dim}·${c_off} $*"; }
ok()   { echo "${c_grn}✓${c_off} $*"; }
die()  { echo "error: $*" >&2; exit 1; }

if [[ -f /etc/NIXOS ]] || ! command -v apt-get >/dev/null 2>&1; then
  die "apt/dpkg not available (NixOS?). Use scripts/ci-desktop-build.sh for CI builds"
fi

# https://v2.tauri.app/start/prerequisites/#linux
APT_PKGS=(
  build-essential
  pkg-config
  libwebkit2gtk-4.1-dev
  libssl-dev
  libayatana-appindicator3-dev
  librsvg2-dev
)

missing=()
for p in "${APT_PKGS[@]}"; do
  dpkg -s "$p" >/dev/null 2>&1 || missing+=("$p")
done

if [ "${#missing[@]}" -gt 0 ]; then
  info "installing system packages: ${missing[*]} (sudo will prompt)"
  sudo apt-get update -qq
  sudo apt-get install -y "${missing[@]}"
  ok "installed: ${missing[*]}"
else
  ok "system packages present: ${APT_PKGS[*]}"
fi
