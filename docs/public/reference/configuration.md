---
id: public.reference.configuration
title: Configuration
summary: Configuration files and environment variables.
description: Configuration files and environment variables.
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
public_path: /docs/reference/configuration/
source_paths:
  - server/.env.example
  - server/data/limits.json
  - server/src/config/limits.ts
reviewed_at: 2026-07-10
reviewed_by: legitm0nkey
review_after_days: 90
critical: true
nav:
  section: reference
  order: 10
---

Bonobo Terminal is configured almost entirely through one file: `.env`, read
by `docker-compose.yml` via `env_file`. Copy the repo's
[`.env.example`](https://github.com/legitm0nkey/bonobo-terminal/blob/main/.env.example)
to `.env` and fill in what you need before running the bundle:

```sh
cp .env.example .env
```

See [Installation](/docs/getting-started/installation/) for the full
walkthrough.

## Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `HF_TOKEN` | — | Hugging Face read token, used for model browsing and installation. |
| `SYNTHETIC_API_KEY` | — | Synthetic provider key (flat-rate subscription). |
| `ANTHROPIC_API_KEY` | — | Anthropic provider key (pay-per-token). |
| `DEEPINFRA_API_KEY` | — | DeepInfra provider key (pay-per-token, open-source catalog). |
| `MINIMAX_API_KEY` | — | MiniMax provider key (pay-per-token). |
| `MEILI_MASTER_KEY` | `bonobo-dev-key-change-me` | Meilisearch master key; must be at least 16 bytes. Change it before any real use. |
| `OLLAMA_HOST_BRIDGE` | `0` | Set to `1` to have the entrypoint bind memory/summarizer capabilities to an Ollama instance running on the host. |
| `ANTHROPIC_DISABLE_CACHING` | unset | Set to `1` to disable Anthropic prompt caching (on by default). |
| `BONOBO_MAX_ROUNDS_CEILING` | `16` | Maximum tool-call rounds per chat turn; can be raised up to a hard cap of `30`. |
| `SANDBOX_BACKEND` | `bwrap` | Sandbox backend for the `run_code` tool. Falls back to an unconfined mode, with a warning, if the kernel disallows unprivileged user namespaces. |

At least one provider key is required to send a first chat message, unless
`OLLAMA_HOST_BRIDGE` is enabled with Ollama installed on the host.

## docker-compose.yml

The bundle is four services on one bridge network: `bonobo-terminal` (the
Hono server, serving both the API and the built SPA on port `3000`),
`qdrant` (v1.12.4), `meilisearch` (v1.11), and `crawl4ai` (0.8.6). The main
container depends on health checks from the other three before starting.

Data persists in two named volumes, `bonobo-data` and
`bonobo-conversations`, plus a bind mount of the host's
`~/.cache/huggingface`.

## Server-side path overrides

A few filesystem locations can be overridden with environment variables read
directly by the server (`server/src/config/paths.ts`), independent of the
`.env` bundle file:

| Variable | Default | Purpose |
| --- | --- | --- |
| `MODELS_DIR` | `$HOME/models` | Where installed GGUF models live. |
| `SCREENSHOT_DIR` | `~/Screenshots` | Where screenshots are saved. |
| `DOWNLOAD_DIR` | `~/Downloads` | Where downloads land. |
| `BONOBO_RESOURCE_DIR` | — | Repoints the server's own resource root; used by the Tauri-packaged desktop build. |

When one of these env vars is set it takes precedence over any value
configured later from the UI.
