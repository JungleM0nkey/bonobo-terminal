# Bonobo Terminal

AI-powered terminal combining a chat interface with a full terminal emulator. Uses local LLMs (Qwen3.5 via ik_llama.cpp) with native tool calling, SSH management, web scraping, smart context trimming, and a live knowledge map visualization.

## Run the private beta

Requirements: Linux/macOS host with Docker 24+ and ~5 GB free disk.

```sh
git clone <repo-url> && cd bonobo-terminal
cp .env.example .env                                # then edit: HF_TOKEN, one provider key, MEILI_MASTER_KEY
docker compose up -d                                # pulls legitm0nkey/bonobo-app + 3 service images
docker compose ps                                   # all 4 should be (healthy) in ~60s
docker compose logs bonobo-app | grep "auth token"  # grab your one-time auth token (next line after match)
open http://localhost:3000                          # UI + API are both on 3000
```

No build required — the bundle image is published on Docker Hub
(`legitm0nkey/bonobo-app:0.1.0-beta`).

The onboarding wizard handles the rest. For chat you need at least one of: a
remote API key in `.env`, or Ollama running on your host
(`curl https://ollama.com/install.sh | sh` + `ollama pull qwen2.5:7b`).

- Full beta guide: [docs/beta/getting-started.md](docs/beta/getting-started.md)
- What doesn't work yet: [docs/beta/known-issues.md](docs/beta/known-issues.md)

## Developing on Bonobo

The rest of this document covers source-mode development (running the backend
+ frontend from `bun run dev`, no Docker).

## Architecture

```
Browser (React 19 + Mantine 8 + xterm.js + React Flow + react-force-graph-3d)
  |
  |-- HTTP /api/*  --> Hono server (chat, conversations, models, MCP, SSH, screenshots, system)
  |-- WS /ws/terminal/:id --> PTY manager (shell I/O)
  |-- WS /ws/approval/:id --> Tool approval flow
  |
  v
ik_llama.cpp (OpenAI-compatible API on :8080, router mode)
  |
  v
melmbox (192.168.30.50) -- Ollama embeddings + summarizer, Qdrant, Airis MCP Gateway
raidbox (192.168.20.2) -- SearXNG internet search (MCP)
```

**Backend:** Bun + Hono + TypeScript
**Frontend:** React 19 + Mantine 8 + Vite 6 + Zustand + Dexie + xterm.js + React Flow + react-force-graph-3d
**LLM:** ik_llama.cpp with Qwen3.5 (local, OpenAI-compatible, native tool calling)
**Remote LLMs:** Synthetic API (Qwen3.5-397B MoE, Qwen3-Coder 480B, DeepSeek-V3.2, Kimi-K2.5, GLM-5.1)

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
- Qdrant -- semantic memory (melmbox)
- Meilisearch -- web content search index (melmbox)
- Crawl4AI -- web scraping MCP server (melmbox)
- Ollama -- embeddings + summarizer models (melmbox)
- SearXNG -- internet search / URL discovery (raidbox, MCP)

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

