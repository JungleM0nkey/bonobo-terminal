#!/usr/bin/env bash
# Prepend NixOS / local tool dirs onto PATH for Gitea act-runner jobs.
#
# The apehost host executor uses a minimal PATH that often omits
# /run/current-system/sw/bin (jq, nix-shell, …). Call this early in CI jobs.
#
# Usage: bash scripts/ci-apehost-path.sh
# Safe to source:  source scripts/ci-apehost-path.sh

_add_path_dir() {
  local dir="$1"
  [[ -d "$dir" ]] || return 0
  case ":$PATH:" in
    *":$dir:"*) ;;
    *) export PATH="$dir:$PATH" ;;
  esac
  if [[ -n "${GITHUB_PATH:-}" ]]; then
    if ! grep -Fxq "$dir" "$GITHUB_PATH" 2>/dev/null; then
      echo "$dir" >> "$GITHUB_PATH"
    fi
  fi
}

_add_path_dir /run/current-system/sw/bin
_add_path_dir /nix/var/nix/profiles/default/bin
_add_path_dir "${HOME:-}/.nix-profile/bin"
_add_path_dir "${HOME:-}/bin"
_add_path_dir /var/lib/gitea-act-runner-apehost/.bun/bin

unset -f _add_path_dir
