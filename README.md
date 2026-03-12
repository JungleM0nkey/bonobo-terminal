# Bonobo Terminal

AI-powered terminal combining a chat interface with a full terminal emulator. Uses local LLMs (Qwen3.5 via ik_llama.cpp) with native tool calling, SSH management, web scraping, smart context trimming, and a live knowledge map visualization.

## Architecture

```
Browser (React 19 + Mantine 8 + xterm.js + React Flow)
  |
  |-- HTTP /api/*  --> Hono server (chat, conversations, models, MCP, SSH, system)
  |-- WS /ws/terminal/:id --> PTY manager (shell I/O)
  |-- WS /ws/approval/:id --> Tool approval flow
  |
  v
ik_llama.cpp (OpenAI-compatible API on :8080, router mode)
  |
  v
melmbox (192.168.30.50) -- Ollama embeddings + summarizer, MindBase, Airis MCP Gateway
```

**Backend:** Bun + Hono + TypeScript
**Frontend:** React 19 + Mantine 8 + Vite 6 + Zustand + Dexie + xterm.js + React Flow
**LLM:** ik_llama.cpp with Qwen3.5 (local, OpenAI-compatible, native tool calling)
**Remote LLMs:** Synthetic API (Qwen3.5-397B MoE, Qwen3-Coder 480B, DeepSeek-V3.2, Kimi-K2.5, GLM-4.7 Flash)

## Prerequisites

