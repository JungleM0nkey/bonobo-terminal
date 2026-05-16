#!/bin/sh
# Stub entrypoint for the bonobo-app private-beta image.
# T17 replaces this with real boot init (auth-token seeding,
# hosts.json defaulting, capability-binding bootstrap, drop-to-bonobo).
exec "$@"
