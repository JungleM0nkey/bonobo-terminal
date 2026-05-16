# Known Issues — 0.1.0-beta

Current as of 2026-05-16. Most of these are deliberate scope cuts for the private beta; some are real bugs we'll fix in subsequent releases.

## Bundle scope

### No GPU acceleration inside the container
The `bonobo-app` image is CPU-only and based on Alpine. For local LLMs at usable speed, install `ik_llama.cpp` or another model server on your host and point bonobo at it via Settings → Models → Local llama-server URL.

### In-chat terminal feature is degraded
The `xterm`-backed terminal panel uses a native PTY (`bun-pty`) that ships only a glibc binary. The bundle's Alpine base is musl. The native library won't load; the in-chat terminal block won't accept input. Tools that execute commands (`exec_command`, `exec_script`, `run_code`) still work — they use a different path.

Workaround: ssh into the host and run a real shell; the agent's `exec_*` tools cover most needs.

### No video generation
ComfyUI and the `generate_video` tool are not bundled. The tool will be discoverable but every call fails until you point it at a ComfyUI host.

### No yt-dlp / MeTube containerized
`download_media` for YouTube needs either yt-dlp on the host or a MeTube instance you operate. Not bundled.

### Web search assumes Crawl4AI is up
SearXNG-MCP is not bundled. The `web_scrape` tool routes through the bundled `crawl4ai` container.

## Sandbox

### bwrap usually falls back to unconfined inside Docker
`exec_command` / `exec_script` / `run_code` try to wrap commands in `bwrap` (Linux unprivileged user namespaces + cap-drop). Most Docker hosts disallow unprivileged user namespaces by default (the kernel either disables them, or seccomp/AppArmor blocks the `unshare` syscall). When the bwrap probe fails at container boot, the entrypoint writes `/app/server/data/sandbox-status.json` with `"backend": "none", "status": "unconfined"` and logs a one-shot warning.

When unconfined, tools execute as the `bonobo` user (uid 10001) inside the container — the container is its own isolation boundary, but tool execution does NOT get additional confinement.

If you want bwrap to work, run the container with `--security-opt seccomp=unconfined` or `--cap-add SYS_ADMIN`. These weaken the container's own boundary slightly but are common in dev setups.

### Settings → Diagnostics shows sandbox status
Open it after first boot to see whether bwrap is active or unconfined.

## Networking

### HTTP only — no TLS
The bundle does not terminate TLS. For external exposure put a reverse proxy (Caddy, nginx, Traefik) in front of `5173` (UI) and `3000` (API). Don't expose them directly to the public internet.

### Single-user
Auth is a single bearer token. Multi-user / team flows are not in 0.1.0-beta.

### CORS is permissive for localhost
The backend allows requests from `localhost:5173` only. If you proxy from a different origin, set `CORS_ORIGIN` in `.env`.

## Search & memory

### Without Ollama on the host, memory is disabled
`save_memory` and `search_memory` both return a friendly degradation message when embeddings aren't bound. Install Ollama on the host (see [getting-started.md § Step 5](getting-started.md)) to enable semantic memory.

Re-embedding existing keyword-only entries after wiring Ollama is a manual `bun run scripts/reembed-qdrant.ts` operation — currently undocumented for beta. Ask if you need this.

### Diagnostics panel banner
A yellow banner at the top of Settings → Diagnostics calls out which capabilities are unbound. It disappears when embed + summarize are both bound.

## Stability

### MCP reconnect loop noise
The default MCP server configuration includes `metube`, `airis`, `searxng`, and `crawl4ai`. The bundle only ships `crawl4ai` reachable — the others noisily log reconnect failures every ~14 seconds. They don't degrade anything; the agent's tool list updates correctly when servers are unreachable.

Workaround: edit `data/mcp-servers.json` inside the `bonobo-data` volume to delete the entries you don't want.

### Diagnostics redaction-policy path is wrong inside the container
The runtime path is `/app/server/server/data/diagnostics-redaction.json` (doubled `server/`). The diagnostics subsystem logs an `ENOENT` warning at boot and uses default redaction rules. Non-fatal. Fix coming in next release.

## Data preservation

### No migration tooling between beta versions
Volume schema may change between 0.1.0-beta and 0.2.0; if so, the upgrade path is "back up the conversations DB, wipe, restore conversation exports manually."

Stable schema starts at 0.3.

## Reporting bugs

Open an issue at <issue-tracker-url>. Please include:
- `docker compose ps` output
- `docker compose logs bonobo-app | tail -200`
- Repro steps
- What you expected vs what happened
- Browser console log if it's a UI issue
