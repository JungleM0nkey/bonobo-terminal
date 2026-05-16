#!/bin/sh
# bonobo-app container entrypoint (T17).
#
# Runs on every container boot. Every step is idempotent: if a file
# already exists in the mounted /app/server/data volume, we leave it
# alone. Designed for fresh-volume bootstrap of the private-beta
# image so first-boot operators see working defaults without manual
# JSON authoring.
#
# Boot sequence:
#   1. Generate .auth-token (32 URL-safe chars) if absent + log banner.
#   2. Seed hosts.json with host_local + qdrant + meilisearch + crawl4ai
#      (and ollama_host when OLLAMA_HOST_BRIDGE=1).
#   3. Seed capability-bindings.json with vector-store / search-index /
#      web-fetch pre-bound (+ embed / summarize / summarize.fast when
#      bridged Ollama is enabled).
#   4. Probe bwrap once and persist /app/server/data/sandbox-status.json
#      so Diagnostics can show whether tool exec is sandboxed.
#   5. chown -R bonobo:bonobo /app/server/data (recover fresh volumes).
#   6. exec su-exec bonobo "$@" to drop root for the actual server.

set -eu

DATA_DIR="/app/server/data"
# auth.ts looks at server/src/services/auth.ts -> join(import.meta.dir, "../../.auth-token")
# which resolves to /app/server/.auth-token (NOT /app/server/data/.auth-token).
AUTH_TOKEN_FILE="/app/server/.auth-token"
HOSTS_FILE="${DATA_DIR}/hosts.json"
BINDINGS_FILE="${DATA_DIR}/capability-bindings.json"
SANDBOX_STATUS_FILE="${DATA_DIR}/sandbox-status.json"

mkdir -p "${DATA_DIR}"

log() {
  printf '[entrypoint] %s\n' "$*"
}

warn() {
  printf '[entrypoint] WARN: %s\n' "$*" >&2
}

iso_now() {
  date -u +"%Y-%m-%dT%H:%M:%SZ"
}

# ---------- 1. Auth token ----------
if [ ! -f "${AUTH_TOKEN_FILE}" ]; then
  # 24 random bytes -> 32 URL-safe base64 chars (no padding, no +/).
  TOKEN="$(head -c 24 /dev/urandom | base64 | tr -d '\n=' | tr '+/' '-_')"
  printf '%s' "${TOKEN}" > "${AUTH_TOKEN_FILE}"
  chmod 600 "${AUTH_TOKEN_FILE}"
  # Entry point runs as root; the server runs as bonobo and needs to
  # read (and potentially rewrite) the token file.
  if [ "$(id -u)" = "0" ]; then
    chown bonobo:bonobo "${AUTH_TOKEN_FILE}"
  fi
  log "================================================================"
  log "  Generated new auth token (server/.auth-token):"
  log "    ${TOKEN}"
  log "  Paste it into the browser when prompted, or store it in"
  log "  localStorage under key 'ta-auth-token'."
  log "================================================================"
else
  log "Auth token already present; leaving untouched."
fi

# ---------- 2. hosts.json seed ----------
if [ ! -f "${HOSTS_FILE}" ]; then
  log "Seeding hosts.json with compose-network defaults..."
  MEILI_KEY="${MEILI_MASTER_KEY:-bonobo-dev-key-change-me}"
  BRIDGE="${OLLAMA_HOST_BRIDGE:-0}"
  NOW="$(iso_now)"
  export MEILI_KEY BRIDGE NOW HOSTS_FILE

  /usr/local/bin/bun -e '
    const fs = require("fs");
    const now = process.env.NOW;
    const meiliKey = process.env.MEILI_KEY;
    const bridge = process.env.BRIDGE === "1";
    const hosts = [
      {
        id: "host_local",
        label: "App Container",
        hostname: "localhost",
        role: "workstation",
        createdAt: now,
        bootstrappedFromEnv: false,
        services: []
      },
      {
        id: "qdrant",
        label: "Qdrant",
        hostname: "qdrant",
        role: "vector-store",
        createdAt: now,
        bootstrappedFromEnv: false,
        services: [{
          providerId: "qdrant",
          port: 6333,
          enabled: true,
          auth: null,
          displayName: "Qdrant",
          healthPath: "/healthz",
          apiSpecPath: "/openapi.json",
          apiLabel: "Qdrant Vector DB API"
        }]
      },
      {
        id: "meilisearch",
        label: "Meilisearch",
        hostname: "meilisearch",
        role: "search-index",
        createdAt: now,
        bootstrappedFromEnv: false,
        services: [{
          providerId: "meilisearch",
          port: 7700,
          enabled: true,
          auth: { kind: "bearer", token: meiliKey },
          displayName: "Meilisearch",
          healthPath: "/health",
          apiSpecPath: "/openapi.json",
          apiLabel: "Meilisearch Search API"
        }]
      },
      {
        id: "crawl4ai",
        label: "Crawl4AI",
        hostname: "crawl4ai",
        role: "web-fetch",
        createdAt: now,
        bootstrappedFromEnv: false,
        services: [{
          providerId: "crawl4ai",
          port: 11235,
          enabled: true,
          auth: null,
          displayName: "Crawl4AI",
          healthPath: "/health"
        }]
      }
    ];
    if (bridge) {
      hosts.push({
        id: "ollama_host",
        label: "Host Ollama (bridge)",
        hostname: "host.docker.internal",
        role: "inference-bridge",
        createdAt: now,
        bootstrappedFromEnv: true,
        services: [{
          providerId: "ollama",
          port: 11434,
          enabled: true,
          auth: null,
          displayName: "Ollama (host bridge)",
          healthPath: "/api/tags"
        }]
      });
    }
    const out = {
      $schema: "./schemas/hosts.schema.json",
      version: 1,
      hosts
    };
    fs.writeFileSync(process.env.HOSTS_FILE, JSON.stringify(out, null, 2) + "\n");
  '
  log "hosts.json written (${BRIDGE} = OLLAMA_HOST_BRIDGE)."
