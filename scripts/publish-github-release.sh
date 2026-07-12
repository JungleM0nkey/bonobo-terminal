#!/usr/bin/env bash
# Mirror a version tag to GitHub and attach desktop package assets.
#
# Intended to run after a local or CI `cargo tauri build` (and after or
# alongside scripts/publish-release.sh for the Gitea updater feed).
#
# Usage:
#   GH_TOKEN=<token> scripts/publish-github-release.sh <version> ["release notes"]
#
# Discovers .deb / .rpm / AppImage (+ matching .sig if present) under
# ARTIFACT_DIR (default: src-tauri/target/release/bundle).
#
# Env:
#   GH_TOKEN          required — classic PAT or fine-grained token with
#                     contents:write + releases on legitm0nkey/bonobo-terminal
#   GH_OWNER          default: legitm0nkey
#   GH_REPO           default: bonobo-terminal
#   ARTIFACT_DIR      default: <repo>/src-tauri/target/release/bundle
#   PUSH_TAG          default: 1 — git push refs/tags/v$VERSION to GitHub
#   GITHUB_REMOTE_URL default: https://github.com/$GH_OWNER/$GH_REPO.git

set -euo pipefail

VERSION="${1:?usage: $0 <version> [release notes]}"
NOTES="${2:-Release v$VERSION}"

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
GH_OWNER="${GH_OWNER:-legitm0nkey}"
GH_REPO="${GH_REPO:-bonobo-terminal}"
GH_TOKEN="${GH_TOKEN:?GH_TOKEN env var is required}"
ARTIFACT_DIR="${ARTIFACT_DIR:-$REPO_ROOT/src-tauri/target/release/bundle}"
PUSH_TAG="${PUSH_TAG:-1}"
TAG="v$VERSION"
GITHUB_REMOTE_URL="${GITHUB_REMOTE_URL:-https://github.com/$GH_OWNER/$GH_REPO.git}"

log() { echo "==> $*" >&2; }
die() { echo "error: $*" >&2; exit 1; }

SEMVER_RE='^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$'
[[ "$VERSION" =~ $SEMVER_RE ]] || \
  die "VERSION '$VERSION' is not valid semver"

command -v jq >/dev/null || die "jq is required"
command -v gh >/dev/null || die "gh (GitHub CLI) is required"
command -v git >/dev/null || die "git is required"

PKG_VERSION="$(jq -r .version "$REPO_ROOT/package.json")"
CONF_VERSION="$(jq -r .version "$REPO_ROOT/src-tauri/tauri.conf.json")"
[[ "$PKG_VERSION" == "$VERSION" && "$CONF_VERSION" == "$VERSION" ]] || \
  die "version mismatch - package.json=$PKG_VERSION tauri.conf.json=$CONF_VERSION requested=$VERSION"

[[ -d "$ARTIFACT_DIR" ]] || die "ARTIFACT_DIR does not exist: $ARTIFACT_DIR"

ASSETS=()
while IFS= read -r -d '' f; do
  ASSETS+=("$f")
  [[ -f "$f.sig" ]] && ASSETS+=("$f.sig")
done < <(find "$ARTIFACT_DIR" \( -name '*.deb' -o -name '*.rpm' -o -name '*.AppImage' \) -type f -print0 2>/dev/null)

[[ "${#ASSETS[@]}" -gt 0 ]] || \
  die "no .deb/.rpm/AppImage found under $ARTIFACT_DIR - build the desktop app first"

# Deduplicate while preserving order
DEDUPED=()
seen=""
for a in "${ASSETS[@]}"; do
  case " $seen " in
    *" $a "*) ;;
    *) DEDUPED+=("$a"); seen+=" $a" ;;
  esac
done
ASSETS=("${DEDUPED[@]}")

export GH_TOKEN
export GH_HOST=github.com

if [[ "$PUSH_TAG" == "1" ]]; then
  # Ensure the annotated/lightweight tag exists locally pointing at HEAD.
  if ! git -C "$REPO_ROOT" rev-parse "$TAG" >/dev/null 2>&1; then
    log "creating local tag $TAG"
    git -C "$REPO_ROOT" tag "$TAG"
  fi

  AUTH_URL="https://x-access-token:${GH_TOKEN}@github.com/${GH_OWNER}/${GH_REPO}.git"
  log "pushing $TAG to github.com/${GH_OWNER}/${GH_REPO}"
  git -C "$REPO_ROOT" push "$AUTH_URL" "refs/tags/$TAG"
fi

# Prerelease when VERSION contains a hyphen (semver prerelease).
PRERELEASE_ARGS=()
if [[ "$VERSION" =~ - ]]; then
  PRERELEASE_ARGS+=(--prerelease)
fi

if gh release view "$TAG" --repo "$GH_OWNER/$GH_REPO" >/dev/null 2>&1; then
  log "GitHub release $TAG already exists - uploading/replacing assets"
  gh release upload "$TAG" "${ASSETS[@]}" --repo "$GH_OWNER/$GH_REPO" --clobber
  gh release edit "$TAG" --repo "$GH_OWNER/$GH_REPO" --notes "$NOTES" "${PRERELEASE_ARGS[@]}"
else
  log "creating GitHub release $TAG with ${#ASSETS[@]} asset(s)"
  gh release create "$TAG" "${ASSETS[@]}" \
    --repo "$GH_OWNER/$GH_REPO" \
    --title "$TAG" \
    --notes "$NOTES" \
    "${PRERELEASE_ARGS[@]}"
fi

log "published https://github.com/$GH_OWNER/$GH_REPO/releases/tag/$TAG"
log "assets: $(printf '%s ' "${ASSETS[@]##*/}")"
