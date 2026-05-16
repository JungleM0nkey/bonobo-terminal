# Bonobo Terminal

Self-hosted AI development agent. Combines a chat UI with sandboxed
shell tools, file read/write, semantic memory, web scraping, SSH
tooling, and a 3D memory-graph view of the conversation.

Runs locally. The LLM is not bundled; you supply one via a remote API
key (Anthropic, Synthetic, DeepInfra, MiniMax) or a host-side Ollama
install.

Version 0.1.0-beta. Limitations documented in
[docs/beta/known-issues.md](docs/beta/known-issues.md).

## Quickstart

Requirements: Linux/macOS host with Docker 24+ and ~5 GB free disk.

```sh
git clone https://github.com/JungleM0nkey/bonobo-terminal.git && cd bonobo-terminal
cp .env.example .env                                # fill HF_TOKEN, one provider key, MEILI_MASTER_KEY
docker compose up -d                                # pulls 4 images, no build required
docker compose ps                                   # all 4 should be (healthy) in ~60s
docker compose logs bonobo-app | grep "auth token"  # next line is your one-time auth token
open http://localhost:3000
```

The onboarding wizard covers the remaining configuration. Full guide:
[docs/beta/getting-started.md](docs/beta/getting-started.md).

## LLM setup

The bundle has no model. Pick one:

- **Remote provider** — set at least one of `SYNTHETIC_API_KEY`,
  `ANTHROPIC_API_KEY`, `DEEPINFRA_API_KEY`, `MINIMAX_API_KEY` in `.env`.
  Onboarding lets you pick a preset.
- **Host Ollama** — `curl https://ollama.com/install.sh | sh` on the
  host, set `OLLAMA_HOST_BRIDGE=1` in `.env`, restart the container.
  The entrypoint auto-binds embeddings + summarizer to your local
  Ollama instance.
- **Local llama-server** — point Settings → Models → Local llama-server
  URL at your own `ik_llama.cpp` / `llama.cpp` build. Required for fast
  GPU inference (the bundle image is CPU-only).

## What's in the bundle

`docker compose up -d` runs four containers:

| Service | What it does |
|---|---|
| `bonobo-app` ([Docker Hub](https://hub.docker.com/r/legitm0nkey/bonobo-app)) | Hono backend + React frontend on port 3000 |
| `qdrant` | Vector store for semantic memory |
| `meilisearch` | Keyword search for conversations + memory |
| `crawl4ai` | Headless-browser web scraping backend |

What's NOT bundled: a local LLM (see above), ComfyUI / video generation,
MeTube / yt-dlp, SearXNG.

## Develop from source

To modify the code rather than run the published image, you'll need
Bun 1.3+ and Linux (for the bubblewrap sandbox).

```sh
bun install
bun run dev          # frontend HMR + backend, both processes
bun run dev:hot      # + backend auto-restart on edits
```

Frontend runs on `http://localhost:5173`; backend API on
`http://localhost:3000`. Vite proxies `/api` and `/ws` to the backend.

Module layout, conventions, and design notes are in
[`CLAUDE.md`](CLAUDE.md).

## License

[MIT](LICENSE).
