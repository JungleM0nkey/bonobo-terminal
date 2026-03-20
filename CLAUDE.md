# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Build & Run Commands

```bash
# Install dependencies (workspace root — installs server + frontend)
bun install

# Start both server and frontend (hot-reload)
bun run dev

# Server only (hot-reload, port 3000)
bun run dev:server

# Frontend only (Vite HMR, port 5173)
bun run dev:client

# Run server tests
cd server && bun test

# Run a single test file
cd server && bun test src/config/modelPresets.test.ts

# Type check
cd server && bun run typecheck        # backend
cd src && bun run typecheck            # frontend

# Benchmarks
cd server && bun run bench            # streaming benchmark
cd server && bun run bench:compare    # compare results

# E2E tests (Playwright)
bun run test:e2e

# Production build (frontend only — server runs from source)
bun run build
```

`bun` binary is at `/home/ishevchenko/.bun/bin/bun`. The `tsc` binary is at `./node_modules/.bin/tsc` (relative to each workspace).

## Architecture

**Monorepo** with two Bun workspaces:
- `server/` — Backend (Bun + Hono + TypeScript). Entry: `server/src/index.ts`
- `src/` — Frontend (React 19 + Mantine 8 + Vite 6). Entry: `src/main.tsx`

The frontend is a SPA that communicates with the backend via:
- **HTTP** `/api/*` — REST endpoints (Hono routes)
- **WebSocket** `/ws/terminal/:convId` — terminal PTY I/O
- **WebSocket** `/ws/approval/:convId` — tool approval flow
- **SSE** via `POST /api/chat` — streaming chat responses

Vite proxies `/api` and `/ws` to the backend in dev mode.

### Request Flow (Chat)

```
ChatInput → POST /api/chat → chat.ts → chatOrchestrator.ts
  → systemPrompt.ts (build prompt, inject tools or use native API)
  → toolRouter.ts (select tools by keyword matching)
  → PER-ROUND LOOP (up to 10 rounds):
    → toolResultAger.ts (Layer 1: compress stale tool results)
    → conversationCompactor.ts (Layer 2: rolling summary if >60% soft budget)
    → contextManager.ts (Layer 3: smart trim with embeddings, last resort)
    → llmService.ts (HTTP to ik_llama.cpp or remote API)
    → streamInterceptor.ts (parse SSE, detect tool calls)
    → toolExecutor.ts (dispatch tool, wait for approval if needed)
    → loop back with tool results appended
```

### API Routes

| Route file | Prefix | Purpose |
|------------|--------|---------|
| `chat.ts` | `/api/chat` | SSE streaming chat |
| `conversations.ts` | `/api/conversations` | CRUD for conversations |
| `llama.ts` | `/api/llama` | llama-server control (start/stop/status) |
| `llamaUpdate.ts` | `/api/llama/updates` | ik_llama.cpp update check/install/rollback |
| `models.ts` | `/api/models` | Proxy to llama-server `/v1/models` |
| `screenshots.ts` | `/api/screenshots` | Screenshot save/list/thumb/delete |
| `downloads.ts` | `/api/downloads` | File download manager with SSE progress |
| `mcp.ts` | `/api/mcp` | MCP server config and tool discovery |
| `cliTools.ts` | `/api/cli-tools` | CLI-as-Tool-Layer (ocli/mcp2cli profiles) |
| `synthetic.ts` | `/api/synthetic` | Remote API status/quota |
| `system.ts` | `/api/system` | Health, knowledge map, env context |
| `ssh.ts` | `/api/ssh` | SSH connection management |

### LLM Integration

The backend manages `ik_llama.cpp` (OpenAI-compatible local LLM server) via `llamaManager.ts`:
- **Single model mode**: spawns llama-server with a preset's CLI args
- **Router mode** (`LLAMA_ROUTER_MODE=1`): hot-swap models via API without restart
- **Remote presets** (Synthetic API): bypass llamaManager entirely, route to external API via `llmService.ts` with per-request `baseUrl`/`Authorization` override

Model presets are defined in `server/src/config/modelPresets.ts`. Local presets produce CLI args via `presetToArgs()`. Remote presets have `remote: true` and specify `baseUrl`, `apiKeyEnv`, `remoteModelId`.

**Process lifecycle:** On startup, `llamaManager.probe()` checks if a llama-server is already running on the port. If found, it adopts the process (discovers PID via `lsof`, polls `/proc/<pid>` every 2s for liveness). On crash: exit handler fires (native subprocess) or poll loop detects death (adopted process), status → error, auto-restart after 3s cooldown if uptime > 10s. Crash history (last 10) exposed at `GET /api/llama/status`.