# Run server tests (336 tests across 21 files)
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
        synthetic.ts    # Synthetic API status and quota endpoint
        screenshots.ts  # Screenshot save/list/thumb/delete
        downloads.ts    # Download manager endpoints
      services/         # Core services
        auth.ts         # Bearer token auth
        chatOrchestrator.ts # Shared streaming + tool-calling loop for chat routes
        llamaManager.ts # ik_llama.cpp process manager (spawn, health, router mode)
        llmService.ts   # LLM API client (local + remote)
        streamInterceptor.ts # SSE parser + tool call detection
        toolRouter.ts   # Dynamic tool selection + risk tiers + MCP routing
        toolExecutor.ts # Tool dispatch + approval flow
        commandRisk.ts  # Command risk assessment (safe patterns, destructive detection)
        systemPrompt.ts # Dynamic system prompt builder (native vs XML tools)
        sessionState.ts # Per-conversation state tracking
        contextManager.ts # Token estimation, smart/basic message trimming
        embeddingService.ts # Ollama embedding client (melmbox), LRU cache
        summarizerService.ts # Conversation summarizer (Qwen3 8B on melmbox)
        toolResultStore.ts # FTS5-backed SQLite index for tool results
        screenshotManager.ts # Screenshot capture and storage
        ptyManager.ts   # Terminal PTY management
        sandbox.ts      # Bubblewrap command sandbox
        sshManager.ts   # SSH connection pool + SFTP + tunnels
        mcpClient.ts    # MCP protocol client (SSE + stdio transports)
        memoryService.ts # Qdrant semantic memory client
        searchService.ts # Meilisearch client
        repomapService.ts # Code structure map (ctags)
        browserService.ts # agent-browser CLI wrapper
        conversationArchiver.ts # Archive conversations to Qdrant
        downloadManager.ts # File download manager (aria2/curl)
        sshDetector.ts  # SSH session detection in scrollback
        sshConfigParser.ts # ~/.ssh/config parser
        distroDetector.ts # Linux distro detection
        osc133Parser.ts # Shell integration parser
        sudoCache.ts    # Sudo password caching
      tools/            # Tool implementations (27 tools)
        execCommand.ts, batchCommands.ts, readFile.ts, writeFile.ts,
        readTerminal.ts, searchCode.ts,
        findFiles.ts, listSymbols.ts, searchCodeStructural.ts,
        saveMemory.ts, searchMemory.ts, searchWebIndex.ts,
        webScrape.ts, webSearch.ts, webCrawl.ts, browseWeb.ts,
        internetSearch.ts, searchToolResults.ts, downloadFile.ts,
        discoverTools.ts, sshConnect.ts, sshRun.ts, sshReadFile.ts,
        sshWriteFile.ts, sshTunnel.ts, sshDisconnect.ts,
        sshListConnections.ts
      ws/               # WebSocket handlers
        terminalHandler.ts  # Terminal I/O bridge
        approvalHandler.ts  # Tool approval protocol
      types/index.ts    # Shared TypeScript types
      config/
        modelPresets.ts   # Model preset definitions (local + remote)
        toolDefinitions.ts # Centralized tool definitions and categories
      utils/
        errorMessage.ts # Error message extraction utility
  src/                  # Frontend (React + Vite)
    src/
      components/
        layout/         # AppLayout, ChatPanel, RightPanel, TerminalPanel, StatusBar
        chat/           # ChatInput, ChatMessages, ChatMessage, StreamingMarkdown, etc.
          tool-results/ # Typed renderers: CommandResult, FileContentResult, SearchResult, etc.
          shared/       # PathChip, CopyIconButton, fileTypeUtils
        terminal/       # Terminal (xterm.js), DistroWatermark, distroIcons
        settings/       # SettingsDrawer, ModelPanel, McpServerSettings, SshSettings, shared
        knowledge-map/  # KnowledgeMapView (React Flow), KMapNode, knowledgeMapData
        memory-graph/   # MemoryGraphView (react-force-graph-3d), memoryGraphData
        screenshots/    # ScreenshotsView, ScreenshotItem
        downloads/      # DownloadsView, DownloadItem, AddDownloadModal
      hooks/            # useChat, useTerminal, useConversations, useToolApproval, useScreenshots, useDownloads
      services/         # api, chatService, terminalService, storageService, exportService, screenshotService, downloadService, slashCommands
      stores/           # Zustand store (4 slices)
      utils/            # content, fileValidation, groupToolCalls, sourceExtractor
  docs/                 # Project documentation
    api/                # REST + SSE API reference (per-domain)
    reference/          # Operator/dev reference (sandbox, MCP, viewer, 3D graph, downloads)
    research/           # Research reports and design explorations
    roadmaps/           # Active plans, specs, and roadmaps
    archive/            # Resolved/superseded docs (regression reports, old plans)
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
| `qwen3.5-9b-uncensored-q8` | Q8_0 | ~83 t/s | Uncensored variant (0/465 refusals) |

All local presets use: 131K context, flash attention, deepseek reasoning format, native tool calling, ngram-mod speculative decoding.

### Remote Presets (Synthetic API)

| Preset ID | Model | Context |
|-----------|-------|---------|
| `synthetic-qwen3.5-397b` | Qwen3.5-397B MoE | 256K |
| `synthetic-qwen3-coder-480b` | Qwen3-Coder 480B | 256K |
| `synthetic-deepseek-v3.2` | DeepSeek-V3.2 | 159K |
| `synthetic-kimi-k2.5` | Kimi-K2.5 | 256K |
| `synthetic-glm-5.1` | GLM-5.1 754B MoE | 200K |

Remote presets bypass llamaManager entirely; requests go direct to the Synthetic API. Requires `SYNTHETIC_API_KEY` env var.

## Smart Context Trimming

When the conversation exceeds the token budget, the backend uses relevance-based trimming instead of dropping oldest messages first:

1. **Recency**: Last 4 message groups are always kept
2. **Relevance scoring**: Older messages are scored by cosine similarity (via embeddings from melmbox Ollama) against the current user query
3. **Smart drop**: Least-relevant messages are dropped first
4. **Optional summarization**: Dropped messages can be summarized (via Qwen3 8B on melmbox) and injected as context
5. **Graceful fallback**: Falls back to basic oldest-first trimming if melmbox is unreachable

## Message Actions

Each message (user and assistant) has a footer bar at the bottom-right with action buttons. The footer is hidden during streaming and appears once the response is complete. Buttons are rendered at 50% opacity by default and brighten to full on hover. They are excluded from screenshot captures via `data-screenshot-hide`.

