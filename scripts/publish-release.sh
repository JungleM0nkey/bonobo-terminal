#!/usr/bin/env bash
# Publish a signed Tauri desktop-app release to the bonobo-terminal Gitea repo
# and refresh the rolling `latest` release that
# src-tauri/tauri.conf.json's plugins.updater.endpoints points at.
#
# --- Why a rolling "latest" release --------------------------------------
# Gitea (unlike GitHub) has no built-in `/releases/latest/download/<asset>`
# stable-URL shortcut for the current latest release (open feature request,
# unresolved as of writing: go-gitea/gitea#31408). tauri-plugin-updater also
# does not understand Gitea's native release JSON shape (id/tag_name/assets/
# ...) - it wants its own static-file schema:
#   { version, notes, pub_date, platforms: { <os-arch[-installer]>: { signature, url } } }
# (verified against https://v2.tauri.app/plugin/updater/ - see task-8-report.md).
#
# So this script publishes TWO releases per run:
#   1. a permanent, version-tagged release ("vX.Y.Z")   - historical record
#   2. the rolling "latest" release (tag "latest")                          -
#      the thing tauri.conf.json's updater endpoint actually resolves
#      against; its "latest.json" asset always describes THIS run's build.
#
# --- Resolved host (Task 8, Step 1) ---------------------------------------
# melmbox's Gitea (192.168.30.50:3032) is authoritative here: `origin`
# nominally points at raidbox (192.168.20.2:222) but raidbox is completely
# unreachable from this dev environment (no route to host on ANY port,
# including 222/ssh that `origin` itself needs - verified with
# `git ls-remote origin`, not just a bare curl to one port). melmbox's Gitea
# answers directly, and `m0nkey/bonobo-terminal` already exists there
# (confirmed via an authenticated `gitea` MCP `search_repos`/`list_my_repos`
# call, owner m0nkey == the authenticated user). See task-8-report.md.
#
# --- Linux artifact discovery (2026-07-02 remediation, R7/R8/R9) -----------
# With `bundle.createUpdaterArtifacts: true` set, `cargo tauri build` on
# Linux produces `.deb`/`.rpm` bundles (this project's actual shippable
# format) under `bundle/deb/` and `bundle/rpm/`, plus - when the AppImage
# build succeeds (currently blocked on this dev machine by a missing
# `linuxdeploy` tool, an environment gap, not a packaging defect) - a plain
# `*.AppImage` under `bundle/appimage/` (NOT `*.AppImage.tar.gz`; that's the
# deprecated v1Compatible naming this script used to assume).
# tauri-plugin-updater 2.10.x dispatches by the *currently installed* bundle
# type, looking up manifest platform keys in order
# `[{os}-{arch}-{installer}, {os}-{arch}]` (e.g. `linux-x86_64-deb` falling
# back to `linux-x86_64`), and DOES support installing onto Deb and Rpm
# bundles (CHANGELOG, plugins-workspace#2624) - so this script publishes
# `linux-x86_64-deb` / `linux-x86_64-rpm` (and plain `linux-x86_64` for an
# AppImage, when present) instead of a single AppImage-tarball assumption.
# Whether `cargo tauri build` actually emits a `.sig` alongside `.deb`/`.rpm`
# bundles is UNVERIFIED upstream behavior (open item U1 in the remediation
# doc) - so artifact discovery below is defensive: a bundle found without a
# matching `.sig` is skipped with a warning rather than failing the whole
# run, and the run only fails if NOTHING signed was found at all.
#
# --- Usage ------------------------------------------------------------------
#   GITEA_TOKEN=<token> scripts/publish-release.sh <version> ["release notes"]
#
# CI / dual-publish:
#   SKIP_BUILD=1  - skip sidecar/watchdog/tauri build; discover existing
#                   bundles under src-tauri/target/release/bundle (and still
#                   require TAURI_SIGNING_PRIVATE_KEY only when building).
#   Pair with scripts/publish-github-release.sh after a single shared build.
#
# --- Prerequisites (not performed by this script) --------------------------
#   - bump "version" in package.json AND src-tauri/tauri.conf.json to
#     <version>, commit that bump
#   - a signing keypair exists (`cargo tauri signer generate`); env vars set
#     for this invocation (unless SKIP_BUILD=1):
#       TAURI_SIGNING_PRIVATE_KEY           - path to (or contents of) the
#                                              .key file, e.g.
#                                              ~/.tauri/bonobo-terminal.key
#       TAURI_SIGNING_PRIVATE_KEY_PASSWORD  - password, if the key was
#                                              generated with one (the
#                                              current dev key was not)
#   - GITEA_TOKEN - a Gitea personal access token with repo write scope,
#     for the account that owns m0nkey/bonobo-terminal
#
# --- Env overrides -----------------------------------------------------------
#   GITEA_HOST   (default: http://192.168.30.50:3032)
#   GITEA_OWNER  (default: m0nkey)
#   GITEA_REPO   (default: bonobo-terminal)
#   ROLLING_TAG  (default: latest)
#   SKIP_BUILD   (default: 0) - set to 1 to reuse an existing tauri build

