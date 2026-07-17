#!/usr/bin/env bash
# Phase 6 packaged-install counterpart to Phase 4's
# server/scripts/install-desktop-watchdog-service.sh.
#
# That Phase 4 installer's ExecStart is `$BUN run scripts/bonobo-desktop-watchdog.ts`
# with WorkingDirectory set to the server/ checkout it's run from — it assumes
# a developer machine with `bun` on $PATH and the monorepo checked out. A
# .deb/.rpm end-user machine has neither: only the bundled resources under
# /usr/lib/bonobo-terminal/ (see docs/roadmaps/desktop-app-tauri-v2.md Phase 6
# Task 7). This script is the packaged-install equivalent: it points
# ExecStart directly at the compiled, dependency-free watchdog binary
# (scripts/build-watchdog.sh's `bun build --compile` output), which needs no
# bun runtime or server source tree at all.
#
# Deliberately NOT wired to run automatically (Task 7 Option A — matches
# Phase 4's own four-phase precedent of never auto-enabling this service).
# The operator runs this once, manually, after installing the .deb/.rpm.
#
# This installer is a SIBLING of the compiled watchdog binary wherever both
# are deployed (repo build: src-tauri/binaries/; packaged install:
# /usr/lib/bonobo-terminal/bin/) so it needs no repo-relative path
# assumptions.
#
# Idempotent. Usage: install-desktop-watchdog.sh [--uninstall]
set -euo pipefail

UNINSTALL=0
[ "${1:-}" = "--uninstall" ] && UNINSTALL=1

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
SERVICE="$UNIT_DIR/bonobo-desktop-watchdog.service"

if [ "$UNINSTALL" = "1" ]; then
  systemctl --user disable --now bonobo-desktop-watchdog.service 2>/dev/null || true
  rm -f "$SERVICE"
  systemctl --user daemon-reload
  echo "uninstalled bonobo-desktop-watchdog service"
  exit 0
fi

# Target-triple suffix means the exact on-disk name varies by build; resolve
# whichever compiled watchdog binary is actually sitting next to this script
# (packaged installs ship exactly one, matching the host they were built
# for — same convention as bonobo-server's externalBin resolution).
WATCHDOG_BIN="$(find "$SCRIPT_DIR" -maxdepth 1 -type f -name 'bonobo-desktop-watchdog*' ! -name '*.sh' | head -n1)"
[ -n "$WATCHDOG_BIN" ] && [ -x "$WATCHDOG_BIN" ] || {
  echo "bonobo-desktop-watchdog binary not found next to $SCRIPT_DIR/install-desktop-watchdog.sh" >&2
  exit 1
}

mkdir -p "$UNIT_DIR"

cat > "$SERVICE" <<EOF
[Unit]
Description=Reap an orphaned llama-server left by a killed bonobo-terminal desktop GUI

[Service]
Type=simple
ExecStart=$WATCHDOG_BIN
Restart=on-failure
RestartSec=10
Nice=10

[Install]
WantedBy=default.target
EOF

systemctl --user daemon-reload
systemctl --user enable --now bonobo-desktop-watchdog.service \
  || { echo "could not start bonobo-desktop-watchdog.service" >&2; exit 1; }

echo "installed: $SERVICE"
echo "logs: journalctl --user -u bonobo-desktop-watchdog -f"
