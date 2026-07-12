---
id: public.reference.known-issues
title: Known issues
summary: Known issues and workarounds for the current release.
description: Known issues and workarounds for the current release.
kind: reference
classification: public
status: published
owners:
  - product-docs
  - runtime
authorship: authored
profiles:
  - public
  - engineering
public_path: /docs/reference/known-issues/
source_paths:
  - docs/beta/known-issues.md
reviewed_at: 2026-07-10
reviewed_by: legitm0nkey
review_after_days: 90
critical: true
nav:
  section: reference
  order: 20
---

Most of the following are deliberate scope cuts for the 0.1.0-beta release,
not bugs. A few are real bugs slated for a later release.

## Bundle scope

- **No GPU acceleration in the container.** The image is CPU-only. For fast local inference, run `ik_llama.cpp` (or another model server) on the host and point Bonobo at it under Settings → Models.
- **No video generation.** ComfyUI isn't bundled; the `generate_video` tool is discoverable but every call fails until you point it at a ComfyUI host.
- **No yt-dlp / MeTube.** `download_media` needs yt-dlp on the host, or a MeTube instance you run yourself.
- **Web search depends on Crawl4AI.** SearXNG-MCP isn't bundled; the `web_scrape` tool routes through the bundled `crawl4ai` container.

## Sandbox

`exec_command`, `exec_script`, and `run_code` try to wrap commands in
`bwrap` (Linux user namespaces plus capability drops). Most Docker hosts
disallow unprivileged user namespaces by default, so the probe usually
fails at boot and falls back to an unconfined mode: tools then run as the
`bonobo` user inside the container, with no confinement beyond the
container boundary itself. **Settings → Diagnostics** shows which mode is
active.

To make `bwrap` work, run the container with one of:

```sh
docker run --security-opt seccomp=unconfined ...
# or
docker run --cap-add SYS_ADMIN ...
```

See [Configuration](/docs/reference/configuration/) for the
`SANDBOX_BACKEND` switch.

## Networking

The bundle doesn't terminate TLS. Put a reverse proxy (Caddy, nginx,
Traefik) in front of port `3000`, the bundle's single entry point, before
exposing it beyond a trusted network. Auth is a single bearer token;
there's no multi-user support in 0.1.0-beta.

CORS only allows `localhost:5173` by default, so set `CORS_ORIGIN` in
`.env` if you proxy the UI from elsewhere.

## Search & memory

Without Ollama bound on the host (see
[Connect a model](/docs/getting-started/connect-a-model/)), `save_memory`
and `search_memory` degrade to a friendly no-op message instead of
erroring. Re-embedding existing keyword-only entries after wiring up
Ollama is a manual script, undocumented for beta. A Settings → Diagnostics
banner flags unbound capabilities and clears once `embed` and `summarize`
are both bound.

## Stability

Two items previously listed here are fixed on `main` and will ship in the
next image build:

- **MCP server config.** `crawl4ai`, the one MCP-capable service always
  present in the bundle, had no entry in the default server list, so it
  never connected. `airis`, `searxng`, and `metube` aren't part of the
  bundle and stay undefined by default; add them yourself in
  `data/mcp-servers.json` (in the `bonobo-data` volume) if you're running
  them separately.
- **Diagnostics redaction-policy path.** Previously resolved incorrectly
  inside the container (a doubled `server/` segment), logging a harmless
  `ENOENT` at boot and falling back to default redaction rules.

## Data preservation

There's no migration tooling between beta versions. If the volume schema
changes between releases, the upgrade path is: back up the conversations
database, wipe, and restore conversation exports manually. Stable schema
starts at `0.3`.

## Reporting bugs

Open an issue on
[GitHub](https://github.com/legitm0nkey/bonobo-terminal/issues) with repro
steps, expected versus actual behavior, a browser console log if it's
UI-related, and the output of:

```sh
docker compose ps
docker compose logs bonobo-terminal | tail -200
```
