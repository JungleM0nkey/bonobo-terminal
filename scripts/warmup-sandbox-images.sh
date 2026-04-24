#!/usr/bin/env bash
#
# warmup-sandbox-images.sh — pre-pull every OCI image used by the SmolVM-backed
# run_code tool.
#
# After this runs once, all subsequent `run_code` invocations hit warm cache and
# don't need network access (smolvm runs without --net by default).
#
# Idempotent. Image refs must stay in sync with
# server/src/services/sandbox/sandboxImages.ts — no automated check yet.
# When you bump a tag there, bump it here too.

set -euo pipefail

IMAGES=(
  "python:3.12-alpine"
  "bash:latest"
  "oven/bun:alpine"
)

log() { printf '[warmup-sandbox] %s\n' "$*" >&2; }
die() { log "ERROR: $*"; exit 1; }

command -v smolvm >/dev/null 2>&1 || die "smolvm not found on PATH — run scripts/install-smolvm.sh first"

for img in "${IMAGES[@]}"; do
  log "warming $img ..."
  if ! smolvm machine run --net --image "$img" --mem 64 --timeout 60s -- /bin/true >/dev/null 2>&1; then
    die "failed to warm image $img — check network and registry access"
  fi
done

log "all ${#IMAGES[@]} images cached. run_code can now run with no network."