set -euo pipefail

VERSION="${1:?usage: $0 <version> [release notes]}"
NOTES="${2:-Release v$VERSION}"

GITEA_HOST="${GITEA_HOST:-http://192.168.30.50:3032}"
GITEA_OWNER="${GITEA_OWNER:-m0nkey}"
GITEA_REPO="${GITEA_REPO:-bonobo-terminal}"
GITEA_TOKEN="${GITEA_TOKEN:?GITEA_TOKEN env var is required (Gitea personal access token, repo write scope)}"
ROLLING_TAG="${ROLLING_TAG:-latest}"

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
API="$GITEA_HOST/api/v1/repos/$GITEA_OWNER/$GITEA_REPO"
AUTH_HEADER="Authorization: token $GITEA_TOKEN"

log() { echo "==> $*" >&2; }
die() { echo "error: $*" >&2; exit 1; }

command -v jq >/dev/null || die "jq is required"
command -v curl >/dev/null || die "curl is required"

# --- sanity: VERSION is well-formed semver (R12) ----------------------------
# A malformed version would still pass the string-equality check below (as
# long as it matched the two config files verbatim) and poison every
# client's manifest deserialization on `check()`. Fail loud, before any
# build or Gitea call.
SEMVER_RE='^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$'
[[ "$VERSION" =~ $SEMVER_RE ]] || \
  die "VERSION '$VERSION' is not valid semver (e.g. 1.2.3 or 1.2.3-beta.1)"

# --- sanity: version consistency across the two files that carry it --------
PKG_VERSION="$(jq -r .version "$REPO_ROOT/package.json")"
CONF_VERSION="$(jq -r .version "$REPO_ROOT/src-tauri/tauri.conf.json")"
[[ "$PKG_VERSION" == "$VERSION" && "$CONF_VERSION" == "$VERSION" ]] || \
  die "version mismatch - package.json=$PKG_VERSION tauri.conf.json=$CONF_VERSION requested=$VERSION"

SKIP_BUILD="${SKIP_BUILD:-0}"

if [[ "$SKIP_BUILD" != "1" ]]; then
  [[ -n "${TAURI_SIGNING_PRIVATE_KEY:-}" ]] || \
    die "TAURI_SIGNING_PRIVATE_KEY is not set (path to the key from 'cargo tauri signer generate -w <path>')"

  # --- build --------------------------------------------------------------------
  log "building sidecar"
  "$REPO_ROOT/scripts/build-sidecar.sh"

  log "building desktop watchdog"
  "$REPO_ROOT/scripts/build-watchdog.sh"

  log "building signed Tauri bundle for $(rustc --print host-tuple)"
  ( cd "$REPO_ROOT/src-tauri" && cargo tauri build )
else
  log "SKIP_BUILD=1 - reusing existing bundles under src-tauri/target/release/bundle"
fi

if command -v rustc >/dev/null 2>&1; then
  TRIPLE="$(rustc --print host-tuple)"