**Liveness check:** Before each LLM round, the orchestrator checks `llamaManager.status === "running"`. If the model crashed between rounds, the request fails immediately with a descriptive error instead of hanging on a dead port.

### Tool System

Tools are defined in `server/src/config/toolDefinitions.ts` (pure data) and implemented in `server/src/tools/`. The tool router (`toolRouter.ts`) dynamically selects which tools to include per request based on regex keyword matching against the user message. Tool cap is 16 to keep small models focused.

Tool groups and their keyword triggers:

| Group | Trigger keywords | Tools |
|-------|-----------------|-------|
| Core (always on) | — | `exec_command`, `read_terminal`, `read_file`, `write_file`, `get_working_directory`, `web_scrape`, `web_search`, `batch_commands`, `save_memory`, `search_memory` |
| Code search | find, grep, class, function, definition... | `search_code`, `find_files`, `search_code_structural`, `list_symbols` |
| Web | URL, browse, scrape, research... | `web_crawl`, `discover_tools`, `internet_search` |
| Download | download, .gguf, huggingface... | `download_file` |
| SSH | ssh, remote, tunnel, deploy... | `ssh_connect`, `ssh_run`, `ssh_read_file`, `ssh_write_file`, `ssh_tunnel`, `ssh_list_connections`, `ssh_disconnect` |
| Browser | click, form, navigate... | `browse_web` |
| System info | gpu, vram, hardware, specs, topology... | `get_system_info` |
| Llama updates | update, upgrade, version, build... | `check_llama_updates` |
| Tool results | previous, earlier, recall result... | `search_tool_results` |
| Web index | indexed, meilisearch, saved pages... | `search_web_index` |

Two tool injection modes (controlled by `preset.nativeToolCalling`):
- **Native**: tools passed via OpenAI tools API body, grammar-constrained output
- **XML**: tools injected into system prompt as `<tools>` block with `<tool_call>` format

Risk tiers (`commandRisk.ts`): `read` (auto-approved), `write`/`execute`/`destructive` (require user approval via WebSocket).

### Environment Context (`get_system_info`)

On-demand tool that gives the LLM agent access to live environment data. Zero system prompt overhead — tokens only spent when the agent calls it.

**Scopes:** `hardware` | `network` | `services` | `os` | `all`

- **`hardware`** — CPU model, cores, AVX-512, load %; RAM used/total; GPU name, VRAM, temp; disk usage. Calls `collectLocal()` from `resourceCollector.ts`.
- **`network`** — Lists all hosts from `networkRegistry.ts` with live reachability probes (HTTP health check, 3s timeout). Reports each host's role, OS, hardware, and services.
- **`services`** — llama-server status + active preset, remote service probes (Ollama, MindBase, Meilisearch, Crawl4AI, SearXNG), connected MCP servers.
- **`os`** — Distro name (from `/etc/os-release`), kernel, shell, Bun/Python versions, Docker status.
- **`all`** — All four sections concatenated, collected in parallel.

**Caching:** 30s TTL in-memory cache. `all` scope populates individual scope caches. Prevents redundant probes during multi-round tool loops.

**Network registry:** Static config at `server/src/config/networkRegistry.ts`. To add a host, append to the `NETWORK_HOSTS` array with `id`, `hostname`, `role`, and `services[]` (each with `name`, `port`, `healthPath`).

### Adaptive Context Compaction

Three-layer progressive compression pipeline runs before every LLM round. Spec: `docs/superpowers/specs/2026-03-18-adaptive-context-compaction-design.md`

**Layer 1 — Tool Result Aging** (`toolResultAger.ts`): Compresses stale tool results (those the model has already responded to) from ~1,714 tokens to ~250 tokens. Preserves file paths, error messages, and key data. Saves ~26K tokens in a 6-round tool session.

**Layer 2 — Rolling Conversation Compaction** (`conversationCompactor.ts`): When history exceeds 60% of the soft context budget (`softContextBudget` on preset, default: `contextSize / 2`), merges old turns into a rolling summary. The summary is a `role: "user"` message with `[Conversation summary` sentinel prefix, placed after the system prompt. Always exactly one summary — each cycle absorbs the previous.

**Layer 3 — Smart Trim** (`contextManager.ts`): Existing last-resort drop logic. Rarely activates with Layers 1+2 in place.

**Summarizer fallback chain (Layer 2 compaction):**
1. melmbox Qwen3 8B via `summarizeText()` with 3s race (~1-2s typical)
2. Local 9B model via `summarizeLocal()` with 3s race (only during compaction mode when LLM slot is free)
3. Head/tail truncation (0ms, `[... compacted ...]` split)

