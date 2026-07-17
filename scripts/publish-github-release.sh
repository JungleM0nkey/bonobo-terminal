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
#   GH_TOKEN            required — classic PAT or fine-grained token with
#                       contents:write + releases on JungleM0nkey/bonobo-terminal
#   GH_OWNER            default: JungleM0nkey (Docker Hub stays legitm0nkey/)
#   GH_REPO             default: bonobo-terminal
#   ARTIFACT_DIR        default: <repo>/src-tauri/target/release/bundle
#   PUSH_TAG            default: 1 — git push refs/tags/v$VERSION to GitHub
#   FORCE_PUSH_TAG      default: 0 — set 1 to overwrite an existing GitHub tag
#                       (needed when re-cutting the same version after CI fixes)
#   ALLOW_EMPTY_ASSETS  default: 0 — set 1 to allow tag-only releases
#                       (no .deb/.rpm yet, e.g. Docker-only dry-run)
#   DOCKER_IMAGE        default: legitm0nkey/bonobo-terminal — always
#                       appended to release notes so Hub is visible on GH
#   GITHUB_REMOTE_URL   default: https://github.com/$GH_OWNER/$GH_REPO.git

set -euo pipefail

VERSION="${1:?usage: $0 <version> [release notes]}"
NOTES="${2:-Release v$VERSION}"

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
GH_OWNER="${GH_OWNER:-JungleM0nkey}"
GH_REPO="${GH_REPO:-bonobo-terminal}"
GH_TOKEN="${GH_TOKEN:?GH_TOKEN env var is required}"
ARTIFACT_DIR="${ARTIFACT_DIR:-$REPO_ROOT/src-tauri/target/release/bundle}"
PUSH_TAG="${PUSH_TAG:-1}"
FORCE_PUSH_TAG="${FORCE_PUSH_TAG:-0}"
ALLOW_EMPTY_ASSETS="${ALLOW_EMPTY_ASSETS:-0}"
DOCKER_IMAGE="${DOCKER_IMAGE:-legitm0nkey/bonobo-terminal}"
TAG="v$VERSION"

log() { echo "==> $*" >&2; }
die() { echo "error: $*" >&2; exit 1; }