| Button | Scope | Description |
|--------|-------|-------------|
| **Copy** | All messages with text | Copies the message text to clipboard (Mantine `CopyButton`) |
| **Save as Markdown** | All messages with text | Downloads the single message as a `.md` file via `exportMessageAsMarkdown()` |
| **Regenerate** | Last assistant message only | Re-sends the previous user prompt to get a new response |

### Save as Markdown

The per-message export (`exportService.ts:exportMessageAsMarkdown`) produces a minimal markdown file:

```markdown
# Assistant

*3/12/2026, 4:30:00 PM*

The response content here...
```

Filename format: `assistant-2026-03-12.md` or `you-2026-03-12.md`. This is separate from the per-conversation export (sidebar menu), which exports the full conversation history.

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

## 3D Memory Graph

An interactive 3D force-directed graph showing everything the model can "see" in a conversation. Accessible via the "Memory" tab in the right panel.

- **react-force-graph-3d** (Three.js) — interactive 3D visualization with orbit controls
- **Node types**: System prompt (purple), User messages (blue), Assistant responses (teal), Tool calls (green), Qdrant memories (cyan)
- **Node sizing**: Proportional to `sqrt(tokens)` — larger nodes = more tokens consumed
- **Kept vs trimmed**: Solid nodes are kept in context; transparent nodes would be dropped by smart trimming
- **Similarity links**: Amber edges between semantically similar message groups (cosine > 0.6 threshold)
- **Memory connections**: Cyan edges linking Qdrant memories to related conversation nodes
- **Sequence links**: Thin chronological links connecting messages in order
- **Relevance scoring**: Per-node cosine similarity to the current user query (via melmbox embeddings)
- **Click-to-scroll**: Clicking a conversation node scrolls the chat panel to that message (with highlight animation)
- **Detail panel**: Click a node to see full content, token count, relevance bar, and kept/trimmed status
- **Stats overlay**: Context budget (tokens used/total), messages kept/total, embedding/Qdrant service status
- **Collapsible legend**: Node and link type reference
- **Lazy-loaded**: Three.js bundle isolated in `vendor-three` chunk (~1.3 MB, 362 KB gzip), loaded only when Memory tab is opened
- **Debounced refresh**: Re-fetches on message changes (600ms debounce) and after assistant responses complete

### API: `POST /api/system/memory-graph`

| Field | Type | Description |
|-------|------|-------------|
| `history` | `ChatMessage[]` | Conversation messages from frontend store |
| `currentMessage` | `string?` | Latest user message for relevance scoring |
| `contextSize` | `number?` | Context window size (defaults to active preset) |

Returns `{ nodes, links, stats }` — see [`docs/reference/3d-graph.md`](docs/reference/3d-graph.md) for the rendering library reference.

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
| `/api/conversations/:id` | DELETE | Delete conversation (archives to Qdrant) |
| `/api/models` | GET | List available LLM models |
| `/api/mcp/servers` | GET/POST/DELETE | Manage MCP server connections |
| `/api/ssh/connections` | GET | List SSH connections |
| `/api/ssh/hosts` | GET | List SSH config hosts |
| `/api/ssh/tunnels` | GET/DELETE | Manage SSH tunnels |
| `/api/system/distro` | GET | Detect local Linux distribution |
| `/api/system/services` | GET | Health check for melmbox services (embedding, summarizer) |
| `/api/system/knowledge-map` | GET | Aggregated view of LLM, melmbox, and MCP status |
| `/api/system/memory-graph` | POST | 3D memory graph data (nodes, links, stats) |
| `/api/llama/status` | GET | ik_llama.cpp process status |
| `/api/llama/start` | POST | Start/restart ik_llama.cpp with preset |
| `/api/llama/stop` | POST | Stop ik_llama.cpp |
| `/api/llama/presets` | GET | List available model presets |
| `/api/llama/swap` | POST | Hot-swap model preset (router mode) |
| `/api/synthetic/status` | GET | Synthetic API quota and status |
| `/api/screenshots` | POST | Save screenshot (PNG) |
| `/api/screenshots` | GET | List all screenshots |
| `/api/screenshots/:id/thumb` | GET | Get screenshot thumbnail (inline PNG) |
| `/api/screenshots/:id` | DELETE | Delete screenshot |
| `/api/downloads` | GET/POST/DELETE | Manage file downloads |
| `/api/install-runs` | GET | List active + recent install pipeline runs |
| `/api/install-runs/:id` | GET | Fetch a single install run snapshot |
| `/api/install-runs/:id/sse` | GET | Subscribe to live phase/progress events |
| `/api/install-runs/:id/cancel` | POST | Cancel an active install run |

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
| `EMBEDDING_MODEL` | `argus-ai/pplx-embed-v1-0.6b:q8_0` | Embedding model (1024-dim vectors) |
| `EMBEDDING_TIMEOUT_MS` | `5000` | Embedding request timeout |
| `SUMMARIZER_BASE_URL` | `http://192.168.30.50:11434` | Ollama endpoint for summarizer |
| `SUMMARIZER_MODEL` | `qwen3:8b-q4_K_M` | Summarizer model |
| `SUMMARIZER_TIMEOUT_MS` | `5000` | Summarizer request timeout |

