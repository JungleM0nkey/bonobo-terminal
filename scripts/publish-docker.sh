#!/usr/bin/env bash
# Build and push the bonobo-terminal runtime image to Docker Hub.
#
# Usage:
#   DOCKERHUB_USERNAME=... DOCKERHUB_TOKEN=... \
#     scripts/publish-docker.sh <version>
#
# Tags:
#   - always:  <image>:<version>   (e.g. legitm0nkey/bonobo-terminal:0.2.0)
#   - also:    <image>:latest      when VERSION has no prerelease suffix
#
# Env overrides:
#   DOCKER_IMAGE   (default: legitm0nkey/bonobo-terminal)
#   DOCKER_CONTEXT (default: repo root)
#   DOCKERFILE     (default: Dockerfile at repo root)
#   PUSH           (default: 1) set to 0 to build/tag only (no login/push)

set -euo pipefail

VERSION="${1:?usage: $0 <version>}"

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DOCKER_IMAGE="${DOCKER_IMAGE:-legitm0nkey/bonobo-terminal}"
DOCKER_CONTEXT="${DOCKER_CONTEXT:-$REPO_ROOT}"
DOCKERFILE="${DOCKERFILE:-$REPO_ROOT/Dockerfile}"
PUSH="${PUSH:-1}"

log() { echo "==> $*" >&2; }
die() { echo "error: $*" >&2; exit 1; }

SEMVER_RE='^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$'
[[ "$VERSION" =~ $SEMVER_RE ]] || \
  die "VERSION '$VERSION' is not valid semver"

command -v docker >/dev/null || die "docker is required"

PKG_VERSION="$(bash "$REPO_ROOT/scripts/ci-json-version.sh" "$REPO_ROOT/package.json")"
[[ "$PKG_VERSION" == "$VERSION" ]] || \
  die "version mismatch - package.json=$PKG_VERSION requested=$VERSION; bump and commit before publishing"

VERSION_TAG="$DOCKER_IMAGE:$VERSION"
TAGS=("$VERSION_TAG")

# Prerelease (e.g. 0.1.1-rc.1) must not move :latest.
if [[ ! "$VERSION" =~ - ]]; then
  TAGS+=("$DOCKER_IMAGE:latest")
fi

log "building $VERSION_TAG from $DOCKERFILE"

NPMRC_FILE="${NPMRC_FILE:-$REPO_ROOT/.npmrc}"
if [[ ! -f "$NPMRC_FILE" ]]; then
  VERDACCIO_TOKEN="${VERDACCIO_TOKEN:?VERDACCIO_TOKEN or .npmrc required for @bonobo/ui during docker build}"
  VERDACCIO_URL="${VERDACCIO_URL:-http://192.168.100.133:4873/}"
  # Strip trailing slash variants for the auth host key.
  VERDACCIO_HOST="${VERDACCIO_URL#http://}"
  VERDACCIO_HOST="${VERDACCIO_HOST#https://}"
  VERDACCIO_HOST="${VERDACCIO_HOST%/}"
  NPMRC_FILE="$(mktemp)"
  trap 'rm -f "$NPMRC_FILE"' EXIT
  {
    echo "@bonobo:registry=${VERDACCIO_URL}"
    echo "//${VERDACCIO_HOST}/:_authToken=${VERDACCIO_TOKEN}"
  } > "$NPMRC_FILE"
  log "wrote ephemeral .npmrc for Verdaccio (${VERDACCIO_HOST})"
fi

export DOCKER_BUILDKIT=1
docker build \
  -f "$DOCKERFILE" \
  -t "$VERSION_TAG" \
  --secret "id=npmrc,src=${NPMRC_FILE}" \
  "$DOCKER_CONTEXT"

for tag in "${TAGS[@]}"; do
  if [[ "$tag" != "$VERSION_TAG" ]]; then
    log "tagging $tag"
    docker tag "$VERSION_TAG" "$tag"
  fi
done

if [[ "$PUSH" != "1" ]]; then
  log "PUSH=0 - built locally only: ${TAGS[*]}"
  exit 0
fi

DOCKERHUB_USERNAME="${DOCKERHUB_USERNAME:?DOCKERHUB_USERNAME is required to push}"
DOCKERHUB_TOKEN="${DOCKERHUB_TOKEN:?DOCKERHUB_TOKEN is required to push}"

log "logging in to Docker Hub as $DOCKERHUB_USERNAME"
echo "$DOCKERHUB_TOKEN" | docker login -u "$DOCKERHUB_USERNAME" --password-stdin

for tag in "${TAGS[@]}"; do
  log "pushing $tag"
  docker push "$tag"
done

log "published ${TAGS[*]}"