**Key config:** `ModelPreset.softContextBudget` — compaction triggers at 60% of this value. Set to `contextSize / 2` on all local presets. Omitted on remote presets (compaction disabled).

### Frontend State

Zustand store (`src/stores/appStore.ts`) with DRY mutation helpers (`updateConv`, `updateLastMsg`). Client-side persistence via Dexie (IndexedDB).

Key hooks (many extracted during 2026-03-17 frontend refactoring):
- `useChat` — SSE streaming, message sending, regeneration (callbacks extracted to `utils/streamCallbacks.ts`)
- `useChatActions` — slash commands, screenshot capture, debug dump, conversation creation
- `useInputHistory` — shell-style up/down cycling
- `useFileAttachment` — file state, paste handler, validation (uses ref to avoid stale closures)
- `useDragDrop` — generic drag-and-drop with enter/leave counter
- `useVram` — GPU VRAM polling
- `useMelmboxStatus` — remote service health polling
- `useLlamaActions` — shared start/stop/restart (deduped from StatusBar + ModelPanel)
- `useTerminal`, `useConversations`, `useToolApproval`, `useDownloads`, `useLlamaStatus`, `usePresetSync`, `useScreenshots`

Extracted components: `FileAttachmentChip`, `DiagramPanelView` (pan/zoom SVG viewer).
Extracted utils: `toolGroups.ts` (StatusBar tool categorization), `streamCallbacks.ts` (SSE callback factory).

### External Services

All optional — the app works without them but loses smart trimming, memory, and web search. Hosts defined in `server/src/config/networkRegistry.ts`.

**melmbox** (192.168.30.50) — inference server, NixOS 25.05, RTX 4070 Ti SUPER:
- **Ollama** (11434) — embeddings + summarizer models
- **MindBase** (18003) — semantic memory
- **Meilisearch** (7700) — web content search index
- **Crawl4AI** (11235) — web scraping MCP server

**raidbox** (192.168.20.2) — network appliance:
- **SearXNG MCP** (3000) — internet search (StreamableHTTP)

**Other:**
- **Airis MCP Gateway** (9400) — unified gateway for 25+ MCP servers

## Preferred Tools (MCP)

**IMPORTANT:** When editing files in this project, prefer Morph MCP tools over built-in equivalents for speed and accuracy.

### `edit_file` — Fast file editing (~10,500 tok/s)

**ALWAYS use `edit_file` over `str_replace` or full file writes.** It works with partial code snippets — no need to provide the full file content. Use `// ... existing code ...` placeholders to skip unchanged sections.

```typescript
// Example: Adding a new import and modifying a function
import { newThing } from "./new";
// ... existing code ...

function myFunc() {
  // ... existing code ...
  const newLogic = doSomething(); // Added line
  // ... existing code ...
}
```

### `codebase_search` — Semantic codebase search

Use at the **start of any codebase exploration** to quickly find relevant files and code. Best for broader semantic queries, NOT for pinpointing specific keywords (use Grep for that).

```
Good queries:
- "Find the authentication flow"
- "How does the API handle errors?"
- "Where is the database connection managed?"

Bad queries (use Grep/Glob instead):
- Finding a specific class name
- Locating a specific file by name
```

| Task | Tool |
|------|------|
| Edit files | Morph `edit_file` |
| Understand a flow or feature | Morph `codebase_search` |
| Find specific text/pattern | Grep |
| Find files by name/pattern | Glob |

## Key Conventions

- **Runtime**: Bun (not Node). Tests use `bun:test`. Imports use `.js` extension for ESM compatibility.
- **Auth**: All API/WS requests require `Authorization: Bearer <token>`. Token is in `server/.auth-token`.
- **No emojis** in LLM output — enforced in system prompt.
- **SSE event types**: `tools`, `content`, `thinking`, `tool_calls`, `tool_result`, `tool_executing`, `usage`, `[DONE]`.

## Known Issues