else
  # NixOS act-runner host has no rustc; desktop builds run in a Debian
  # container. Default the Linux CI triple so SKIP_BUILD publish works.
  TRIPLE="${TAURI_HOST_TRIPLE:-x86_64-unknown-linux-gnu}"
  log "rustc not on PATH — using TRIPLE=$TRIPLE"
fi

# --- locate this run's updater-compatible artifact(s) -----------------------
# UPLOAD_SPECS: "file:asset_name" pairs uploaded verbatim to both releases.
# PLATFORM_KEYS / PLATFORM_ASSET_NAMES / PLATFORM_SIGNATURES: parallel
# arrays (indexed arrays, not associative, for bash 3.2 compatibility on
# macOS) used to build latest.json's "platforms" object below.
UPLOAD_SPECS=()
PLATFORM_KEYS=()
PLATFORM_ASSET_NAMES=()
PLATFORM_SIGNATURES=()

# Strict variant (macOS/Windows, unchanged behavior from before this pass):
# die immediately if the artifact or its .sig is missing.
require_signed_artifact() { # platform_key file bundle_dir
  local key="$1" file="$2" dir="$3" sig="${2}.sig"
  [[ -n "$file" && -f "$file" ]] || \
    die "could not locate the updater-compatible bundle under $dir"
  [[ -f "$sig" ]] || \
    die "expected signature file $sig - check TAURI_SIGNING_PRIVATE_KEY"
  UPLOAD_SPECS+=("$file:$(basename "$file")" "$sig:$(basename "$sig")")
  PLATFORM_KEYS+=("$key")
  PLATFORM_ASSET_NAMES+=("$(basename "$file")")
  PLATFORM_SIGNATURES+=("$(cat "$sig")")
}

# Tolerant variant (Linux deb/rpm/AppImage candidates): always attach the
# package to the permanent release for download. Only register an updater
# platform key when a matching .sig exists (open verification U1). Missing
# bundle itself is skipped (e.g. AppImage/linuxdeploy gap).
add_linux_artifact_if_present() { # platform_key file_or_empty
  local key="$1" file="$2"
  if [[ -z "$file" ]]; then
    log "no artifact found for '$key' - skipping"
    return 0
  fi
  UPLOAD_SPECS+=("$file:$(basename "$file")")
  local sig="$file.sig"
  if [[ ! -f "$sig" ]]; then
    log "WARNING: found $(basename "$file") but no $sig"
    log "uploading package without updater platform '$key'"
    return 0
  fi
  UPLOAD_SPECS+=("$sig:$(basename "$sig")")
  PLATFORM_KEYS+=("$key")
  PLATFORM_ASSET_NAMES+=("$(basename "$file")")
  PLATFORM_SIGNATURES+=("$(cat "$sig")")
}

case "$TRIPLE" in
  x86_64-unknown-linux-gnu|aarch64-unknown-linux-gnu)
    ARCH="${TRIPLE%%-unknown*}"
    OS_ARCH_BASE="linux-$ARCH"
    BUNDLE_ROOT="$REPO_ROOT/src-tauri/target/release/bundle"

    DEB_FILE="$(find "$BUNDLE_ROOT/deb" -maxdepth 1 -name '*.deb' 2>/dev/null | head -1)"
    add_linux_artifact_if_present "$OS_ARCH_BASE-deb" "$DEB_FILE"

    RPM_FILE="$(find "$BUNDLE_ROOT/rpm" -maxdepth 1 -name '*.rpm' 2>/dev/null | head -1)"
    add_linux_artifact_if_present "$OS_ARCH_BASE-rpm" "$RPM_FILE"

    APPIMAGE_FILE="$(find "$BUNDLE_ROOT/appimage" -maxdepth 1 -name '*.AppImage' 2>/dev/null | head -1)"
    add_linux_artifact_if_present "$OS_ARCH_BASE" "$APPIMAGE_FILE"

    [[ "${#UPLOAD_SPECS[@]}" -gt 0 ]] || \
      die "no Linux package found under $BUNDLE_ROOT (checked deb/rpm/AppImage) - nothing to publish"
    if [[ "${#PLATFORM_KEYS[@]}" -eq 0 ]]; then
      log "WARNING: no signed updater platforms for v$VERSION"
      log "permanent release will upload packages; rolling '$ROLLING_TAG' skipped"
    fi
    ;;
  x86_64-apple-darwin|aarch64-apple-darwin)
    ARCH="${TRIPLE%%-apple*}"
    OS_ARCH_BASE="darwin-$ARCH"
    BUNDLE_DIR="$REPO_ROOT/src-tauri/target/release/bundle/macos"
    FILE="$(find "$BUNDLE_DIR" -maxdepth 1 -name '*.app.tar.gz' 2>/dev/null | head -1)"
    require_signed_artifact "$OS_ARCH_BASE" "$FILE" "$BUNDLE_DIR"
    ;;
  x86_64-pc-windows-msvc)
    OS_ARCH_BASE="windows-x86_64"
    BUNDLE_DIR="$REPO_ROOT/src-tauri/target/release/bundle/nsis"
    FILE="$(find "$BUNDLE_DIR" -maxdepth 1 -name '*-setup.exe' 2>/dev/null | head -1)"
    require_signed_artifact "$OS_ARCH_BASE" "$FILE" "$BUNDLE_DIR"
    ;;
  *) die "unrecognized host triple $TRIPLE - add a platforms.<os-arch> mapping" ;;
