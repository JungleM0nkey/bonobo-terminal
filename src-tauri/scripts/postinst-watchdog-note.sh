#!/bin/sh
# .deb/.rpm post-install maintainer script (see bundle.linux.deb.postInstallScript /
# bundle.linux.rpm.postInstallScript in ../tauri.conf.json). Deliberately does
# NOTHING but print a one-line instruction — it does not install, enable, or
# start anything itself (Phase 6 Task 7, Option A: documented manual step,
# matching Phase 4's own four-phase precedent of never auto-enabling the
# desktop watchdog's systemd --user service without explicit operator
# consent). Safe to run unattended as part of package install.
echo ""
echo "bonobo-terminal: to auto-clean up an orphaned llama-server after a hard kill"
echo "of the app, run once (as your normal user, no sudo): /usr/lib/bonobo-terminal/bin/install-desktop-watchdog.sh"
echo ""
