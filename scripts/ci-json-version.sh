#!/usr/bin/env bash
# Print .version from a JSON file using bun, jq, or python3 (first available).
#
# Usage: bash scripts/ci-json-version.sh <file.json>

set -euo pipefail

FILE="${1:?usage: $0 <file.json>}"
[[ -f "$FILE" ]] || { echo "error: not a file: $FILE" >&2; exit 1; }

if command -v bun >/dev/null 2>&1; then
  bun -e 'console.log(require(process.argv[1]).version)' "$FILE"
elif command -v jq >/dev/null 2>&1; then
  jq -r .version "$FILE"
elif command -v python3 >/dev/null 2>&1; then
  python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["version"])' "$FILE"
else
  echo "error: need bun, jq, or python3 to read $FILE" >&2
  exit 1
fi