esac

PUB_DATE="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

# --- Gitea API helpers -------------------------------------------------------
gitea_api() { # method path [data]
  local method="$1" path="$2" data="${3:-}"
  if [[ -n "$data" ]]; then
    curl -sS -f -X "$method" "$API$path" -H "$AUTH_HEADER" -H "Content-Type: application/json" -d "$data"
  else
    curl -sS -f -X "$method" "$API$path" -H "$AUTH_HEADER"
  fi
}

# Like gitea_api but tolerant of non-2xx responses: never trips `set -e`,
# and prints "<body>\n<http_code>" so callers can branch on the exact HTTP
# outcome instead of guessing from curl's exit code. Used where a non-2xx
# is an expected, handled branch (tag-rename swap probe) rather than a
# hard failure. Assumes Gitea's compact (non-pretty-printed) JSON bodies
# contain no literal newlines, so the trailing "\n<code>" is unambiguous.
gitea_api_try() { # method path [data]
  local method="$1" path="$2" data="${3:-}"
  if [[ -n "$data" ]]; then
    curl -sS -X "$method" "$API$path" \
      -H "$AUTH_HEADER" -H "Content-Type: application/json" \
      -d "$data" -w '\n%{http_code}'
  else
    curl -sS -X "$method" "$API$path" -H "$AUTH_HEADER" -w '\n%{http_code}'
  fi
}

# Find an existing release by tag via Gitea's direct lookup endpoint
# (`GET /repos/{owner}/{repo}/releases/tags/{tag}`), distinguishing a
# genuine "not found" (404 -> prints nothing) from a transient/auth/network
# failure (anything else -> fatal). The previous list-and-filter
# implementation mapped ANY error to "no release exists", which silently
# turned a transient failure into "safe to create a fresh release" -
# exactly the kind of failure R11 flags as dangerous for the rolling tag.
find_release_id_by_tag() {
  local tag="$1" response http_code body
  response="$(curl -sS -X GET "$API/releases/tags/$tag" -H "$AUTH_HEADER" -w '\n%{http_code}')"
  http_code="${response##*$'\n'}"
  body="${response%$'\n'*}"
  case "$http_code" in
    200) echo "$body" | jq -r .id ;;
    404) echo "" ;;
    *)
      die "lookup of release for tag '$tag' failed with HTTP $http_code"
      ;;
  esac
}

create_release() { # tag name notes -> prints release id
  local tag="$1" name="$2" notes="$3"
  local payload
  payload="$(jq -n --arg tag "$tag" --arg name "$name" --arg body "$notes" \
    '{tag_name:$tag, name:$name, body:$body, draft:false, prerelease:false}')"
  gitea_api POST "/releases" "$payload" | jq -r .id
}