- [Bun](https://bun.sh) 1.3.5+
- [ik_llama.cpp](https://github.com/nicholasgasior/ik_llama.cpp) build 4257+ running on localhost:8080
- Linux (bubblewrap sandbox requires Linux namespaces)

**Optional:**
- `bubblewrap` (`bwrap`) -- sandboxed command execution
- `ripgrep` (`rg`) -- code search
- `fd` -- file finder
- `ctags` -- symbol listing / repomap
- `ast-grep` (`sg`) -- structural code search
- `agent-browser` -- CLI browser automation
- MindBase -- semantic memory (melmbox)
- Meilisearch -- web content search index (melmbox)
- Crawl4AI -- web scraping MCP server (melmbox)
- Ollama -- embeddings + summarizer models (melmbox)

## Quick Start

```bash
# Clone and install
cd bonobo-terminal
bun install

# Configure (optional -- defaults work for local dev)
cp server/.env.example server/.env
# Edit server/.env as needed

# Start ik_llama.cpp (separate terminal, or let llamaManager handle it)
# ~/ik_llama.cpp/build/bin/llama-server --models-preset /tmp/ta-presets.ini --models-max 2 --port 8080

# Start both server and frontend
bun run dev
```

The frontend runs on http://localhost:5173, the backend on http://localhost:3000. Vite proxies `/api` and `/ws` to the backend.

### Auth Token

On first start, the server generates a random auth token and saves it to `server/.auth-token`. The token is printed to the console. Paste it into the Settings drawer in the UI.

To use a fixed token, set `TA_AUTH_TOKEN` in your `.env`.

## Development

```bash
# Server only (hot-reload)
bun run dev:server

# Frontend only (Vite HMR)
bun run dev:client

# Run server tests (287 tests across 18 files)
cd server && bun test

# Type check
cd server && bun run typecheck
cd src && bun run typecheck

# Benchmarks
cd server && bun run bench                # streaming benchmark
cd server && bun run bench:compare        # compare benchmark results
```

## Project Structure

```
bonobo-terminal/
  package.json          # Workspace root (server + src)
  server/               # Backend (Bun + Hono)
    src/
      index.ts          # Entry point (Bun.serve + WS + Hono)
      routes/           # HTTP API routes
        chat.ts         # POST /api/chat, POST /api/chat/upload
        conversations.ts # CRUD /api/conversations
        models.ts       # GET /api/models (proxy to LLM)
        mcp.ts          # MCP server management
        ssh.ts          # SSH connections, tunnels, hosts
        system.ts       # System info, knowledge map, services health
        llama.ts        # LLM process management (start/stop/swap presets)
      services/         # Core services
        auth.ts         # Bearer token auth
        llamaManager.ts # ik_llama.cpp process manager (spawn, health, router mode)
        llmService.ts   # LLM API client (local + remote)
        streamInterceptor.ts # SSE parser + tool call detection
        toolRouter.ts   # Dynamic tool selection + risk tiers + MCP routing
        toolExecutor.ts # Tool dispatch + approval flow
        systemPrompt.ts # Dynamic system prompt builder (native vs XML tools)
        sessionState.ts # Per-conversation state tracking
        contextManager.ts # Token estimation, smart/basic message trimming
        embeddingService.ts # Ollama embedding client (melmbox), LRU cache
        summarizerService.ts # Conversation summarizer (Qwen3 8B on melmbox)
        ptyManager.ts   # Terminal PTY management
        sandbox.ts      # Bubblewrap command sandbox
        sshManager.ts   # SSH connection pool + SFTP + tunnels
        mcpClient.ts    # MCP protocol client (SSE + stdio transports)
        memoryService.ts # MindBase semantic memory client
        searchService.ts # Meilisearch client
        repomapService.ts # Code structure map (ctags)
        browserService.ts # agent-browser CLI wrapper
        conversationArchiver.ts # Archive conversations to MindBase
        sshDetector.ts  # SSH session detection in scrollback
        sshConfigParser.ts # ~/.ssh/config parser
        distroDetector.ts # Linux distro detection
        osc133Parser.ts # Shell integration parser
        sudoCache.ts    # Sudo password caching
      tools/            # Tool implementations (22+ tools)
        execCommand.ts, readFile.ts, writeFile.ts, readTerminal.ts,
        getWorkingDirectory.ts, searchCode.ts, findFiles.ts,
        listSymbols.ts, searchCodeStructural.ts, saveMemory.ts,
        searchMemory.ts, searchWebIndex.ts, webScrape.ts,
        webSearch.ts, webCrawl.ts, browseWeb.ts, discoverTools.ts,
        sshConnect.ts, sshRun.ts, sshReadFile.ts, sshWriteFile.ts,
        sshTunnel.ts, sshDisconnect.ts, sshListConnections.ts
      ws/               # WebSocket handlers
        terminalHandler.ts  # Terminal I/O bridge
        approvalHandler.ts  # Tool approval protocol
      types/index.ts    # Shared TypeScript types
      config/
        modelPresets.ts # Model preset definitions (local + remote)
  src/                  # Frontend (React + Vite)
    src/
      components/
        layout/         # AppLayout, ChatPanel, RightPanel, StatusBar
        chat/           # ChatInput, ChatMessages, ChatMessage, StreamingMarkdown, etc.
        terminal/       # Terminal (xterm.js), DistroWatermark
        settings/       # SettingsDrawer, ModelSelector, McpServerSettings, LlamaManager
        knowledge-map/  # KnowledgeMapView (React Flow), KMapNode, knowledgeMapData
      hooks/            # useChat, useTerminal, useConversations, useToolApproval
      services/         # api, chatService, terminalService, storageService, exportService
      stores/           # Zustand store (4 slices)
  docs/                 # Project documentation
    MCP-INTEGRATION.md  # MCP protocol integration guide
    ROADMAP-PRODUCTION.md # Production roadmap
    AUDIT-2026-03-10.md # Code audit report
  e2e/                  # End-to-end tests (Playwright)
```

## Model Presets

The backend manages ik_llama.cpp via `llamaManager` with preconfigured model presets. Router mode (`LLAMA_ROUTER_MODE=1`) allows hot-swapping models without restarting the server.

### Local Presets (GPU-resident on RTX 5070 Ti)

| Preset ID | Quantization | Speed | Notes |
|-----------|-------------|-------|-------|
| `qwen3.5-9b-q4km` | Q4_K_M | ~120 t/s | Fastest, speculative decoding |
| `qwen3.5-9b-q6k` | Q6_K | ~99 t/s | Balanced quality/speed |
| `qwen3.5-9b-q8` (default) | Q8_0 | ~83 t/s | Best 9B quality |

All local presets use: 131K context, flash attention, deepseek reasoning format, native tool calling, ngram-mod speculative decoding.

### Remote Presets (Synthetic API)

| Preset ID | Model | Context |
|-----------|-------|---------|
| `synthetic-qwen3.5-397b` | Qwen3.5-397B MoE | 256K |
| `synthetic-qwen3-coder-480b` | Qwen3-Coder 480B | 256K |
| `synthetic-deepseek-v3.2` | DeepSeek-V3.2 | 159K |
| `synthetic-kimi-k2.5` | Kimi-K2.5 | 256K |
| `synthetic-glm-4.7-flash` | GLM-4.7 Flash | 196K |

Remote presets bypass llamaManager entirely; requests go direct to the Synthetic API. Requires `SYNTHETIC_API_KEY` env var.

## Smart Context Trimming

When the conversation exceeds the token budget, the backend uses relevance-based trimming instead of dropping oldest messages first:

1. **Recency**: Last 4 message groups are always kept
2. **Relevance scoring**: Older messages are scored by cosine similarity (via embeddings from melmbox Ollama) against the current user query
3. **Smart drop**: Least-relevant messages are dropped first
4. **Optional summarization**: Dropped messages can be summarized (via Qwen3 8B on melmbox) and injected as context
5. **Graceful fallback**: Falls back to basic oldest-first trimming if melmbox is unreachable

## Knowledge Map

A live, interactive visualization of the system's knowledge sources and their status. Accessible via the "Knowledge" tab in the right panel.

- **React Flow** graph with custom glassmorphism nodes
- **Radial layout** with angular clustering to avoid edge crossings
- **Status indicators**: online (teal pulse), idle (blue), offline (gray)
- **Neighbor highlighting**: Hover a node to dim unconnected nodes and brighten adjacent edges
- **MiniMap** with status-colored nodes for orientation
- **Auto-refresh**: Polls `/api/system/knowledge-map` every 30 seconds
- **Lazy-loaded**: Only fetched when the Knowledge tab is active

Graph structure:
- Root: LLM model node (status from llamaManager)
- Ring 1: System Prompt, Context Manager, Tool System
- Ring 2: Sub-components (rules, session, repomap, SSH context, embeddings, summarizer, core tools, search, memory, web, browser, SSH tools, MCP servers)

## API Reference

### HTTP Endpoints

All endpoints require `Authorization: Bearer <token>` except `/health`.

| Endpoint | Method | Description |
|----------|--------|-------------|
| `/health` | GET | Health check (no auth) |
| `/api/chat` | POST | Send message, receive SSE stream |
| `/api/chat/upload` | POST | Send message with image (multipart/form-data) |
| `/api/conversations` | GET | List conversations |
| `/api/conversations` | POST | Create conversation |
| `/api/conversations/:id` | DELETE | Delete conversation (archives to MindBase) |
| `/api/models` | GET | List available LLM models |
| `/api/mcp/servers` | GET/POST/DELETE | Manage MCP server connections |
| `/api/ssh/connections` | GET | List SSH connections |
| `/api/ssh/hosts` | GET | List SSH config hosts |
| `/api/ssh/tunnels` | GET/DELETE | Manage SSH tunnels |
| `/api/system/distro` | GET | Detect local Linux distribution |
| `/api/system/services` | GET | Health check for melmbox services (embedding, summarizer) |
| `/api/system/knowledge-map` | GET | Aggregated view of LLM, melmbox, and MCP status |
| `/api/llama/status` | GET | ik_llama.cpp process status |
| `/api/llama/start` | POST | Start/restart ik_llama.cpp with preset |
| `/api/llama/stop` | POST | Stop ik_llama.cpp |
| `/api/llama/presets` | GET | List available model presets |
| `/api/llama/swap` | POST | Hot-swap model preset (router mode) |

### WebSocket Channels

Append `?token=<token>` to the URL.

| Path | Purpose |
|------|---------|
| `/ws/terminal/:convId` | Terminal I/O (bidirectional text + resize events) |
| `/ws/approval/:convId` | Tool approval (request/approve/deny/result) |

### SSE Event Types

The `/api/chat` and `/api/chat/upload` endpoints return SSE streams with these event types:

```jsonc
{ "type": "tools", "names": ["exec_command", "read_file", ...] }  // Active tools
{ "type": "content", "content": "Hello..." }                       // Text delta
{ "type": "thinking", "content": "Let me analyze..." }             // Reasoning
{ "type": "tool_calls", "calls": [{ "id", "name", "arguments" }] } // Tool invocation
{ "type": "tool_result", "tool_call_id": "...", "result": {...} }   // Tool output
"[DONE]"                                                            // Stream end
```

## Configuration Reference

### Server

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | `3000` | Server port |
| `CORS_ORIGIN` | `http://localhost:5173` | Allowed CORS origin |
| `TA_AUTH_TOKEN` | (auto-generated) | Bearer auth token |
| `LLM_BASE_URL` | `http://localhost:8080` | ik_llama.cpp endpoint |

### LLM Process Management

| Variable | Default | Description |
|----------|---------|-------------|
| `LLAMA_BINARY` | `~/ik_llama.cpp/build/bin/llama-server` | Path to llama-server binary |
| `LLAMA_MODEL` | `~/models/Qwen3.5-9B-Q8_0.gguf` | Default model file |
| `LLAMA_ROUTER_MODE` | `false` | Enable router mode for hot-swap (`1` or `true`) |
| `LLAMA_EXTRA_ARGS` | (none) | Override preset args with custom CLI flags |

### Smart Context (melmbox)

| Variable | Default | Description |
|----------|---------|-------------|
| `EMBEDDING_BASE_URL` | `http://192.168.30.50:11434` | Ollama endpoint for embeddings |
| `EMBEDDING_MODEL` | `qwen3-embedding:0.6b` | Embedding model (1024-dim vectors) |
| `EMBEDDING_TIMEOUT_MS` | `5000` | Embedding request timeout |
| `SUMMARIZER_BASE_URL` | `http://192.168.30.50:11434` | Ollama endpoint for summarizer |
| `SUMMARIZER_MODEL` | `qwen3:8b-q4_K_M` | Summarizer model |
| `SUMMARIZER_TIMEOUT_MS` | `5000` | Summarizer request timeout |

### External Services

| Variable | Default | Description |
|----------|---------|-------------|
| `MINDBASE_URL` | `http://192.168.30.50:18003` | MindBase semantic memory |
| `MINDBASE_TIMEOUT_MS` | `5000` | MindBase request timeout |
| `MEILISEARCH_URL` | `http://192.168.30.50:7700` | Meilisearch endpoint |
| `MEILISEARCH_KEY` | (empty) | Meilisearch API key |
| `MEILISEARCH_TIMEOUT_MS` | `5000` | Meilisearch request timeout |
| `AIRIS_MCP_URL` | `http://192.168.30.50:9400/sse` | Airis MCP Gateway SSE endpoint |
| `CRAWL4AI_MCP_URL` | `http://192.168.30.50:11235/mcp/sse` | Crawl4AI MCP endpoint |
| `SYNTHETIC_API_KEY` | (none) | API key for Synthetic remote presets |

## Tool Risk Tiers

Tools are categorized by risk level. Higher tiers require explicit user approval via the WebSocket approval channel.

| Tier | Approval | Examples |
|------|----------|---------|
| `read` | Auto-approved | read_file, search_code, find_files, get_working_directory |
| `write` | Requires approval | write_file, save_memory |
| `execute` | Requires approval | exec_command, ssh_connect, ssh_run, airis-exec |
| `destructive` | Requires approval + warning | exec_command with `rm -rf`, `DROP TABLE`, `git push --force` |

## Security

- All API/WS requests require bearer token authentication
- Commands run in a bubblewrap sandbox (read-only filesystem, writable CWD only, no network)
- File read/write restricted to conversation working directory (path traversal blocked)
- PTY processes get minimal environment (no server secrets)
- SSH tunnels restricted to localhost (127.0.0.1)
- Sensitive tool arguments (passwords, keys) redacted in approval UI
- Graceful shutdown cleans up PTY, SSH, and MCP connections
- Summarizer prompt uses `<transcript>` tags to prevent injection from conversation content

## Testing

- **Unit tests**: 287 tests across 18 files (`cd server && bun test`)
- **E2E tests**: Playwright (`bun run test:e2e`)
- **Benchmarks**: Streaming performance (`cd server && bun run bench`)

## Known Issues

- **Speculative decoding + native tool calling**: ik_llama.cpp crashes with `--spec-type ngram-mod` when native tool calling is active. Spec decoding should be disabled when tools are in use.
- **Pre-existing type errors**: Minor type issues in `index.ts` and `streamInterceptor.ts` (pre-existing, non-blocking).

## License

Private -- not for redistribution.