- **Spec decoding + native tool calling crash**: ik_llama.cpp SIGABRT (exit 134) when `--spec-type ngram-mod` + `--jinja` + tools API. `presetToArgs()` already skips spec decoding when `nativeToolCalling=true`.
- **CUDA fusion crash on Blackwell (FIXED 2026-03-17)**: ik_llama.cpp CUDA fusion causes illegal memory access on sm_120 GPUs (RTX 5060 Ti, 5070 Ti, 5090). Fixed: `-cuda fusion=0` added to `presetToArgs()`. See ik_llama.cpp issues #895, #1334.
- **Secure Boot + nvidia-uvm**: After Secure Boot key resets, `nvidia-uvm` module needs re-signing with MOK key at `/var/lib/shim-signed/mok/`. Without it, `cuInit()` returns error 999 and the model falls back to CPU (~7 t/s vs ~84 t/s). Sign with: `sudo /usr/src/linux-headers-$(uname -r)/scripts/sign-file sha256 /var/lib/shim-signed/mok/MOK.priv /var/lib/shim-signed/mok/MOK.der <module.ko>`
- **MCP tool call timeout (FIXED 2026-03-18)**: `mcpClient.callTool()` had no timeout — Crawl4AI scraping a slow page could block the orchestrator indefinitely. Fixed: 60s `Promise.race` timeout in `callTool()`.
- **Health monitor false-positive restart (FIXED 2026-03-18)**: Multi-tool rounds (30s+ of web scraping) triggered `[llama-health] inference stuck` because `markChunkReceived()` was only called on content chunks, not during tool execution or compaction. Fixed: added `markChunkReceived()` calls after tool completion and after compaction phase in `chatOrchestrator.ts`.
- **Tool result ager summarizer blocking (FIXED 2026-03-18)**: `toolResultAger.ts` called melmbox summarizer (15s timeout) + local 9B (10s timeout) between rounds, adding 25s+ blocking when services were cold. Fixed: replaced with instant `truncateContent()` — the model already consumed the full result in the previous round.
- **Frontend SSE reader connection leak (FIXED 2026-03-20)**: `chatService.ts:readSSEStream` never called `reader.cancel()` on abort/error. Aborted streams leaked TCP connections; after ~6 leaks the browser's per-origin connection limit caused all subsequent `fetch("/api/chat")` to hang forever. Fixed: added `reader.cancel()` in a `finally` block.
- **Remote stream hangs forever (FIXED 2026-03-20)**: `chatOrchestrator.ts` had no stall timeout or round timeout for remote API requests. A stalled remote API permanently locked the conversation. Fixed: added `REMOTE_STALL_TIMEOUT_MS=120s` and `REMOTE_ROUND_TIMEOUT_MS=300s`.
- **VRAM overflow on Q8 65K presets (FIXED 2026-03-20)**: Q8_0 presets with `contextSize: 65536` and `gpuLayers: 40` could exceed 16GB VRAM when KV cache fills, causing CUDA OOM (SIGABRT exit 134). Fixed: reduced `gpuLayers` to 33 on Q8 65K presets — 7 layers offloaded to CPU RAM, freeing ~1.5GB VRAM headroom. ~10-15% speed impact.
- **Approval timeout causes false restart (FIXED 2026-03-20)**: Tool approval timeout was 300s (5 min) but health monitor stall detection fires at 30s. Users taking >34s to approve would trigger a false-positive llama-server restart. Fixed: reduced timeout to 60s, added 10s heartbeat interval calling `markChunkReceived()` during the approval wait.
- **Delete conversation doesn't abort stream (FIXED 2026-03-20)**: Deleting a conversation while streaming left the SSE stream running, leaking connections and writing to deleted state. Fixed: `deleteConversation` and `clearAllConversations` now call `abortStream()`/`abortAllStreams()` before removing.
- **Retry/fallback omits AbortSignal (FIXED 2026-03-20)**: Auto-restart retry and local fallback `streamChatCompletion` calls didn't pass `roundAbortCtrl.signal`, bypassing the round timeout. Fixed: signal now passed on all retry paths.

### Remaining Known Issues

- **MCP fetchTools/listTools has no timeout**: `mcpClient.ts` `fetchTools()` has no `Promise.race` timeout — a partially reachable MCP server can hang the tool discovery phase indefinitely.
- **portGuard races with GPU memory release**: `ensurePortFree()` waits 3s after killing a stale process, but NVIDIA GPU memory release can take 3-10s. New process may compete for VRAM.
- **Operation lock has no aggregate queue timeout**: Multiple rapid swap/restart calls queue behind each other at 90s timeout each, with no limit on total wait time.

### Crash Diagnostics

`GET /api/llama/status` returns `crashHistory[]` — last 10 crash records with exit code, signal name, uptime, and preset. Llama-server stderr lines matching crash patterns (`error`, `fatal`, `abort`, `CUDA error`, `illegal memory`) are promoted to `log.warn()`.

### Frontend TypeScript

The `tsc` binary for frontend checks: `./node_modules/.bun/typescript@5.9.3/node_modules/typescript/bin/tsc --noEmit -p src/tsconfig.json`