upload_asset() { # release_id file_path asset_name
  local id="$1" file="$2" name="$3"
  curl -sS -f -X POST "$API/releases/$id/assets?name=$name" \
    -H "$AUTH_HEADER" -F "attachment=@${file}" >/dev/null
}

# DELETE tolerating an already-gone target (404); anything else is fatal so
# a permissions/network failure can't be silently swallowed the way the
# original `|| true` did (that failure mode degrades into a confusing 409
# on the next run instead of surfacing immediately - R11).
gitea_delete_tolerant() { # path description
  local path="$1" desc="$2" http_code
  http_code="$(curl -sS -o /dev/null -w '%{http_code}' -X DELETE "$API$path" -H "$AUTH_HEADER")"
  case "$http_code" in
    200|204|404) return 0 ;;
    *) die "failed to delete $desc (HTTP $http_code)" ;;
  esac
}

delete_release_and_tag() { # tag
  local tag="$1" id
  id="$(find_release_id_by_tag "$tag")"
  if [[ -n "$id" ]]; then
    log "deleting existing release id=$id for tag $tag"
    gitea_delete_tolerant "/releases/$id" "release id=$id (tag $tag)"
  fi
  gitea_delete_tolerant "/tags/$tag" "tag $tag"
}

# Publishes (or re-publishes) a plain, non-rolling release. Used only for
# the permanent "vX.Y.Z" historical record, where re-running the same
# version is a rare edge case rather than a hot, continuously-depended-upon
# endpoint - delete-then-recreate is an acceptable window here.
publish_release() { # tag name notes file1:name1 file2:name2 ...
  local tag="$1" name="$2" notes="$3"; shift 3
  local existing_id
  existing_id="$(find_release_id_by_tag "$tag")"
  [[ -n "$existing_id" ]] && delete_release_and_tag "$tag"
  log "creating release $name (tag $tag)"
  local id
  id="$(create_release "$tag" "$name" "$notes")"
  [[ "$id" != "null" && -n "$id" ]] || die "failed to create release for tag $tag"
  for spec in "$@"; do
    local file="${spec%%:*}" name_part="${spec##*:}"
    log "uploading $name_part to release $id"
    upload_asset "$id" "$file" "$name_part"
  done
  echo "$id"
}

# Publishes the rolling tag ($ROLLING_TAG, normally "latest") blue/green
# (R11): build and fully upload a release on a disposable staging tag
# FIRST, and only once every asset is confirmed uploaded does this touch
# the standing release the updater endpoint actually depends on. That
# shrinks the "endpoint 404s" window from "the whole upload" (previous
# behavior) down to "one delete + one rename attempt".
#
# The swap itself prefers PATCHing the staging release's tag_name to
# $ROLLING_TAG (Gitea's release-edit endpoint accepts tag_name, per its
# EditReleaseOption schema - not exercised against the live server by this
# change, see the accompanying report). If that doesn't report success for
# any reason, this falls back to deleting the old $ROLLING_TAG release and
# recreating it from the SAME already-uploaded local files, then discarding
# the now-redundant staging release. Either path only ever uses artifacts
# already proven to upload successfully once.
publish_rolling_latest() { # tag name notes file1:name1 file2:name2 ...
  local tag="$1" name="$2" notes="$3"; shift 3
  local staging_tag="${tag}-staging"

  log "clearing any orphaned staging release/tag ($staging_tag) from a previously interrupted publish"
  delete_release_and_tag "$staging_tag"

  log "creating staging release (tag $staging_tag) to fully upload before swapping into '$tag'"
  local staging_id
  staging_id="$(create_release "$staging_tag" "$name (staging)" "$notes")"
  [[ "$staging_id" != "null" && -n "$staging_id" ]] || die "failed to create staging release for tag $staging_tag"
  for spec in "$@"; do
    local file="${spec%%:*}" name_part="${spec##*:}"
    log "uploading $name_part to staging release $staging_id"
    upload_asset "$staging_id" "$file" "$name_part"
  done
  log "all assets uploaded to staging release $staging_id - swapping into '$tag'"

  log "deleting previous '$tag' release/tag (if any) now that the replacement is fully uploaded and verified"
  delete_release_and_tag "$tag"

  local patch_payload response http_code body renamed_tag=""
  patch_payload="$(jq -n --arg tag "$tag" '{tag_name: $tag}')"
  response="$(gitea_api_try PATCH "/releases/$staging_id" "$patch_payload")"
  http_code="${response##*$'\n'}"
  body="${response%$'\n'*}"
  [[ "$http_code" == 2* ]] && renamed_tag="$(echo "$body" | jq -r '.tag_name // empty')"

  if [[ "$renamed_tag" == "$tag" ]]; then
    log "swapped staging release into '$tag' via tag rename (id=$staging_id, HTTP $http_code)"
    echo "$staging_id"
    return 0
  fi

  log "WARNING: tag-rename swap failed (HTTP $http_code)"
  log "falling back to recreating '$tag' from local files"
  local fresh_id
  fresh_id="$(create_release "$tag" "$name" "$notes")"
  [[ "$fresh_id" != "null" && -n "$fresh_id" ]] || \
    die "fallback create for tag $tag failed; staging id=$staging_id still holds assets"
  for spec in "$@"; do
    local file="${spec%%:*}" name_part="${spec##*:}"
    log "uploading $name_part to fallback release $fresh_id"
    upload_asset "$fresh_id" "$file" "$name_part"
  done
  log "fallback recreate succeeded; cleaning up staging id=$staging_id"
  delete_release_and_tag "$staging_tag"
  echo "$fresh_id"
}