else
  log "hosts.json already present; leaving untouched."
fi

# ---------- 3. capability-bindings.json seed ----------
if [ ! -f "${BINDINGS_FILE}" ]; then
  log "Seeding capability-bindings.json..."
  BRIDGE="${OLLAMA_HOST_BRIDGE:-0}"
  export BRIDGE BINDINGS_FILE

  /usr/local/bin/bun -e '
    const fs = require("fs");
    const bridge = process.env.BRIDGE === "1";
    const bindings = {
      "vector-store":  { hostId: "qdrant",      providerId: "qdrant" },
      "search-index":  { hostId: "meilisearch", providerId: "meilisearch" },
      "web-fetch":     { hostId: "crawl4ai",    providerId: "crawl4ai" }
    };
    if (bridge) {
      bindings["embed"]           = { hostId: "ollama_host", providerId: "ollama" };
      bindings["summarize"]       = { hostId: "ollama_host", providerId: "ollama" };
      bindings["summarize.fast"]  = { hostId: "ollama_host", providerId: "ollama" };
    }
    const out = {
      $schema: "./schemas/capability-bindings.schema.json",
      version: 1,
      bindings
    };
    fs.writeFileSync(process.env.BINDINGS_FILE, JSON.stringify(out, null, 2) + "\n");
  '
  log "capability-bindings.json written."
else
  log "capability-bindings.json already present; leaving untouched."
fi

# ---------- 4. Sandbox probe ----------
# Always re-probe on boot: the host kernel / cap profile can change
# between container restarts (e.g. moved from a permissive dev box to
# a locked-down prod host). The status file is tiny + cheap to rewrite.
SANDBOX_TS="$(iso_now)"
if command -v bwrap >/dev/null 2>&1 && bwrap --unshare-all true >/dev/null 2>&1; then
  cat > "${SANDBOX_STATUS_FILE}" <<EOF
{
  "backend": "bwrap",
  "status": "ok",
  "ts": "${SANDBOX_TS}"
}
EOF
  log "Sandbox probe ok: bwrap --unshare-all succeeded."
else
  cat > "${SANDBOX_STATUS_FILE}" <<EOF
{
  "backend": "none",
  "status": "unconfined",
  "reason": "bwrap probe failed",
  "ts": "${SANDBOX_TS}"
}
EOF
  warn "bwrap probe failed; tool execution will run UNCONFINED."
  warn "Run the container with --security-opt seccomp=unconfined or"
  warn "--cap-add SYS_ADMIN if you want bwrap to work inside Docker."
fi

# ---------- 5. Chown data dir + bonobo home ----------
# Fresh volumes mount as root:root; the server process runs as bonobo.
# Also pre-create bonobo's home dotdirs so the diagnostics SQLite store
# (~/.bonobo/diagnostics.db) and USER_DATA_DIR (~/.bonobo-terminal/) can
# be opened without a mkdir step inside the server.
if [ "$(id -u)" = "0" ]; then
  chown -R bonobo:bonobo "${DATA_DIR}"
  install -d -o bonobo -g bonobo -m 700 /home/bonobo/.bonobo /home/bonobo/.bonobo-terminal
fi

# ---------- 6. Drop to bonobo ----------
if [ "$(id -u)" = "0" ]; then
  exec su-exec bonobo "$@"
else
  exec "$@"
fi
