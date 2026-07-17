#!/usr/bin/env bash
# Compiles the Phase 4 desktop watchdog CLI (server/scripts/bonobo-desktop-watchdog.ts)
# into a standalone binary and names it with the same target-triple-suffixed
# convention as scripts/build-sidecar.sh's bonobo-server, so it can be shipped
# via `bundle.resources` in src-tauri/tauri.conf.json. Unlike bonobo-server,
# this binary is NOT an externalBin sidecar — it is never spawned by the app;
# it is a standalone CLI an operator runs manually after install (Phase 6
# Task 7, Option A: documented manual install step, matching Phase 4's own
# four-phase precedent of never auto-enabling the watchdog service). See
# docs/roadmaps/desktop-app-tauri-v2.md Phase 6.
#
# `bun build --compile` bundles the script's full relative-import graph (it
# reaches into ../src/services/llama/process/{ownerMarker,desktopWatchdog}.ts
# and ./lib/procCollect.ts), so the compiled binary needs no `bun` runtime or
# server source tree present on the end-user machine — same as the sidecar.
#
# Unlike `externalBin` (which Tauri triple-substitutes automatically at
# bundle time), `bundle.resources` entries in tauri.conf.json are copied
# verbatim with no triple substitution — this watchdog binary is shipped via
# `bundle.resources`, not `externalBin` (it's a standalone CLI, never spawned
# by the app; see the comment above). A hardcoded triple-suffixed filename in
# that config therefore only ever works on the exact host triple it was
# built for. So this script also drops a stable, triple-less copy
# (`bonobo-desktop-watchdog`, no suffix) alongside the triple-suffixed one,
# and `tauri.conf.json`'s `bundle.resources` entry references that stable
# name instead.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TRIPLE="$(rustc --print host-tuple)"
OUTFILE="$REPO_ROOT/src-tauri/binaries/bonobo-desktop-watchdog-$TRIPLE"
STABLE_OUTFILE="$REPO_ROOT/src-tauri/binaries/bonobo-desktop-watchdog"

mkdir -p "$REPO_ROOT/src-tauri/binaries"
cd "$REPO_ROOT/server"
bun build ./scripts/bonobo-desktop-watchdog.ts --compile --outfile "$OUTFILE"

# Prefer a hardlink (same inode, no extra disk usage); fall back to a plain
# copy if hardlinking isn't possible (e.g. binaries/ on a different
# filesystem than expected).
rm -f "$STABLE_OUTFILE"
ln "$OUTFILE" "$STABLE_OUTFILE" 2>/dev/null || cp "$OUTFILE" "$STABLE_OUTFILE"

echo "built watchdog CLI: $OUTFILE"
echo "stable-name copy for bundle.resources: $STABLE_OUTFILE"
