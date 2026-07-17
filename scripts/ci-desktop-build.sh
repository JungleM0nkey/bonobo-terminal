#!/usr/bin/env bash
# Build signed Tauri desktop bundles for CI.
#
# On Debian/Ubuntu hosts: install apt deps and build natively.
# On NixOS (apehost act-runner on melmbox): build inside a Debian
# rust:bookworm container with a bind-mounted workspace so .deb/.rpm land
# under src-tauri/target/release/bundle on the host.
#
# Env:
#   TAURI_SIGNING_PRIVATE_KEY (+ optional PASSWORD) — required for signed builds
#   CI_DESKTOP_IMAGE — override container image (default: rust:1-bookworm)
#   SKIP_FRONTEND_BUILD=1 — skip `cd src && bun run build` (already built)
#   Builds --bundles deb,rpm only (AppImage/linuxdeploy is flaky in CI)
#
# Usage: bash scripts/ci-desktop-build.sh

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

log() { echo "==> $*" >&2; }
die() { echo "error: $*" >&2; exit 1; }

[[ -n "${TAURI_SIGNING_PRIVATE_KEY:-}" ]] || \
  die "TAURI_SIGNING_PRIVATE_KEY is required"

ensure_bun() {
  if command -v bun >/dev/null 2>&1; then
    return 0
  fi
  bash "$REPO_ROOT/scripts/ci-ensure-bun.sh"
}

# Prefer packages even when updater signing fails (wrong password / no tty).
tauri_build_deb_rpm() {
  if ( cd src-tauri && cargo tauri build --bundles deb,rpm ); then
    return 0
  fi
  if find src-tauri/target/release/bundle -type f \
      \( -name '*.deb' -o -name '*.rpm' \) 2>/dev/null | grep -q .; then
    log "cargo tauri build failed, but .deb/.rpm present — continuing"
    return 0
  fi
  return 1
}

native_build() {
  log "native Linux build (apt/dpkg available)"
  bash "$REPO_ROOT/scripts/install-tauri-deps.sh"
  ensure_bun
  # shellcheck disable=SC1091
  source "${HOME}/.cargo/env" 2>/dev/null || true
  export PATH="${HOME}/.bun/bin:${HOME}/.cargo/bin:${PATH}"

  if [[ "${SKIP_FRONTEND_BUILD:-0}" != "1" ]]; then
    bun install --frozen-lockfile
    ( cd src && bun run build )
  fi

  bash "$REPO_ROOT/scripts/build-sidecar.sh"
  bash "$REPO_ROOT/scripts/build-watchdog.sh"
  # Empty password must be exported so tauri never prompts on /dev/tty.
  export TAURI_SIGNING_PRIVATE_KEY_PASSWORD="${TAURI_SIGNING_PRIVATE_KEY_PASSWORD-}"
  tauri_build_deb_rpm
}

container_build() {
  local image="${CI_DESKTOP_IMAGE:-rust:1-bookworm}"
  command -v docker >/dev/null || die "docker is required for NixOS desktop builds"
  log "NixOS host — building desktop inside $image"

  # Multiline minisign keys break Docker --env-file. Mount the key as a file
  # and point TAURI_SIGNING_PRIVATE_KEY at that path (supported by tauri-cli).
  local keyfile
  keyfile="$(mktemp)"
  # shellcheck disable=SC2064
  trap "rm -f '$keyfile'" EXIT
  printf '%s' "$TAURI_SIGNING_PRIVATE_KEY" > "$keyfile"
  # Ensure trailing newline for PEM-ish keys that expect one.
  [[ -s "$keyfile" ]] || die "TAURI_SIGNING_PRIVATE_KEY is empty after write"
  if [[ "$(tail -c1 "$keyfile" | wc -l)" -eq 0 ]]; then
    printf '\n' >> "$keyfile"
  fi

  docker run --rm \
    -e DEBIAN_FRONTEND=noninteractive \
    -e CARGO_HOME=/usr/local/cargo \
    -e RUSTUP_HOME=/usr/local/rustup \
    -e PATH=/usr/local/cargo/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
    -e TAURI_SIGNING_PRIVATE_KEY=/run/secrets/tauri.key \
    -e TAURI_SIGNING_PRIVATE_KEY_PASSWORD="${TAURI_SIGNING_PRIVATE_KEY_PASSWORD-}" \
    -v "$REPO_ROOT:/work" \
    -v "$keyfile:/run/secrets/tauri.key:ro" \
    -w /work \
    "$image" \
    bash -lc '
      set -euo pipefail
      export PATH="/usr/local/cargo/bin:$HOME/.bun/bin:$PATH"
      command -v cargo >/dev/null || { echo "cargo missing in image PATH=$PATH"; exit 1; }
      apt-get update -qq
      apt-get install -y --no-install-recommends \
        build-essential pkg-config curl ca-certificates \
        libwebkit2gtk-4.1-dev libssl-dev \
        libayatana-appindicator3-dev librsvg2-dev \
        patchelf file xdg-utils
      if ! command -v bun >/dev/null 2>&1; then
        curl -fsSL https://bun.sh/install | bash
      fi
      export PATH="/usr/local/cargo/bin:$HOME/.bun/bin:$PATH"
      if ! cargo tauri --version >/dev/null 2>&1; then
        cargo install tauri-cli --version "^2" --locked
      fi
      bun install --frozen-lockfile
      ( cd src && bun run build )
      bash scripts/build-sidecar.sh
      bash scripts/build-watchdog.sh
      if ( cd src-tauri && cargo tauri build --bundles deb,rpm ); then
        :
      elif find src-tauri/target/release/bundle -type f \
          \( -name "*.deb" -o -name "*.rpm" \) 2>/dev/null | grep -q .; then
        echo "==> cargo tauri build failed, but .deb/.rpm present — continuing" >&2
      else
        exit 1
      fi
    '
}

if [[ -f /etc/NIXOS ]] || ! command -v apt-get >/dev/null 2>&1; then
  container_build
else
  native_build
fi

BUNDLE="$REPO_ROOT/src-tauri/target/release/bundle"
[[ -d "$BUNDLE" ]] || die "expected bundle dir missing: $BUNDLE"
# Soft-require at least one package artifact
find "$BUNDLE" -type f \( -name '*.deb' -o -name '*.rpm' \) | grep -q . || \
  die "no .deb/.rpm under $BUNDLE"
log "desktop build complete — artifacts under $BUNDLE"
find "$BUNDLE" -maxdepth 2 -type f \
  \( -name '*.deb' -o -name '*.rpm' -o -name '*.AppImage' -o -name '*.sig' \) \
  -print >&2 || true