### External Services

| Variable | Default | Description |
|----------|---------|-------------|
| `QDRANT_URL` | `http://192.168.30.50:6333` | Qdrant vector database |
| `QDRANT_COLLECTION` | `memories` | Qdrant collection name |
| `MEILISEARCH_URL` | `http://192.168.30.50:7700` | Meilisearch endpoint |
| `MEILISEARCH_KEY` | (empty) | Meilisearch API key |
| `MEILISEARCH_TIMEOUT_MS` | `5000` | Meilisearch request timeout |
| `AIRIS_MCP_URL` | `http://192.168.30.50:9400/sse` | Airis MCP Gateway SSE endpoint |
| `CRAWL4AI_MCP_URL` | `http://192.168.30.50:11235/mcp/sse` | Crawl4AI MCP endpoint |
| `SEARXNG_MCP_URL` | `http://192.168.20.2:3000/mcp` | SearXNG internet search MCP (raidbox) |
| `SYNTHETIC_API_KEY` | (none) | API key for Synthetic remote presets |

## Tool System

### Dynamic Tool Loading

Tools are loaded dynamically based on keyword triggers in the user's message. This keeps the tool count low (max 16) to reduce prompt token usage and improve model focus.

| Category | Tools | Trigger Keywords |
|----------|-------|-----------------|
| Core (always loaded) | exec_command, batch_commands, read_terminal, read_file, write_file, web_scrape, web_search | (always) |
| Code search | search_code, find_files, search_code_structural, list_symbols | find, search, grep, codebase |
| Memory | save_memory, search_memory, search_web_index | remember, recall, history, save |
| Web | web_crawl, discover_tools, internet_search, search_tool_results | browse, scrape, web, research |
| Downloads | download_file | download, fetch, .gguf, huggingface |
| Browser | browse_web | browse, click, interact, form |
| SSH | ssh_connect, ssh_run, ssh_read_file, ssh_write_file, ssh_tunnel, ssh_list_connections, ssh_disconnect | ssh, remote, server, tunnel |

### Tool Risk Tiers

Tools are categorized by risk level. Higher tiers require explicit user approval via the WebSocket approval channel. Read-only commands (ls, cat, grep, git status, etc.) are auto-approved via `commandRisk.ts` pattern matching (~40 safe patterns).

| Tier | Approval | Examples |
|------|----------|---------|
| `read` | Auto-approved | read_file, search_code, find_files |
| `write` | Requires approval | write_file, save_memory |
| `execute` | Requires approval | exec_command, ssh_connect, ssh_run, airis-exec |
| `destructive` | Requires approval + warning | exec_command with `rm -rf`, `DROP TABLE`, `git push --force` |

### Tool Result Store

All tool outputs are indexed in a local FTS5-backed SQLite database for intra-conversation recall. The `search_tool_results` tool lets the LLM search past tool results using BM25-ranked full-text search with porter stemming. Results are scoped per-conversation with automatic 7-day TTL cleanup.

## Security

- All API/WS requests require bearer token authentication
- Commands run in a bubblewrap sandbox (read-only filesystem, writable CWD only, no network)
- Command risk assessment: read-only commands auto-approved, destructive patterns escalated
- File read/write restricted to conversation working directory (path traversal blocked)
- PTY processes get minimal environment (no server secrets)
- SSH tunnels restricted to localhost (127.0.0.1)
- Sensitive tool arguments (passwords, keys) redacted in approval UI
- Graceful shutdown cleans up PTY, SSH, and MCP connections
- Summarizer prompt uses `<transcript>` tags to prevent injection from conversation content

## Testing

- **Unit tests**: 336 tests across 21 files (`cd server && bun test`)
- **E2E tests**: Playwright (`bun run test:e2e`)
- **Benchmarks**: Streaming performance (`cd server && bun run bench`)

## Known Issues

- **Speculative decoding + native tool calling**: ik_llama.cpp crashes with `--spec-type ngram-mod` when native tool calling is active. Spec decoding should be disabled when tools are in use.
- **Pre-existing type errors**: Minor type issues in `index.ts` and `streamInterceptor.ts` (pre-existing, non-blocking).

## License

Private -- not for redistribution.
