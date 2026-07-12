#!/usr/bin/env bash
# Local sanity checks for the dual-publish release pipeline.
# Does NOT push to Docker Hub, Gitea, or GitHub (no secrets required).
#
# Usage: scripts/verify-release-pipeline.sh

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

log() { echo "==> $*" >&2; }
die() { echo "error: $*" >&2; exit 1; }
ok() { echo "OK  $*" >&2; }

log "syntax-check publish scripts"
bash -n scripts/publish-docker.sh
bash -n scripts/publish-github-release.sh
bash -n scripts/publish-release.sh
bash -n scripts/build-sidecar.sh
bash -n scripts/build-watchdog.sh
ok "bash -n"

log "workflow files present + YAML-parseable"
[[ -f .gitea/workflows/ci.yml ]] || die "missing .gitea/workflows/ci.yml"
[[ -f .gitea/workflows/release.yml ]] || die "missing .gitea/workflows/release.yml"
python3 -c '
import yaml
yaml.safe_load(open(".gitea/workflows/ci.yml"))
yaml.safe_load(open(".gitea/workflows/release.yml"))
'
ok "workflows"

log "version consistency package.json ↔ tauri.conf.json"
PKG="$(jq -r .version package.json)"
CONF="$(jq -r .version src-tauri/tauri.conf.json)"
[[ "$PKG" == "$CONF" ]] || die "version mismatch package.json=$PKG tauri.conf.json=$CONF"
ok "version $PKG"

log "reject bad version / mismatch paths"
PUSH=0 bash scripts/publish-docker.sh 'not-a-version' >/dev/null 2>&1 && die "expected semver reject" || true
PUSH=0 bash scripts/publish-docker.sh '9.9.9' >/dev/null 2>&1 && die "expected mismatch reject" || true
ok "guard rails"

log "tooling presence (informational)"
command -v docker >/dev/null && ok "docker CLI" \
  || echo "WARN docker CLI missing (needed for Hub publish)" >&2
command -v gh >/dev/null && ok "gh CLI" \
  || echo "WARN gh CLI missing (needed for GitHub publish)" >&2
command -v rustc >/dev/null && ok "rustc $(rustc --print host-tuple)" \
  || echo "WARN rustc missing (needed for desktop publish)" >&2
command -v bun >/dev/null && ok "bun" || echo "WARN bun missing" >&2
command -v jq >/dev/null && ok "jq" || die "jq required"

log "Gitea host probe (informational)"
GITEA_HOST="${GITEA_HOST:-http://192.168.30.50:3032}"
if curl -sS -o /dev/null -w '' --connect-timeout 3 "$GITEA_HOST/" 2>/dev/null; then
  ok "reachable $GITEA_HOST"
else
  echo "WARN cannot reach $GITEA_HOST (Actions / updater publish need LAN access)" >&2
fi

log "docs reference present"
[[ -f docs/reference/release-pipeline.md ]] || die "missing docs/reference/release-pipeline.md"
ok "docs/reference/release-pipeline.md"

echo
echo "Local verify passed. Next (operator): enable Actions + secrets on Gitea,"
echo "push workflows, then dry-run tag vX.Y.Z-rc.N — see docs/reference/release-pipeline.md"
