# Bonobo Terminal — Beta Getting Started

This is the private beta. Expect rough edges. Bug reports very welcome.

## What you're installing

The `docker compose up` bundle ships four containers on a private network:

| Container | Image | Purpose |
|---|---|---|
| `bonobo-app` | `legitm0nkey/bonobo-app:0.1.0-beta` (Docker Hub) | API + UI on port 3000 (Hono serves the built React frontend directly). |
| `qdrant` | `qdrant/qdrant:v1.12.4` | Vector store for semantic memory (port 6333, internal). |
| `meilisearch` | `getmeili/meilisearch:v1.11` | Keyword search for conversations + memory (port 7700, internal). |
| `crawl4ai` | `unclecode/crawl4ai:0.8.6` | Headless-browser web scraping backend used by the `web_scrape` tool. |

What's **not** in the bundle:
- A local LLM. You bring chat capability via a remote provider key (Synthetic / Anthropic / DeepInfra / MiniMax) or by running Ollama on your host.
- ComfyUI / video generation / MeTube.
- A GPU runtime — the image is CPU-only.
- SmolVM/libkrun sandbox. `bwrap` inside Docker often fails (kernel disallows unprivileged user namespaces), in which case tool execution runs unconfined — see [known-issues.md](known-issues.md#sandbox).

## Step 1 — Install Docker

Skip if you already have it.

**Ubuntu/Debian:**
```sh
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER && newgrp docker
```

**macOS:** Docker Desktop from docker.com.

**Verify:** `docker version` shows 24+ and `docker info` says daemon is running.

## Step 2 — Clone + configure

```sh
git clone <repo-url> && cd bonobo-terminal
cp .env.example .env
```

Edit `.env`. Minimum:
- `HF_TOKEN` — Hugging Face read token. Get one at https://huggingface.co/settings/tokens.
- **One** of `SYNTHETIC_API_KEY` / `ANTHROPIC_API_KEY` / `DEEPINFRA_API_KEY` / `MINIMAX_API_KEY`. The bundle has no local LLM; you need a remote provider OR a host-side Ollama (step 5).
- `MEILI_MASTER_KEY` — **must be at least 16 bytes**. The default placeholder is 24 bytes and works for testing, but change it before doing anything real: `openssl rand -hex 32`.

## Step 3 — Boot the stack

```sh
docker compose up -d
docker compose ps        # all 4 should be (healthy) in ~60s
```

If `bonobo-app` is restarting, check the logs: `docker compose logs bonobo-app | tail -50`.

Grab your one-time auth token (the entrypoint logs it once when first generated; the next line is the value):
```sh
docker compose logs bonobo-app | grep "auth token"
```

The token persists in the `bonobo-data` volume; you only need to paste it the first time.

## Step 4 — Onboarding

Open http://localhost:3000. Paste your token when prompted. Walk through:

- **Welcome** — name your install.
- **Auth** — re-confirm the token at the API boundary.
- **Discover** — the bundled qdrant / meilisearch / crawl4ai are already discovered + pre-bound. If you set `OLLAMA_HOST_BRIDGE=1` in `.env`, an `ollama_host` entry pointing at the host's Ollama also appears.
- **Bind** — pre-filled. Click through.
- **Models** — pick a remote provider preset. If you didn't paste a key in `.env`, paste it here under Settings → Provider Keys after onboarding.
- **Done** — go to chat.

## Step 5 — (Optional) Run Ollama on the host

The bundle ships **without** Ollama. If you want semantic memory (embeddings) and the local context summarizer, install Ollama on your host (not inside Docker):

```sh
# 1. Install Ollama
curl https://ollama.com/install.sh | sh

# 2. Pull the small embedding model used by Bonobo's memory subsystem
ollama pull granite-embedding:30m       # ~60 MB

# 3. Pull a small model for the local context summarizer (low-latency, runs CPU-only)
ollama pull qwen3:1.7b                  # ~1.1 GB

# 4. Verify
curl http://localhost:11434/api/tags
```

Then in `.env`, set:
```
OLLAMA_HOST_BRIDGE=1
```

Restart the bonobo-app container:
```sh
docker compose restart bonobo-app
```

The container will discover `host.docker.internal:11434` (the host's Ollama). The capability bindings for `embed`, `summarize`, and `summarize.fast` are auto-seeded by the entrypoint when `OLLAMA_HOST_BRIDGE=1`. If you'd rather bind them by hand, untoggle the env var and use Settings → Capabilities.

The yellow "Memory disabled" banner at the top of Settings → Diagnostics goes away once Ollama is bound.

## Where your data lives

Everything in Docker named volumes:

```sh
docker volume ls | grep bonobo
# bonobo-terminal_bonobo-data            — auth token, hosts.json, bindings, downloads, conversations DB
# bonobo-terminal_bonobo-conversations   — conversation history (mounted on top of bonobo-data)
# bonobo-terminal_qdrant-data            — embeddings
# bonobo-terminal_meili-data             — search indexes
```

Back up a volume:
```sh
docker run --rm -v bonobo-terminal_bonobo-data:/src -v $PWD:/dst alpine \
  tar czf /dst/bonobo-data.tgz -C /src .
```

## Updating

```sh
git pull
docker compose pull              # pulls new bonobo-app + dep images
docker compose up -d
```

No schema migrations are promised across beta versions yet. If you hit a backwards-incompatible change, the upgrade path is "back up your data volume, wipe, restore conversation exports manually." Stable schema starts at 0.3.

## Getting help

Bug reports: <issue-tracker-url>. Please include:
- `docker compose ps` output
- `docker compose logs bonobo-app | tail -200`
- The repro steps
- What you expected vs. what happened

For broader caveats and limitations, see [known-issues.md](known-issues.md).
