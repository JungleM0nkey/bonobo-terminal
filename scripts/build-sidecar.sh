#!/usr/bin/env bash
# Compiles the Bun backend into a standalone binary and names it per Tauri's
# externalBin convention (base name + target-triple suffix), so
# tauri-plugin-shell's sidecar("bonobo-server") resolves correctly in both
# `cargo tauri dev` and a packaged build. See docs/roadmaps/desktop-app-tauri-v2.md
# Phase 5, and Phase 2 for why the compiled binary's boot-time resource-path
# resolution is safe (server/src/config/paths.ts's BONOBO_RESOURCE_DIR scheme).
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TRIPLE="$(rustc --print host-tuple)"
OUTFILE="$REPO_ROOT/src-tauri/binaries/bonobo-server-$TRIPLE"

mkdir -p "$REPO_ROOT/src-tauri/binaries"
cd "$REPO_ROOT/server"
bun build ./src/index.ts --compile --outfile "$OUTFILE"

echo "built sidecar: $OUTFILE"
