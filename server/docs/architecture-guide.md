# Bonobo Terminal Architecture Guide

**Last updated**: 2026-03-12
**Scope**: Full-stack architecture reference for the Bonobo Terminal AI-powered terminal assistant.

---

## Table of Contents

1. [System Overview](#system-overview)
2. [Infrastructure Topology](#infrastructure-topology)
3. [Backend Architecture](#backend-architecture)
4. [Chat Orchestration](#chat-orchestration)
5. [Tool System](#tool-system)
6. [Command Risk Assessment](#command-risk-assessment)
7. [Tool Result Store](#tool-result-store)
8. [LLM Integration](#llm-integration)
9. [MCP Integration](#mcp-integration)
10. [Smart Context Management](#smart-context-management)
11. [WebSocket Channels](#websocket-channels)
12. [Download Manager](#download-manager)
13. [Screenshot Manager](#screenshot-manager)
14. [Browser Automation](#browser-automation)
15. [Authentication](#authentication)
16. [Frontend Architecture](#frontend-architecture)
17. [API Reference](#api-reference)

---

## System Overview

Bonobo Terminal is a web-based AI terminal assistant that combines a chat interface with a fully interactive terminal emulator. It runs local LLMs (Qwen3.5 via ik_llama.cpp) and supports remote LLM providers (Synthetic API), with multi-round tool calling, streaming responses, and dynamic tool loading.

```
                         +-----------------------------+
                         |        Browser Client       |
                         |  React + Mantine + Zustand  |
                         +------+--------+------+------+
                                |        |      |
                          HTTP/SSE    WS/PTY  WS/Approval
                                |        |      |
                         +------v--------v------v------+
                         |     Hono Backend (Bun)      |
                         |  Port 3000 (default)        |
                         +---+------+------+------+----+
                             |      |      |      |
                    +--------v+  +--v---+ +v----+ +v---------+
                    |ik_llama |  | PTY  | | MCP | | Melmbox  |
                    |.cpp     |  | Mgr  | | Hub | | (Ollama) |
                    |:8080    |  |      | |     | | :11434   |
                    +---------+  +------+ +--+--+ +----------+
                                             |
                              +--------------+---------------+
                              |              |               |
                         +----v----+   +-----v-----+   +-----v------+
                         | SearXNG |   | Crawl4AI  |   | Airis      |
                         | MCP     |   | MCP       |   | Gateway    |
                         | :3000   |   | :11235    |   | MCP        |
                         +---------+   +-----------+   +------------+
                         (raidbox)      (melmbox)       (melmbox)
```

**Key design decisions**:
- **Hono + Bun**: Lightweight HTTP framework on the Bun runtime for fast startup and native TypeScript.
- **SSE streaming**: Chat responses stream via Server-Sent Events (not WebSocket) for HTTP compatibility.
- **WebSocket**: Used only for terminal PTY I/O and tool approval channels.
- **Dynamic tool loading**: Tools are loaded per-message based on keyword triggers, capped at 16 per request.
- **Hybrid LLM routing**: Single API that transparently routes to local ik_llama.cpp or remote Synthetic API.

---

## Infrastructure Topology

### Local Machine (primary)
- **GPU**: NVIDIA RTX 5070 Ti (16GB VRAM)
- **RAM**: 92GB DDR5, 16 CPU threads with AVX-512
- **ik_llama.cpp**: Build 4257 with DeltaNet + MoE support
- **Bonobo Terminal**: Backend on port 3000, frontend dev server on port 5173

### Melmbox (192.168.30.50)
NixOS server, AMD Ryzen 7 5700X, 32GB RAM, RTX 4070 Ti SUPER.

| Service | Port | Purpose |
|---------|------|---------|
| Ollama | 11434 | Embeddings (pplx-embed-v1-0.6b) + Summarization (qwen3:8b-q4_K_M) |
| LM Studio | 11234 | Alternative model serving |
| Qdrant | 6333 | Semantic memory + knowledge base (vector DB) |
| ComfyUI (LTX) | 8188 | LTX-2.3 image-to-video generation |
| MeTube | 8081 | Media download utility |
| Crawl4AI MCP | 11235 | Web scraping and crawling |
| Airis MCP Gateway | (config) | Tool discovery and execution across MCP servers |
| Meilisearch | 7700 | Full-text search for indexed web content |

### Raidbox (192.168.20.2)
Unraid NAS server.

| Service | Port | Purpose |
|---------|------|---------|
| SearXNG | 8032 | Metasearch engine (JSON API) |
| MCP-Searxng | 3000 | MCP bridge for SearXNG |

---

## Backend Architecture

### Entry Point (`server/src/index.ts`)

The server bootstraps in this order:

1. **Tool registration** — imports `./tools/index.js` (side-effect: registers tool handlers)
2. **Auth initialization** — generates or loads Bearer token from `~/.bonobo-terminal/auth.json`
3. **MCP auto-connect** — connects to default MCP servers (Crawl4AI, Airis, SearXNG) fire-and-forget
4. **ik_llama.cpp probe** — checks if llama-server is already running
5. **Hono app setup** — CORS, logger, auth middleware, route mounting
6. **WebSocket server** — Bun.serve with upgrade handlers for terminal and approval channels
7. **Graceful shutdown** — SIGTERM/SIGINT handlers destroy PTY, llama, SSH, MCP, download managers

### Route Registry

```
/health                          — Health check (no auth)
/api/chat                        — Chat streaming (POST), file upload (POST /upload)
/api/conversations               — CRUD for conversation history
/api/models                      — Proxy to LLM /v1/models
/api/mcp/*                       — MCP server management
/api/ssh/*                       — SSH connections, tunnels, known hosts
/api/llama/*                     — Local LLM lifecycle (start/stop/restart/swap/status)
/api/synthetic/*                 — Remote API status and quota
/api/system/*                    — System info, repomap
/api/downloads                   — File download management
/api/screenshots                 — Screenshot capture and listing
/ws/terminal/:convId             — Terminal PTY WebSocket
/ws/approval/:convId             — Tool approval WebSocket
```

---

## Chat Orchestration

**File**: `server/src/services/chatOrchestrator.ts` (654 lines)

The chat orchestrator is the core engine that handles multi-round streaming with tool calling. It was extracted from the chat routes to share logic between `/chat` and `/chat/upload`.

### Flow

```
User message
    |
    v
prepareOrchestration()
    |-- resolve preset (local or remote)
    |-- build tool list (dynamic loading based on keywords)
    |-- generate repomap (if git repo)
    |-- inject SSH context (if active connections)
    |-- build system prompt (native vs XML tools)
    |
    v
orchestrateChat() — main loop (max 10 rounds)
    |
    +---> smartTrimMessages() — embedding-based relevance scoring
    |         |-- embed user query + all message groups
    |         |-- score by cosine similarity
    |         |-- keep last 4 groups + highest-scoring older ones
    |         |-- optionally summarize dropped groups
    |         |-- fallback to basic trim if melmbox unreachable
    |
    +---> streamChatCompletion() — send to LLM
    |         |-- local: POST http://localhost:8080/v1/chat/completions
    |         |-- remote: POST https://api.synthetic.new/v1/chat/completions
    |
    +---> StreamInterceptor — parse SSE chunks
    |         |-- extract content tokens (stream to client)
    |         |-- extract reasoning/thinking tokens
    |         |-- detect tool calls (native JSON or XML format)
    |         |-- detect [DONE] sentinel
    |
    +---> if tool calls detected:
    |         |-- execute tools (with approval if needed)
    |         |-- append tool results to messages
    |         |-- prune tool list (keep only core + used tools)
    |         |-- disable thinking on follow-up rounds
    |         |-- loop back to streamChatCompletion()
    |
    +---> if remote API fails (429 or 5xx):
    |         |-- auto-fallback to local model
    |         |-- rebuild system prompt for local
    |         |-- retry with local LLM
    |
    +---> if empty response:
              |-- nudge retry ("Please provide a response")
              |-- max 1 nudge per orchestration
```

### Key Constants

| Constant | Value | Purpose |
|----------|-------|---------|
| `MAX_TOOL_RESULT_CHARS` | 6,000 | Truncation limit for tool results |
| `MAX_DISCOVERY_RESULT_CHARS` | 16,000 | Higher limit for discover_tools results |
| `MAX_COMPLETION_TOKENS` | 2,048 | Default max_tokens for LLM requests |
| Max rounds | 10 | Prevents infinite tool-calling loops |

### Remote-to-Local Fallback

When a remote preset (Synthetic API) returns a rate limit (429) or server error (5xx), the orchestrator:
1. Detects `LLMError.isRemote && (isRateLimit || status >= 500)`
2. Emits an SSE event: `[Falling back to local model due to rate limit]`
3. Looks up the default local preset
4. Rebuilds the system prompt with the local model's tool mode
5. Retries the entire request against the local LLM

---

## Tool System

### Architecture

**Definitions**: `server/src/config/toolDefinitions.ts` (27 tools in 7 categories)
**Router**: `server/src/services/toolRouter.ts` (keyword-based dynamic loading)
**Executor**: `server/src/services/toolExecutor.ts` (dispatch + approval)
**Implementations**: `server/src/tools/*.ts` (one file per tool or category)

### Tool Categories

| Category | Tools | Trigger Keywords | Always Loaded? |
|----------|-------|-----------------|----------------|
| **Core** | exec_command, read_terminal, read_file, write_file, get_working_directory, web_scrape, web_search, batch_commands | — | Yes (8 tools) |
| **Code Search** | search_code, find_files, search_code_structural, list_symbols | search, find, grep, code, symbol, ast | No |
| **Memory** | save_memory, search_memory, search_web_index | remember, recall, history, memory, previous | No |
| **Web** | web_crawl, discover_tools, internet_search, search_tool_results | url, browse, scrape, crawl, research, mcp, search | No |
| **Download** | download_file | download, fetch, save, pull, gguf, model | No |
| **Browser** | browse_web | browse, interact, click, form, fill, submit | No |
| **SSH** | ssh_connect, ssh_run, ssh_read_file, ssh_write_file, ssh_tunnel, ssh_list_connections, ssh_disconnect | ssh, remote, server, tunnel | No |

### Dynamic Loading Flow

1. User sends a message
2. `toolRouter.selectTools(message)` scans the message for category keywords
3. Core tools are always included (8 tools)
4. Matching categories are appended
5. Total is capped at 16 tools (to keep prompt size manageable)
6. Selected tools are passed to the system prompt builder

### Tool Execution

When the LLM emits a tool call (via native JSON or XML format):

1. **StreamInterceptor** detects the tool call in the SSE stream
2. **Risk assessment** — `commandRisk.getRiskTier(toolName, args)` determines the tier
3. **Approval check** — `needsApproval(toolName, args)` returns true for write/execute tier
4. If approval needed: sends request via WebSocket to the approval channel, waits for user response
5. **Execution** — dispatches to the registered tool handler
6. **Result indexing** — stores result in the FTS5 tool result store
7. **Result truncation** — caps at `MAX_TOOL_RESULT_CHARS` (6,000 chars)
8. Result is appended to the message history for the next LLM round

---

## Command Risk Assessment

**File**: `server/src/services/commandRisk.ts` (174 lines)

A safety layer that classifies tool calls into risk tiers and auto-approves safe commands.

### Risk Tiers

| Tier | Description | Approval Required? |
|------|-------------|-------------------|
| `read` | Read-only operations (file reads, search, web scrape) | No |
| `write` | File modifications, memory saves, SSH writes | Yes |
| `execute` | Shell commands, downloads, SSH connections, browser | Yes (with exceptions) |

### Safe Command Auto-Approval

~40 regex patterns match commands that are safe to auto-approve despite being in the `execute` tier:

```
ls, cat, head, tail, wc, file, stat, du, df, which, whoami, hostname,
pwd, echo, date, uptime, uname, env, printenv, id, groups,
git status, git log, git diff, git branch, git remote, git show,
npm list, node --version, python --version, bun --version,
curl -s (read-only), ping -c, dig, nslookup, host, traceroute,
docker ps, docker images, docker inspect, systemctl status,
journalctl, free, top -bn1, ps aux, lsblk, ip addr, ss -tlnp
```

### Destructive Command Blocking

~17 patterns are always flagged as destructive:

```
rm -rf /, mkfs, dd if=, :(){ :|:& };:, chmod -R 777 /,
> /dev/sda, shutdown, reboot, init 0, kill -9 -1,
DROP TABLE, DROP DATABASE, TRUNCATE, DELETE FROM,
git push --force (to main/master), iptables -F
```

### Batch Command Handling

For `batch_commands` tool calls, each command in the array is individually assessed. If any single command is destructive, the entire batch is flagged.

---

## Tool Result Store

**File**: `server/src/services/toolResultStore.ts` (259 lines)

A local SQLite database with FTS5 full-text search for storing and querying tool results within a conversation.

### Storage

- **Location**: `~/.bonobo-terminal/tool-results.db`
- **Mode**: WAL (Write-Ahead Logging) for concurrent reads
- **Tokenizer**: Porter stemming for English-language search
- **TTL**: 7-day automatic cleanup on startup

### Schema

```sql
CREATE TABLE tool_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  source_label TEXT,          -- e.g. URL, file path, command
  content TEXT NOT NULL,
  created_at INTEGER NOT NULL DEFAULT (unixepoch())
);

CREATE VIRTUAL TABLE tool_results_fts USING fts5(
  content, source_label, tool_name,
  content='tool_results', content_rowid='id',
  tokenize='porter'
);
```

### Indexing

`indexToolResult(convId, toolName, sourceLabel, content)`:
- Splits large content by markdown headers (`## `, `### `, `# `)
- Chunks are capped at 2,000 characters
- Content under 500 characters is skipped (not worth indexing)
- Each chunk gets its own FTS5 entry

### Search

`searchToolResults(query, convId?, limit=5)`:
- Uses BM25 ranking for relevance scoring
- Can scope results to a specific conversation
- Returns matches with `tool_name`, `source_label`, `content`, and `rank`

### Intent-Driven Filtering

`filterByIntent(convId, toolName, sourceLabel, content, query, maxChars=6000)`:
- Used by web tools (web_scrape, web_crawl) to extract only relevant sections
- Indexes the full content, then immediately searches it with the user's query
- Returns the top-scoring chunks within the character budget
- Falls back to head-truncation if FTS5 returns nothing

---

## LLM Integration

### Local LLM (`server/src/services/llmService.ts`)

The LLM service is a thin HTTP client that sends OpenAI-compatible requests to ik_llama.cpp.

**Endpoint**: `POST http://localhost:8080/v1/chat/completions`

**Features**:
- Streaming SSE with `stream: true, stream_options: { include_usage: true }`
- Native tool calling via OpenAI tools API (`--jinja` flag on llama-server)
- XML tool calling fallback for models without native support
- Thinking/reasoning token control via `chat_template_kwargs: { enable_thinking: false }`
- Per-request `baseUrl` and `authHeader` overrides for remote providers

**Error handling**: `LLMError` class carries HTTP status, `Retry-After` header, and `isRemote` flag for fallback logic.

### Llama Manager (`server/src/services/llamaManager.ts`)

Process lifecycle manager for ik_llama.cpp:

- **Start**: Spawns `llama-server` with preset CLI args
- **Stop**: Graceful SIGTERM with timeout, then SIGKILL
- **Restart**: Stop + Start
- **Swap**: Load a different model preset (in router mode, uses hot-swap)
- **Probe**: Checks if llama-server is already running via `/health`
- **Native tools detection**: Queries `/props` endpoint for `nativeToolCalling` capability
- **Router mode**: When `LLAMA_ROUTER_MODE=1`, uses `--models-preset` INI file for multi-model hot-swap

### Remote LLM (`server/src/routes/synthetic.ts`)

Remote presets bypass llamaManager entirely. The chat orchestrator detects `preset.remote === true` and passes `baseUrl` + `authHeader` directly to `streamChatCompletion()`.

**Supported remote providers**:
- Synthetic API (`https://api.synthetic.new/v1`)
- Any OpenAI-compatible API (configurable via preset fields)

### Stream Interceptor (`server/src/services/streamInterceptor.ts`)

Parses the SSE stream from the LLM and:

1. Extracts content tokens (streamed to the client)
2. Extracts `reasoning_content` / `<think>` thinking tokens
3. Detects tool calls in two formats:
   - **Native**: OpenAI `tool_calls` array in the delta
   - **XML**: Qwen3.5's `<tool_call><function=name>...</function></tool_call>` format
4. Repairs truncated JSON arguments from the model
5. Detects the `[DONE]` sentinel to signal stream completion
6. Accumulates usage statistics (prompt_tokens, completion_tokens)

---

## MCP Integration

**File**: `server/src/services/mcpClient.ts`

Multi-server MCP (Model Context Protocol) client supporting three transport types:

| Transport | Protocol | Use Case |
|-----------|----------|----------|
| SSE | `sse` | Crawl4AI, Airis |
| Streamable HTTP | `streamable-http` | SearXNG MCP |
| Stdio | `stdio` | Local CLI-based MCP servers |

### Default Servers

| Server | URL | Transport | Purpose |
|--------|-----|-----------|---------|
| crawl4ai | `http://192.168.30.50:11235/mcp/sse` | SSE | Web scraping and crawling |
| airis | (configured) | SSE | Tool discovery gateway |
| searxng | `http://192.168.20.2:3000/mcp` | Streamable HTTP | Internet search via SearXNG |

### Connection Lifecycle

1. **Connect**: Establishes transport, runs `initialize()` handshake, discovers available tools
2. **Auto-reconnect**: Exponential backoff (1s, 2s, 4s, 8s, 16s, max 30s) on disconnect
3. **Tool discovery**: `listTools()` returns available tools from all connected servers
4. **Tool execution**: `callTool(serverName, toolName, args)` routes to the correct server
5. **Disconnect**: Clean shutdown with transport close

### API Routes (`/api/mcp/*`)

- `GET /api/mcp/servers` — List connected servers and their tools
- `POST /api/mcp/servers` — Connect a new MCP server
- `DELETE /api/mcp/servers?name=x` — Disconnect a server
- `POST /api/mcp/servers/:name/test` — Test connectivity
- `POST /api/mcp/servers/:name/tools/:tool` — Execute a specific tool

---

## Smart Context Management

**File**: `server/src/services/contextManager.ts`

Manages the conversation context window to stay within token limits.

### Token Estimation

Uses a fast character-based heuristic (chars / 3.5) instead of a full tokenizer for speed.

### Smart Trim (`smartTrimMessages`)

When the message history exceeds the token budget:

1. Groups messages into logical pairs (user + assistant)
2. Keeps the last 4 groups unconditionally (recency bias)
3. For older groups, computes cosine similarity between each group's embedding and the current user query
4. Drops the least-relevant groups first
5. Optionally summarizes dropped groups via the melmbox summarizer
6. Falls back to basic oldest-first trimming if melmbox is unreachable

### Supporting Services

**Embedding Service** (`server/src/services/embeddingService.ts`):
- Client for Ollama embeddings API on melmbox
- Model: `argus-ai/pplx-embed-v1-0.6b:q8_0` (1024-dim vectors)
- LRU cache to avoid re-embedding identical strings
- ~50ms latency per embedding

**Summarizer Service** (`server/src/services/summarizerService.ts`):
- Client for Ollama chat API on melmbox
- Model: `qwen3:8b-q4_K_M`
- Generates concise summaries of dropped conversation segments
- Non-streaming for simplicity

---

## WebSocket Channels

### Terminal Channel (`/ws/terminal/:convId`)

- Connects to a PTY (pseudo-terminal) via `ptyManager`
- Binary data transfer for terminal I/O
- xterm.js on the frontend renders the terminal
- Auth: first message must be `{ type: "auth", token: "..." }`

### Approval Channel (`/ws/approval/:convId`)

- Used for tool call approval workflow
- When a tool requires user approval (write/execute tier), the server sends a request via this channel
- The frontend displays the tool call details and approval buttons
- User response (approve/deny) is sent back via the same channel
- Auth: same first-message pattern as terminal

---

## Download Manager

**Route**: `server/src/routes/downloads.ts`
**Service**: `server/src/services/downloadManager.ts`

Manages file downloads with progress tracking.

### Features

- **Parallel chunked transfers**: Large files are downloaded in chunks
- **Automatic resume**: Interrupted downloads can be resumed
- **Real-time progress**: SSE stream at `GET /downloads/:id/progress`
- **Pause/Resume/Cancel**: Full lifecycle control
- **Event emitter**: `update` and `removed` events for SSE streaming

### API

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/downloads` | Start a new download (url, optional filename) |
| GET | `/api/downloads` | List all downloads |
| GET | `/api/downloads/:id/progress` | SSE progress stream |
| POST | `/api/downloads/:id/pause` | Pause a download |
| POST | `/api/downloads/:id/resume` | Resume a paused download |
| DELETE | `/api/downloads/:id` | Cancel and remove a download |

---

## Screenshot Manager

**Route**: `server/src/routes/screenshots.ts`
**Service**: `server/src/services/screenshotManager.ts`

Manages PNG screenshots saved to `~/Screenshots`.

### Features

- **Save**: Accepts multipart/form-data or raw PNG body
- **List**: Returns all PNGs sorted by creation time (newest first)
- **Thumbnail**: Serves PNG files inline for browser display
- **Delete**: Remove individual screenshots
- **Path sanitization**: Strips `/` and `\` from filenames to prevent traversal

### API

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/screenshots` | Save a screenshot (multipart or raw PNG) |
| GET | `/api/screenshots` | List all screenshots |
| GET | `/api/screenshots/:id/thumb` | Serve PNG inline |
| DELETE | `/api/screenshots/:id` | Delete a screenshot |

---

## Browser Automation

**File**: `server/src/services/browserService.ts`

Wraps the `agent-browser` CLI tool for interactive web browsing via the `browse_web` tool.

### Pattern

1. **Availability check**: Runs `which agent-browser` (cached after first call)
2. **Snapshot-ref interaction**:
   - `open URL` — navigate to a page
   - `snapshot` — take an accessibility snapshot, get element refs (@e1, @e2, ...)
   - `click @e1` — click an element
   - `fill @e2 "text"` — fill a form field
   - `get text @e1` — extract text from an element
3. **Sequential execution**: Commands run in order; stops on first failure
4. **Quote-aware parsing**: Respects double-quoted strings in commands

---

## Authentication

**File**: `server/src/services/auth.ts`

### Token-Based Auth

- On first run, generates a random token and saves to `~/.bonobo-terminal/auth.json`
- All `/api/*` routes require `Authorization: Bearer <token>` (except `/api/llama/config`)
- Timing-safe comparison to prevent timing attacks
- `/api/llama/config` is intentionally public so the frontend can auto-fill the dev token

### WebSocket Auth

- WebSocket connections are NOT authenticated at upgrade time
- The client must send `{ type: "auth", token: "..." }` as the **first message**
- If auth fails, the connection is closed with code 4001
- Channel-specific handlers (`handleTerminalOpen`, `handleApprovalOpen`) are only called after successful auth

---

## Frontend Architecture

### Stack

- **React 18** with TypeScript
- **Mantine UI** component library
- **Zustand** state management (4 slices: settings, conversations, UI, tool approval)
- **xterm.js** terminal emulator
- **Dexie** (IndexedDB) for conversation persistence
- **react-force-graph-3d** for memory visualization

### Component Tree

```
App.tsx
  AppLayout.tsx (resizable panels)
    ChatPanel
      ChatMessages (auto-scroll, RAF buffer)
        ChatMessage (markdown rendering)
          StreamingMarkdown
          ToolCallInline (approval UI)
      ChatInput (textarea, file upload, slash commands)
    TerminalPanel
      Terminal (xterm.js + WebSocket PTY)
    RightPanel
      DownloadsView (progress tracking)
      ScreenshotGallery
      MemoryGraph (3D force-directed graph)
    SettingsDrawer
      ModelPanel (preset selection, status)
      SshSettings (connections, tunnels)
      McpServerSettings (MCP server management)
    ChatSidebar
      ConversationList (search, export)
```

### State Management

**Zustand store** (`src/stores/appStore.ts`) with 4 slices:

| Slice | Persistence | Data |
|-------|-------------|------|
| Settings | localStorage | Theme, model preset, sampling params |
| Conversations | IndexedDB (Dexie) | Messages, metadata |
| UI | Memory only | Panel sizes, drawer state, loading flags |
| Tool Approval | Memory only | Pending approvals, WebSocket connection |

### Key Hooks

- **useChat** — Manages SSE streaming, tool call accumulation, thinking token extraction, multi-round execution, abort controller lifecycle
- **useTerminal** — WebSocket PTY connection, xterm.js integration
- **useScreenshots** — Screenshot capture and gallery management

---

## API Reference

### Chat

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| POST | `/api/chat` | Yes | Send message, receive SSE stream |
| POST | `/api/chat/upload` | Yes | Send message with file attachment (multipart) |

**POST /api/chat** body:
```json
{
  "messages": [{ "role": "user", "content": "..." }],
  "conversationId": "uuid",
  "model": "preset-id",
  "temperature": 0.7,
  "maxTokens": 2048,
  "topP": 0.9,
  "minP": 0.05,
  "systemPrompt": "optional override"
}
```

### Conversations

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/api/conversations` | Yes | List all conversations |
| GET | `/api/conversations/:id` | Yes | Get conversation with messages |
| POST | `/api/conversations` | Yes | Create new conversation |
| PUT | `/api/conversations/:id` | Yes | Update conversation metadata |
| DELETE | `/api/conversations/:id` | Yes | Delete conversation |

### Models

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/api/models` | Yes | Proxy to LLM /v1/models |

### Llama (Local LLM)

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/api/llama/status` | Yes | Current LLM status |
| GET | `/api/llama/status/stream` | Yes | SSE status updates |
| GET | `/api/llama/config` | **No** | Server config (exposes dev token) |
| GET | `/api/llama/presets` | Yes | List available model presets |
| POST | `/api/llama/start` | Yes | Start llama-server |
| POST | `/api/llama/stop` | Yes | Stop llama-server |
| POST | `/api/llama/restart` | Yes | Restart llama-server |
| POST | `/api/llama/swap` | Yes | Swap to a different model preset |

### Synthetic (Remote LLM)

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/api/synthetic/status` | Yes | Remote API status and quota |

### SSH

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/api/ssh/connections` | Yes | List active SSH connections |
| GET | `/api/ssh/connections/:id/tunnels` | Yes | List tunnels for a connection |
| DELETE | `/api/ssh/connections/:id` | Yes | Disconnect SSH |
| GET | `/api/ssh/known-hosts` | Yes | List known SSH hosts |

### MCP

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/api/mcp/servers` | Yes | List connected MCP servers |
| POST | `/api/mcp/servers` | Yes | Connect a new MCP server |
| DELETE | `/api/mcp/servers?name=x` | Yes | Disconnect an MCP server |
| POST | `/api/mcp/servers/:name/test` | Yes | Test MCP server connectivity |
| POST | `/api/mcp/servers/:name/tools/:tool` | Yes | Execute an MCP tool |

### Downloads

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| POST | `/api/downloads` | Yes | Start download |
| GET | `/api/downloads` | Yes | List downloads |
| GET | `/api/downloads/:id/progress` | Yes | SSE progress stream |
| POST | `/api/downloads/:id/pause` | Yes | Pause download |
| POST | `/api/downloads/:id/resume` | Yes | Resume download |
| DELETE | `/api/downloads/:id` | Yes | Cancel download |

### Screenshots

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| POST | `/api/screenshots` | Yes | Save screenshot |
| GET | `/api/screenshots` | Yes | List screenshots |
| GET | `/api/screenshots/:id/thumb` | Yes | Serve PNG inline |
| DELETE | `/api/screenshots/:id` | Yes | Delete screenshot |

### System

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/api/system/info` | Yes | System information |
| GET | `/api/system/repomap` | Yes | Git repository structure |

### Health

| Method | Endpoint | Auth | Description |
|--------|----------|------|-------------|
| GET | `/health` | No | Server health check |

---

## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | 3000 | Server port |
| `LLM_BASE_URL` | `http://localhost:8080` | Local llama-server URL |
| `CORS_ORIGIN` | `http://localhost:5173` | Allowed CORS origin |
| `LLAMA_SERVER_PATH` | `llama-server` | Path to llama-server binary |
| `LLAMA_ROUTER_MODE` | (unset) | Set to `1` for router mode |
| `SYNTHETIC_API_KEY` | (unset) | API key for Synthetic remote provider |
| `EMBEDDING_BASE_URL` | `http://192.168.30.50:11434` | Ollama URL for embeddings |
| `EMBEDDING_MODEL` | `argus-ai/pplx-embed-v1-0.6b:q8_0` | Embedding model name |
| `SUMMARIZER_BASE_URL` | `http://192.168.30.50:11434` | Ollama URL for summarization |
| `SUMMARIZER_MODEL` | `qwen3:8b-q4_K_M` | Summarizer model name |
| `SEARXNG_MCP_URL` | `http://192.168.20.2:3000/mcp` | SearXNG MCP endpoint |
| `MEILISEARCH_HOST` | `http://192.168.30.50:7700` | Meilisearch URL |
| `SCREENSHOT_DIR` | `~/Screenshots` | Screenshot storage directory |
| `SNAP_REAL_HOME` | (unset) | Real home dir (Snap override) |

---

## File Index

### Configuration
- `server/src/config/modelPresets.ts` — Model preset definitions, CLI/INI generation
- `server/src/config/toolDefinitions.ts` — All 27 tool definitions in 7 categories

### Routes
- `server/src/routes/chat.ts` — Chat API (POST /chat, POST /chat/upload)
- `server/src/routes/conversations.ts` — Conversation CRUD
- `server/src/routes/models.ts` — Model proxy
- `server/src/routes/llama.ts` — Local LLM lifecycle
- `server/src/routes/synthetic.ts` — Remote API status
- `server/src/routes/mcp.ts` — MCP server management
- `server/src/routes/ssh.ts` — SSH connections
- `server/src/routes/downloads.ts` — Download management
- `server/src/routes/screenshots.ts` — Screenshot management
- `server/src/routes/system.ts` — System info

### Core Services
- `server/src/services/chatOrchestrator.ts` — Multi-round streaming + tool calling loop
- `server/src/services/llmService.ts` — HTTP client for LLM APIs
- `server/src/services/llamaManager.ts` — ik_llama.cpp process lifecycle
- `server/src/services/streamInterceptor.ts` — SSE parsing, tool call detection
- `server/src/services/systemPrompt.ts` — Dynamic system prompt builder
- `server/src/services/contextManager.ts` — Token budgeting, smart/basic trimming
- `server/src/services/toolRouter.ts` — Keyword-based dynamic tool selection
- `server/src/services/toolExecutor.ts` — Tool dispatch + approval
- `server/src/services/commandRisk.ts` — Risk tier classification, safe/destructive patterns

### External Integration Services
- `server/src/services/mcpClient.ts` — MCP client (SSE, StreamableHTTP, stdio)
- `server/src/services/embeddingService.ts` — Ollama embedding client (melmbox)
- `server/src/services/summarizerService.ts` — Ollama summarization client (melmbox)
- `server/src/services/searchService.ts` — Meilisearch full-text search
- `server/src/services/memoryService.ts` — Knowledge persistence
- `server/src/services/sshManager.ts` — SSH connection management
- `server/src/services/browserService.ts` — agent-browser CLI wrapper

### Storage Services
- `server/src/services/toolResultStore.ts` — FTS5 SQLite for tool results
- `server/src/services/sessionState.ts` — Per-conversation session state
- `server/src/services/conversationArchiver.ts` — Qdrant archival

### Infrastructure Services
- `server/src/services/downloadManager.ts` — Chunked file download manager
- `server/src/services/screenshotManager.ts` — PNG screenshot storage
- `server/src/services/ptyManager.ts` — Terminal PTY management
- `server/src/services/auth.ts` — Token-based authentication
- `server/src/services/sandbox.ts` — Command execution sandbox

### Tool Implementations
- `server/src/tools/index.ts` — Tool handler registry
- `server/src/tools/readFile.ts` — File reading with path traversal protection
- `server/src/tools/writeFile.ts` — File writing
- `server/src/tools/webScrape.ts` — Web page scraping (HTML to Markdown)
- `server/src/tools/webSearch.ts` — URL-based question answering
- `server/src/tools/webCrawl.ts` — Multi-page web crawling
- `server/src/tools/internetSearch.ts` — SearXNG metasearch via MCP
- `server/src/tools/downloadFile.ts` — File download tool
- `server/src/tools/batchCommands.ts` — Batch command execution
- `server/src/tools/discoverTools.ts` — MCP tool discovery
- `server/src/tools/searchToolResults.ts` — FTS5 tool result search

### WebSocket Handlers
- `server/src/ws/terminalHandler.ts` — Terminal PTY WebSocket
- `server/src/ws/approvalHandler.ts` — Tool approval WebSocket

### Utilities
- `server/src/utils/errorMessage.ts` — Safe error message extraction