# --- build the latest.json manifest -----------------------------------------
# Asset download URLs are always resolved against whichever release
# currently owns $ROLLING_TAG, so they stay stable even though the
# underlying release id changes on every publish.
MANIFEST="$(mktemp)"
trap 'rm -f "$MANIFEST"' EXIT

PERMANENT_SPECS=("${UPLOAD_SPECS[@]}")
if [[ "${#PLATFORM_KEYS[@]}" -gt 0 ]]; then
  PLATFORMS_JSON='{}'
  for i in "${!PLATFORM_KEYS[@]}"; do
    key="${PLATFORM_KEYS[$i]}"
    asset_name="${PLATFORM_ASSET_NAMES[$i]}"
    signature="${PLATFORM_SIGNATURES[$i]}"
    asset_url="$GITEA_HOST/$GITEA_OWNER/$GITEA_REPO/releases/download/$ROLLING_TAG/$asset_name"
    PLATFORMS_JSON="$(jq -n \
      --argjson base "$PLATFORMS_JSON" \
      --arg key "$key" \
      --arg url "$asset_url" \
      --arg sig "$signature" \
      '$base + {($key): {signature: $sig, url: $url}}')"
  done

  jq -n \
    --arg version "$VERSION" \
    --arg notes "$NOTES" \
    --arg pub_date "$PUB_DATE" \
    --argjson platforms "$PLATFORMS_JSON" \
    '{version: $version, notes: $notes, pub_date: $pub_date, platforms: $platforms}' \
    > "$MANIFEST"

  PERMANENT_SPECS+=("$MANIFEST:latest.json")
fi

# --- 1. permanent, version-tagged release (historical record) --------------
publish_release "v$VERSION" "v$VERSION" "$NOTES" \
  "${PERMANENT_SPECS[@]}"

# --- 2. rolling "latest" release (what the updater endpoint resolves) ------
if [[ "${#PLATFORM_KEYS[@]}" -gt 0 ]]; then
  ROLLING_NOTES="Rolling pointer to v$VERSION - updater feed only."
  publish_rolling_latest "$ROLLING_TAG" "latest" "$ROLLING_NOTES" \
    "${UPLOAD_SPECS[@]}" \
    "$MANIFEST:latest.json"
  UPDATER_URL="$GITEA_HOST/$GITEA_OWNER/$GITEA_REPO/releases/download/$ROLLING_TAG/latest.json"
  log "published v$VERSION for platforms: ${PLATFORM_KEYS[*]}"
  log "updater endpoint: $UPDATER_URL"
else
  log "published v$VERSION packages without updater feed (no .sig files)"
fi
