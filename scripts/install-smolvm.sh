#!/usr/bin/env bash
#
# install-smolvm.sh — install a pinned SmolVM release.
#
# SmolVM ships as a bundle (wrapper script + smolvm-bin + libkrun + pre-built
# ext4 templates + agent-rootfs). On Linux the bundle must live at
# ~/.local/share/smolvm/ for the agent-rootfs lookup to succeed; the 'smolvm'
# wrapper is symlinked onto PATH via ~/.local/bin/smolvm (the wrapper resolves
# symlinks back to its real directory).
#
# Idempotent: re-runs are a no-op when the pinned version is already installed
# with a matching archive checksum.
#
# Version + checksum lifted from GitHub releases. Update both SMOLVM_VERSION
# and SMOLVM_SHA256_LINUX_X86_64 together; the script fails loudly on mismatch.

set -euo pipefail

SMOLVM_VERSION="0.5.20"
SMOLVM_SHA256_LINUX_X86_64="68431f36711c27dbb989e9ca55f42188a5788faab95a965a3f126481248efc1a"

BUNDLE_DIR="${SMOLVM_BUNDLE_DIR:-$HOME/.local/share/smolvm}"
BIN_LINK_DIR="${SMOLVM_BIN_LINK_DIR:-$HOME/.local/bin}"
VERSION_STAMP="$BUNDLE_DIR/.installed-version"
ARCHIVE_URL="https://github.com/smol-machines/smolvm/releases/download/v${SMOLVM_VERSION}/smolvm-${SMOLVM_VERSION}-linux-x86_64.tar.gz"

log() { printf '[install-smolvm] %s\n' "$*" >&2; }
die() { log "ERROR: $*"; exit 1; }

# --- Platform guard ---------------------------------------------------------
UNAME_S="$(uname -s)"
UNAME_M="$(uname -m)"
if [ "$UNAME_S" != "Linux" ] || [ "$UNAME_M" != "x86_64" ]; then
  die "unsupported platform: $UNAME_S/$UNAME_M (this installer only handles Linux x86_64; macOS support parked)"
fi

# --- KVM prereq check (non-fatal) -------------------------------------------
if [ ! -e /dev/kvm ]; then
  log "WARNING: /dev/kvm does not exist — SmolVM will fail to boot VMs without it"
elif [ ! -r /dev/kvm ] || [ ! -w /dev/kvm ]; then
  log "WARNING: /dev/kvm is not r/w for current user — add user to 'kvm' group or verify ACL"
fi

# --- Short-circuit when pinned version already installed --------------------
if [ -f "$VERSION_STAMP" ] && [ "$(cat "$VERSION_STAMP")" = "$SMOLVM_VERSION" ] && [ -x "$BUNDLE_DIR/smolvm" ]; then
  log "smolvm v$SMOLVM_VERSION already installed at $BUNDLE_DIR — nothing to do"
  # Ensure the PATH symlink still points to the right place
  if [ ! -L "$BIN_LINK_DIR/smolvm" ] || [ "$(readlink "$BIN_LINK_DIR/smolvm")" != "$BUNDLE_DIR/smolvm" ]; then
    log "repairing PATH symlink at $BIN_LINK_DIR/smolvm"
    mkdir -p "$BIN_LINK_DIR"
    ln -sfn "$BUNDLE_DIR/smolvm" "$BIN_LINK_DIR/smolvm"
  fi
  exit 0
fi

# --- Prereqs ---------------------------------------------------------------
for bin in curl tar sha256sum; do
  command -v "$bin" >/dev/null 2>&1 || die "required tool not found: $bin"
done

TMPDIR_WORK="$(mktemp -d)"
trap 'rm -rf "$TMPDIR_WORK"' EXIT

ARCHIVE_PATH="$TMPDIR_WORK/smolvm.tar.gz"

# --- Download ---------------------------------------------------------------
log "downloading $ARCHIVE_URL"
curl -fL --proto '=https' --tlsv1.2 -o "$ARCHIVE_PATH" "$ARCHIVE_URL"

# --- Verify ----------------------------------------------------------------
ACTUAL_SHA="$(sha256sum "$ARCHIVE_PATH" | awk '{print $1}')"
if [ "$ACTUAL_SHA" != "$SMOLVM_SHA256_LINUX_X86_64" ]; then
  die "checksum mismatch! expected $SMOLVM_SHA256_LINUX_X86_64 got $ACTUAL_SHA — refusing to install"
fi
log "checksum verified ($ACTUAL_SHA)"

# --- Extract ---------------------------------------------------------------
EXTRACT_DIR="$TMPDIR_WORK/extract"
mkdir -p "$EXTRACT_DIR"
tar -xzf "$ARCHIVE_PATH" -C "$EXTRACT_DIR"

# The archive unpacks to a single top-level dir like smolvm-0.5.20-linux-x86_64/
TOPDIR="$(find "$EXTRACT_DIR" -maxdepth 1 -mindepth 1 -type d | head -1)"
if [ -z "$TOPDIR" ] || [ ! -x "$TOPDIR/smolvm" ] || [ ! -x "$TOPDIR/smolvm-bin" ] || [ ! -d "$TOPDIR/lib" ] || [ ! -d "$TOPDIR/agent-rootfs" ]; then
  die "extracted archive missing expected layout (smolvm, smolvm-bin, lib/, agent-rootfs/)"
fi

# --- Install ---------------------------------------------------------------
# Wipe any prior install cleanly (prev version).
if [ -d "$BUNDLE_DIR" ]; then
  log "removing prior install at $BUNDLE_DIR"
  rm -rf "$BUNDLE_DIR"
fi

mkdir -p "$(dirname "$BUNDLE_DIR")"
mv "$TOPDIR" "$BUNDLE_DIR"
printf '%s\n' "$SMOLVM_VERSION" > "$VERSION_STAMP"

# --- PATH symlink ----------------------------------------------------------
mkdir -p "$BIN_LINK_DIR"
ln -sfn "$BUNDLE_DIR/smolvm" "$BIN_LINK_DIR/smolvm"

# --- Smoke check -----------------------------------------------------------
if ! "$BUNDLE_DIR/smolvm" --help >/dev/null 2>&1; then
  die "installation placed at $BUNDLE_DIR but '$BUNDLE_DIR/smolvm --help' failed — bundle may be broken"
fi

log "installed smolvm v$SMOLVM_VERSION"
log "  bundle:  $BUNDLE_DIR"
log "  binary:  $BUNDLE_DIR/smolvm-bin"
log "  wrapper: $BUNDLE_DIR/smolvm"
log "  symlink: $BIN_LINK_DIR/smolvm -> $BUNDLE_DIR/smolvm"

case ":$PATH:" in
  *":$BIN_LINK_DIR:"*) ;;
  *) log "NOTE: $BIN_LINK_DIR is not on your PATH — add it to ~/.bashrc or equivalent"; ;;
esac