# Ensure every GitHub Release body surfaces the Docker Hub image.
append_docker_notes() {
  local notes="$1"
  if [[ "$notes" == *"## Docker"* ]] || [[ "$notes" == *"docker pull ${DOCKER_IMAGE}:"* ]]; then
    printf '%s\n' "$notes"
    return
  fi
  cat <<EOF
${notes}

## Docker

Runtime image on Docker Hub: [\`${DOCKER_IMAGE}:${VERSION}\`](https://hub.docker.com/r/${DOCKER_IMAGE})

\`\`\`bash
docker pull ${DOCKER_IMAGE}:${VERSION}
docker run --rm -p 3000:3000 ${DOCKER_IMAGE}:${VERSION}
\`\`\`
EOF
}

NOTES="$(append_docker_notes "$NOTES")"

SEMVER_RE='^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$'
[[ "$VERSION" =~ $SEMVER_RE ]] || \
  die "VERSION '$VERSION' is not valid semver"

command -v gh >/dev/null || die "gh (GitHub CLI) is required"
command -v git >/dev/null || die "git is required"

PKG_VERSION="$(bash "$REPO_ROOT/scripts/ci-json-version.sh" "$REPO_ROOT/package.json")"
[[ "$PKG_VERSION" == "$VERSION" ]] || \
  die "version mismatch - package.json=$PKG_VERSION requested=$VERSION"

if [[ -f "$REPO_ROOT/src-tauri/tauri.conf.json" ]]; then
  CONF_VERSION="$(bash "$REPO_ROOT/scripts/ci-json-version.sh" "$REPO_ROOT/src-tauri/tauri.conf.json")"
  [[ "$CONF_VERSION" == "$VERSION" ]] || \
    die "version mismatch - tauri.conf.json=$CONF_VERSION requested=$VERSION"
fi

ASSETS=()
if [[ -d "$ARTIFACT_DIR" ]]; then
  while IFS= read -r -d '' f; do
    ASSETS+=("$f")
    [[ -f "$f.sig" ]] && ASSETS+=("$f.sig")
  done < <(find "$ARTIFACT_DIR" \
    \( -name '*.deb' -o -name '*.rpm' -o -name '*.AppImage' \) \
    -type f -print0 2>/dev/null)

  DEDUPED=()
  seen=""
  for a in "${ASSETS[@]}"; do
    case " $seen " in
      *" $a "*) ;;
      *) DEDUPED+=("$a"); seen+=" $a" ;;
    esac
  done
  ASSETS=("${DEDUPED[@]}")
elif [[ "$ALLOW_EMPTY_ASSETS" == "1" ]]; then
  log "ARTIFACT_DIR missing ($ARTIFACT_DIR) — tag-only GitHub release"
else
  die "ARTIFACT_DIR does not exist: $ARTIFACT_DIR"
fi

if [[ "${#ASSETS[@]}" -eq 0 ]]; then
  [[ "$ALLOW_EMPTY_ASSETS" == "1" ]] || \
    die "no .deb/.rpm/AppImage under $ARTIFACT_DIR — build desktop first"
  log "ALLOW_EMPTY_ASSETS=1 — GitHub release with no package assets"
fi

export GH_TOKEN
export GH_HOST=github.com

if [[ "$PUSH_TAG" == "1" ]]; then
  if ! git -C "$REPO_ROOT" rev-parse "$TAG" >/dev/null 2>&1; then
    log "creating local tag $TAG"
    git -C "$REPO_ROOT" tag "$TAG"
  fi

  AUTH_URL="https://x-access-token:${GH_TOKEN}@github.com/${GH_OWNER}/${GH_REPO}.git"
  log "pushing $TAG to github.com/${GH_OWNER}/${GH_REPO}"
  if [[ "$FORCE_PUSH_TAG" == "1" ]]; then
    git -C "$REPO_ROOT" push --force "$AUTH_URL" "refs/tags/$TAG"
  else
    git -C "$REPO_ROOT" push "$AUTH_URL" "refs/tags/$TAG"
  fi
fi

PRERELEASE_ARGS=()
if [[ "$VERSION" =~ - ]]; then
  PRERELEASE_ARGS+=(--prerelease)
fi

if gh release view "$TAG" --repo "$GH_OWNER/$GH_REPO" >/dev/null 2>&1; then
  log "GitHub release $TAG already exists — updating notes/assets"
  if [[ "${#ASSETS[@]}" -gt 0 ]]; then
    gh release upload "$TAG" "${ASSETS[@]}" \
      --repo "$GH_OWNER/$GH_REPO" --clobber
  fi
  gh release edit "$TAG" --repo "$GH_OWNER/$GH_REPO" \
    --notes "$NOTES" "${PRERELEASE_ARGS[@]}"
else
  log "creating GitHub release $TAG with ${#ASSETS[@]} asset(s)"
  if [[ "${#ASSETS[@]}" -gt 0 ]]; then
    gh release create "$TAG" "${ASSETS[@]}" \
      --repo "$GH_OWNER/$GH_REPO" \
      --title "$TAG" \
      --notes "$NOTES" \
      "${PRERELEASE_ARGS[@]}"
  else
    gh release create "$TAG" \
      --repo "$GH_OWNER/$GH_REPO" \
      --title "$TAG" \
      --notes "$NOTES" \
      "${PRERELEASE_ARGS[@]}"
  fi
fi

log "published https://github.com/$GH_OWNER/$GH_REPO/releases/tag/$TAG"
if [[ "${#ASSETS[@]}" -gt 0 ]]; then
  log "assets: $(printf '%s ' "${ASSETS[@]##*/}")"
else
  log "assets: (none)"
fi
