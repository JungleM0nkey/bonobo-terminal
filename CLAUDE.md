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
  → orchestrationPrep.ts (assemble context via contextBuilders.ts)
  → systemPrompt.ts (build prompt, inject tools or use native API)
  → toolRouter.ts (select tools by keyword matching + trigger carry-forward)
  → taskPatterns.ts (inject step-by-step guides when triggers match)
  → queryExpander.ts (expand search queries via Granite 350M when web-research fires)
  → PER-ROUND LOOP (up to 10 rounds):
    → toolResultAger.ts (Layer 1: compress stale tool results)
    → conversationCompactor.ts (Layer 2: rolling summary if >60% soft budget)
    → contextManager.ts (Layer 3: smart trim with embeddings, last resort)
    → llmService.ts (HTTP to ik_llama.cpp or remote API)
    → roundExecutor.ts → streamReader.ts (read SSE stream)
    → streamInterceptor.ts + toolCallParser.ts (parse chunks, detect tool calls, strip orphan XML)
    → toolExecutor.ts (dispatch tool, wait for approval if needed)
    → roundExecutor.ts: duplicate call detection, scrape failure warning injection
    → loop back with tool results appended
```

### API Routes

| Route file | Prefix | Purpose |
|------------|--------|---------|
| `chat.ts` | `/api/chat` | SSE streaming chat |
| `conversations.ts` | `/api/conversations` | CRUD for conversations |
| `llama.ts` | `/api/llama` | llama-server control (start/stop/status/speed-test) |
| `llamaUpdate.ts` | `/api/llama/updates` | ik_llama.cpp update check/install/rollback/progress/builds/switch |
| `models.ts` | `/api/models` | Proxy to llama-server `/v1/models` |
| `screenshots.ts` | `/api/screenshots` | Screenshot save/list/thumb/delete |
| `downloads.ts` | `/api/downloads` | File download manager with SSE progress |
| `mcp.ts` | `/api/mcp` | MCP server config and tool discovery |
| `cliTools.ts` | `/api/cli-tools` | CLI-as-Tool-Layer (ocli/mcp2cli profiles) |
| `synthetic.ts` | `/api/synthetic` | Remote API status/quota |
| `system.ts` | `/api/system` | Health, knowledge map, memory graph, tool groups, env context, whoami |
| `ssh.ts` | `/api/ssh` | SSH connection management |
| `knowledge.ts` | `/api/knowledge` | Document ingestion for RAG knowledge base |
| `benchmarks.ts` | `/api/benchmarks` | Streaming performance benchmarks |
| `agents.ts` | `/api/agents` | Sub-agent model config (list/update/reset, Ollama model discovery) |

### LLM Integration

The backend manages `ik_llama.cpp` (OpenAI-compatible local LLM server) via `llamaManager.ts`:
- **Single model mode**: spawns llama-server with a preset's CLI args
- **Router mode** (`LLAMA_ROUTER_MODE=1`): hot-swap models via API without restart
- **Remote presets** (Synthetic API): bypass llamaManager entirely, route to external API via `llmService.ts` with per-request `baseUrl`/`Authorization` override

Model presets are defined in `server/src/config/modelPresets.ts`. Local presets produce CLI args via `presetToArgs()`. Remote presets have `remote: true` and specify `baseUrl`, `apiKeyEnv`, `remoteModelId`. Each preset has a `briefDescription` field shown on the model selection card (purpose-focused, one line).

**Speed test:** `POST /api/llama/speed-test` sends a short prompt to the running llama-server and measures real generation speed (tokens/second, TTFT). The frontend makes the t/s indicator on the active model card clickable to trigger this.

**Process lifecycle:** On startup, `llamaManager.probe()` checks if a llama-server is already running on the port. If found, it adopts the process (discovers PID via `lsof`, polls `/proc/<pid>` every 2s for liveness). On crash: exit handler fires (native subprocess) or poll loop detects death (adopted process), status → error, auto-restart after 3s cooldown if uptime > 10s. Crash history (last 10) exposed at `GET /api/llama/status`.

**Liveness check:** Before each LLM round, the orchestrator checks `llamaManager.status === "running"`. If the model crashed between rounds, the request fails immediately with a descriptive error instead of hanging on a dead port.

### Tool System

Tools are defined in `server/src/config/toolDefinitions.ts` (pure data) and implemented in `server/src/tools/`. The tool router (`toolRouter.ts`) dynamically selects which tools to include per request based on regex keyword matching against the user message. Tool cap is 16 for local models, 24 for remote models (larger contexts). Meta-tools (`find_tool`, `call_tool`) are always-on for all models — they allow the model to discover and invoke tools that were not included in the initial `<tools>` block.

**Trigger carry-forward:** When a follow-up message (e.g. "dig more", "continue") doesn't match any keyword triggers, the triggers from the previous request are carried forward via `SessionStateTracker.previousTriggers`. This prevents follow-up messages from losing specialized tool access (e.g. web tools after a research request). Triggers decay after 3 turns of not re-matching (`MAX_TRIGGER_CARRY`).

Tool groups and their keyword triggers:

| Group | Trigger keywords | Tools |
|-------|-----------------|-------|
| Core (always on) | — | `exec_command`, `read_terminal`, `read_file`, `write_file`, `get_working_directory`, `web_scrape`, `query_url`, `batch_commands`, `save_memory`, `search_memory`, `run_code` |
| Code search | find, grep, class, function, definition... | `search_code`, `find_files`, `search_code_structural`, `list_symbols` |
| Web | URL, browse, scrape, research... | `web_crawl`, `internet_search`, `search_web_index`, `delegate_research` (research trigger only) |
| Tool results | previous result, earlier result, recall output... | `search_tool_results` |
| MCP | connect mcp, add tools, discover, available tools... | `discover_tools`, `connect_mcp_server` |
| SSH | \bssh\b, \bscp\b, remote host/server, deploy to/on... | `ssh_connect`, `ssh_run`, `ssh_read_file`, `ssh_write_file`, `ssh_tunnel`, `ssh_list_connections`, `ssh_disconnect` |
| Browser | click, form, navigate... | `browse_web` |
| Knowledge | knowledge, document, uploaded... | `search_knowledge` |
| Sub-agent (conditional) | image, photo, screenshot... (only when `!preset.vision`) | `analyze_image` |

### Discoverable Tools (via `find_tool` → `call_tool`)

Tools registered but not included in the `<tools>` block — the model discovers them on demand via `find_tool`, then invokes via `call_tool`. Frees tool cap slots for high-frequency tools.

| Tool | Former trigger | Category |
|------|---------------|----------|
| `generate_video` | video keywords | Video generation (LTX/ComfyUI) |
| `download_youtube` | youtube keywords | YouTube/media download |
| `download_deviantart` | deviantart keywords | DeviantArt gallery download |
| `download_file` | download keywords | General file download |
| `get_system_info` | hardware/GPU keywords | System diagnostics |
| `check_llama_updates` | update/version keywords | ik_llama.cpp updater |
| `generate_network_diagram` | diagram keywords | Mermaid network diagram |

`find_tool` and `call_tool` are always-on (both local and remote models). The `DISCOVERABLE_TOOL_NAMES` set in `toolRouter.ts` controls which tools are discoverable — removing a name instantly restores keyword routing.

Two tool injection modes (controlled by `preset.nativeToolCalling`):
- **Native**: tools passed via OpenAI tools API body, grammar-constrained output
- **XML**: tools injected into system prompt as `<tools>` block with `<tool_call>` format

Risk tiers (`commandRisk.ts`): `read` (auto-approved), `write`/`execute`/`destructive` (require user approval via WebSocket).

**Tool safety guardrails:**
- `exec_command` timeout capped at 5 minutes (300s), sudo detected and routed to password prompt. Sudo password cached per-conversation with 10-minute TTL.
- `batch_commands` does not support sudo — use `exec_command` instead
- `download_file` pre-flight HEAD check rejects files exceeding 2 GB (configurable via `MAX_DOWNLOAD_SIZE_BYTES` env var). Streaming byte counter as fallback when Content-Length missing.
- `download_youtube` uses `--no-playlist` by default; playlist URLs trigger a confirmation guard requiring explicit `playlist: true/false`
- `download_deviantart` requires an explicit `limit` parameter; omitting it triggers a confirmation guard (default suggestion: 50)
- `read_file` maxLines clamped to 2000, `read_terminal` lines clamped to 500, `search_code` maxResults clamped to 200, `find_files` maxResults clamped to 500 (all via `config/limits.ts`)
- `searchCode`/`findFiles` subprocesses timeout after 15 seconds
- `generate_video` image paths are sandboxed via `validatePath` to prevent path traversal. ComfyUI WebSocket cleanup via try/finally.
- `web_crawl` server-side caps: max 20 pages, max 3 depth (defaults: 5 pages, 1 depth)
- `curl -o`/`-O`/`--output` detected as write operations (not auto-approved as read)
- SSH passwords redacted from session state logs before recording
- Screenshots route validates `id` parameter against path traversal (`..`, `/`, `\`)
- Benchmarks route validates `baseUrl` against hostname allowlist (localhost + known LAN IPs)
- `web_scrape` falls back to `curl -sL` + HTML-to-text extraction when Crawl4AI returns errors (500, timeout). Cloudflare challenge pages detected and rejected. Fallback content prefixed with `[Extracted via fallback]`.
- **Scrape failure warning**: after 3+ consecutive `web_scrape` errors in one request, a system message is injected telling the model not to fabricate answers from search snippets. Also sets `scrapingDegraded` flag on the session.
- `save_memory` tags content with `[UNVERIFIED]` prefix when saved during a scraping outage (session `scrapingDegraded` flag is set), preventing memory pollution with fabricated research.
- **Duplicate tool call detection**: if the same `(toolName, arguments)` already failed in the current request, the retry is short-circuited with an error message instead of re-executing.

**Centralized configuration (`config/limits.ts`):** All safety limits, timeouts, and bounds are defined in a single file with env-var overrides where appropriate. Services import `LIMITS` rather than defining local constants.

### Sub-Agent Capability Delegation

When the active model lacks a capability (e.g., vision), the system can delegate that subtask to a secondary model via a tool call. The primary model calls the tool, a vision-capable model processes the request, and the result is returned as a normal tool response. Spec: `docs/superpowers/specs/2026-03-28-sub-agent-capability-delegation-design.md`

**Vision delegation (`analyze_image`):**
- Service: `server/src/services/visionAgent.ts` — extends `RemoteServiceClient`, fallback chain: melmbox Ollama (`gemma3:4b`) → remote API with vision → null
- Tool: `server/src/tools/analyzeImage.ts` — reads image from disk, calls visionAgent, returns text description
- Definition: `server/src/config/toolDefs/subagent.ts`
- Risk tier: `read` (auto-approved)
- Conditionally injected in `orchestrationPrep.ts` when `!preset.vision` AND (image attached OR message contains image-related keywords)

**Image upload flow (non-vision models):**
- Frontend no longer blocks image uploads for non-vision models
- Backend (`chat.ts` upload route) saves image to disk, appends hint to use `analyze_image` tool
- The model sees the hint and calls `analyze_image` to get a text description of the image
- Vision-capable models still receive the image directly via `image_url` content parts (no delegation)

**Fallback chain (vision):**
1. melmbox Ollama vision model (60s timeout, covers cold load)
2. First remote preset with `vision: true` (30s timeout)
3. Error message returned as tool result

**Research delegation (`delegate_research`):**
- Service: `server/src/services/researchAgentService.ts` — multi-round tool loop using a small tool-calling model. The agent autonomously searches and scrapes pages, returning verified prose findings with source citations.
- Tool: `server/src/tools/delegateResearch.ts` — validates query/depth, calls researchAgent, returns findings
- Definition: `server/src/config/toolDefs/subagent.ts` (`RESEARCH_AGENT_TOOLS`)
- Risk tier: `read` (auto-approved)
- Injected via `research` trigger in `toolRouter.ts` (alongside WEB_TOOLS)
- The model sees `delegate_research` whenever research keywords match and can choose to delegate instead of doing its own search/scrape loop

**Research agent sub-loop:**
1. Checks model availability via Ollama `/api/show`
2. Sends focused system prompt + user query to research model with `internet_search` and `web_scrape` tools
3. Runs up to 6 rounds: model calls tools → tools executed via `executeTool(skipApproval)` → results appended
4. When model stops calling tools, its final content is returned as findings
5. If round limit hit, forces a summary round (no tools, just synthesis)
6. Emits SSE progress via `onProgress` + `markChunkReceived()` per sub-round to prevent stall detection

**Fallback chain (research):**
1. Local Ollama research model (default: `qwen3:1.7b`, CPU, ~200ms/round)
2. melmbox Ollama (default: `qwen3:8b-q4_K_M`, GPU, ~1s/round)
3. null (main model falls back to doing its own search/scrape — tool returns helpful error message)

**Research agent env vars:** `RESEARCH_AGENT_MODEL`, `RESEARCH_AGENT_URL`, `RESEARCH_AGENT_MELMBOX_MODEL`, `RESEARCH_AGENT_MELMBOX_URL`

### Environment Context (`get_system_info`)

On-demand tool that gives the LLM agent access to live environment data. Zero system prompt overhead — tokens only spent when the agent calls it.

**Scopes:** `hardware` | `network` | `services` | `os` | `all`

- **`hardware`** — CPU model, cores, AVX-512, load %; RAM used/total; GPU name, VRAM, temp; disk usage. Calls `collectLocal()` from `resourceCollector.ts`.
- **`network`** — Lists all hosts from `networkRegistry.ts` with live reachability probes (HTTP health check, 3s timeout). Reports each host's role, OS, hardware, and services.
- **`services`** — llama-server status + active preset, remote service probes (Ollama, Qdrant, Meilisearch, Crawl4AI, ComfyUI, SearXNG), connected MCP servers.
- **`os`** — Distro name (from `/etc/os-release`), kernel, shell, Bun/Python versions, Docker status.
- **`all`** — All four sections concatenated, collected in parallel.

**Caching:** 30s TTL in-memory cache. `all` scope populates individual scope caches. Prevents redundant probes during multi-round tool loops.

**Network registry:** Static config at `server/src/config/networkRegistry.ts`. To add a host, append to the `NETWORK_HOSTS` array with `id`, `hostname`, `role`, and `services[]` (each with `name`, `port`, `healthPath`).

### Task Patterns (Context Routing)

Step-by-step guides injected into the system prompt when specific tool triggers or keyword patterns match. Stored in `server/data/task-patterns.json`, loaded lazily by `server/src/config/taskPatterns.ts`.

**Mechanism:** `getMatchedPatterns(message, firedTriggers)` returns matching patterns. Trigger-based matching checks TOOL_TRIGGERS labels. Keyword-based matching (regex in `keywords` field) fires as fallback when no trigger matched — but is suppressed when code-related triggers (`search`) are present.

**Token budget:** Hard cap of 600 tokens (~2,100 chars) across all injected patterns. Patterns are priority-ordered in JSON — first pattern wins when cap is tight.

| Pattern ID | Triggers | Purpose |
|------------|----------|---------|
| `video-generation` | `video` | generate_video workflow |
| `ssh-operations` | `ssh` | SSH connection lifecycle |
| `browser-interaction` | `browser` | browse_web snapshot/ref protocol |
| `web-research` | `research`, `web` + keyword fallback | Multi-step search→scrape→synthesize |
| `download-workflows` | `download`, `youtube`, `deviantart` | Download tool selection |
| `sandbox-code` | keyword only | run_code I/O paths |

### Query Expansion (`queryExpander.ts`)

Generates 2-3 variant search queries using local Granite 4.0 350M (~100-200ms, CPU) when the `web-research` task pattern fires. Queries are appended to the user message as hints — the main model decides which to use.

**Activation:** Only fires for local models (remote presets skipped) when `web-research` pattern matched and the user message is text (not vision multi-part).

**Fallback:** Returns null when Granite 350M is unavailable or the 500ms timeout expires. Main model proceeds with its own single query.

### Adaptive Context Compaction

Three-layer progressive compression pipeline runs before every LLM round. Spec: `docs/superpowers/specs/2026-03-18-adaptive-context-compaction-design.md`

**Layer 1 — Tool Result Aging** (`toolResultAger.ts`): Compresses stale tool results (those the model has already responded to) from ~1,714 tokens to ~250 tokens. Uses local Granite 4.0 350M for semantic compression (~100ms) when available, falling back to head/tail truncation. Saves ~26K tokens in a 6-round tool session.

**Layer 2 — Rolling Conversation Compaction** (`conversationCompactor.ts`): When history exceeds 60% of the soft context budget (`softContextBudget` on preset, default: `contextSize / 2`), merges old turns into a rolling summary. The summary is a `role: "user"` message with `[Conversation summary` sentinel prefix, placed after the system prompt. Always exactly one summary — each cycle absorbs the previous.

**Layer 3 — Smart Trim** (`contextManager.ts`): Existing last-resort drop logic. Rarely activates with Layers 1+2 in place.

**Local Summarizer** (`localSummarizerService.ts`): Granite 4.0 350M running via local Ollama on port 11434. Initialized on server startup (auto-starts Ollama if needed, warms the model). Uses <1GB RAM on CPU, ~100ms latency, zero GPU contention with the main llama-server. Env overrides: `LOCAL_SUMMARIZER_MODEL`, `LOCAL_OLLAMA_PORT`, `LOCAL_OLLAMA_URL`.

**Summarizer fallback chain (Layer 1 tool aging):**
1. Local Granite 4.0 350M via `summarizeLocal350M()` with 300ms race (~100ms typical)
2. Head/tail truncation (0ms, `[... omitted ...]` split)

**Summarizer fallback chain (Layer 2 compaction):**
1. Local Granite 4.0 350M via `summarizeLocal350M()` with 1s race (~100-200ms typical)
2. melmbox Qwen3 8B via `summarizeText()` with 3s race (~1-3s warm)
3. Local 9B model via `summarizeLocal()` with 3s race (only during compaction mode when LLM slot is free)
4. Head/tail truncation (0ms, `[... compacted ...]` split)

**Summarizer fallback chain (`summarizeText` API):**
1. Local Granite 4.0 350M for inputs ≤400 chars (~100ms)
2. melmbox Qwen3 8B for longer inputs (~1-3s warm)

**Key config:** `ModelPreset.softContextBudget` — compaction triggers at 60% of this value. Set to `contextSize / 2` on all local presets. Omitted on remote presets (compaction disabled).

### 3D Memory Graph

Real-time 3D force-directed graph showing conversation context, memory, and semantic relationships. Built with `react-force-graph-3d` + Three.js + `d3-force-3d`. Full library API reference: `docs/3D-GRAPH-REFERENCE.md`.

**Architecture:**
- Backend: `server/src/services/memoryGraphService.ts` — `buildMemoryGraph()` builds nodes/links from conversation history + Qdrant memories + embeddings
- Frontend: `src/components/memory-graph/MemoryGraphView.tsx` — 3D rendering with custom Three.js node objects
- Data types: `src/components/memory-graph/memoryGraphData.ts` — node/link interfaces, colors, size helpers
- API: `POST /api/system/memory-graph` — receives `{ history, currentMessage }`, returns `{ nodes, links, stats }`

**Node types** (each rendered with a distinct Three.js geometry + wireframe halo):
| Type | Geometry | Color | Description |
|------|----------|-------|-------------|
| `system` | `OctahedronGeometry` (diamond) | `#a855f7` purple | System prompt |
| `user` | `BoxGeometry` (cube) | `#3b82f6` blue | User messages |
| `assistant` | `IcosahedronGeometry` (20-face) | `#14b8a6` teal | Assistant responses |
| `tool` | `TorusGeometry` (ring) | `#10b981` green | Tool calls/results |
| `memory` | `DodecahedronGeometry` (crystal) | `#06b6d4` cyan | Qdrant semantic memories |

**Link types:** `sequence` (chronological, thin grey), `similarity` (cosine > 0.6, amber with particles), `memory-link` (cosine > 0.35, cyan).

**Key behaviors:**
- Position-preserving merge: new nodes animate in (600ms cubic ease-out with emissive glow) while existing nodes retain force-engine positions
- Enclosed grid cube: 6 `THREE.GridHelper` faces (2000×2000, dark blue-grey) form a 3D spatial backdrop
- Force tuning: charge strength `-150`, link distance `60`, `d3AlphaDecay: 0.04`, `d3VelocityDecay: 0.3`
- Node click dispatches `ta:scroll-to-message` to scroll chat to the corresponding message
- Stats overlay shows context budget usage, message kept/total, embedding/Qdrant status
- Debounced fetch on message changes + post-response refresh via `ta:message-complete` event

**Component files:**
- `MemoryGraphView.tsx` — main graph + grid + animation + data fetching
- `MemoryLegend.tsx` — collapsible legend (node shapes + link colors)
- `MemoryStatsOverlay.tsx` — bottom-left context budget + service status
- `MemoryDetailPanel.tsx` — right-side node detail on click (icon, tokens, relevance bar, content)
- `MemoryGraphView.module.css` — styles for legend, stats, detail panel, animations

**Backend graph builder** (`memoryGraphService.ts`):
1. Groups messages via `buildGroups()` from `contextManager.ts`
2. Batch-embeds group texts via melmbox Ollama (`embedTexts()`)
3. Computes pairwise cosine similarity → similarity links (> 0.6 threshold)
4. Fetches recent Qdrant memories (`memoryService.listRecent(20)`)
5. Links memories to conversation groups (> 0.35 threshold, guaranteed ≥1 link per memory)
6. Simulates smart-trim kept/dropped status for visual opacity

### 2D Knowledge Map

Interactive architecture visualization built with React Flow (`@xyflow/react`). Shows the live system topology: LLM model, system prompt sections, context management layers, tool groups, and MCP servers.

**Architecture:**
- Data: `src/components/knowledge-map/knowledgeMapData.ts` — `buildGraph()` transforms API data into React Flow nodes/edges with a compact tree layout
- Node: `src/components/knowledge-map/KMapNode.tsx` — horizontal node component with colored category square, poly icon, label + detail
- Icons: `src/components/knowledge-map/polyIcons.tsx` — 14 inline SVG components from glyphs-poly icon set with parameterized dual-color fills
- View: `src/components/knowledge-map/KnowledgeMapView.tsx` — React Flow canvas with hover highlighting, click-to-select detail panel, minimap
- API: `GET /api/system/knowledge-map` — returns live LLM status, melmbox service health, MCP server tools, registered tool count

**Layout:** Compact bottom-up tree — root (LLM model) at bottom, branches grow upward. Leaf children arrange in a 3-column grid to prevent horizontal overflow. Branch children (with subtrees) get their own row above the leaf grid.

**Node categories** (each with a distinct color):
| Category | Color | Nodes |
|----------|-------|-------|
| `llm` | amber `#f59e0b` | Model (root) |
| `system` | violet `#a855f7` | System Prompt, Formatting Rules, Session State, Memory Context, Repomap, CLI Tools, SSH Context, Terminal Context |
| `context` | blue `#3b82f6` | Context Manager, Tool Result Ager, Compactor, Embeddings, Knowledge Base |
| `tools` | emerald `#10b981` | Tool System, Core Tools, Code Search, Memory, Web Tools, Browser, SSH Tools, Download, YouTube, System Info, Video Gen, Diagram, Knowledge |
| `mcp` | cyan `#06b6d4` | Dynamic MCP server nodes (one per connected server) |

**Behaviors:** Hover highlights connected nodes and dims others. Click opens detail panel with description, status, and component list. Live status from melmbox probes (embedding/summarizer online/offline). Polls every 30s + instant refresh on model state changes.

### Chat Streaming UX

**Typing indicator:** When `isStreaming && !hasAnyContent` (waiting for first token), three pulsing teal dots appear in the assistant message (`ChatMessage.module.css:typingIndicator`). Replaces the previous empty message state during TTFT.

**Scroll-to-bottom button:** Floating circular FAB appears when user scrolls >200px from bottom (`ChatMessages.tsx:scrollToBottom`). Auto-hides when auto-scroll kicks in. Entrance animation: 150ms fade+translate.

**Auto-scroll throttle:** During streaming, scroll-to-bottom fires at most every 150ms (was every RAF frame). Approvals force-scroll immediately. Throttle state tracked via `lastScrollTime` ref with scheduled fallback timeout.

**Store flush throttle:** `streamCallbacks.ts:scheduleFlush` uses `setTimeout(80ms)` instead of `requestAnimationFrame` (~16ms). Reduces Zustand store allocations from ~200/response to ~40/response. Field renamed from `rafId` to `flushTimerId`.

**Tool call round numbers:** Each `tool_calls` SSE event increments a `toolRound` counter in `StreamState`. Round number stored on each `InlineToolCall`. "Round N" dividers appear between tool call groups from different rounds in `ChatMessage.tsx`.

**Quick approve:** Pending tool calls show a teal checkmark `ActionIcon` directly on the collapsed header row (`ToolCallInline.tsx`). `e.stopPropagation()` prevents toggling the collapse. Deny button remains in expanded detail only.

**Data URL stripping:** `chatService.ts:serializeHistory` replaces `data:image/*` URLs with `"[Image was attached to this message]"` text placeholders before serialization. Prevents re-sending ~1.3MB per image on every subsequent request.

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

### Code Block Rendering

Markdown rendering uses **Streamdown** v2.4.0 with **Shiki** v4.0.2 for syntax highlighting (30 languages, vitesse dark/light themes). Code blocks are enhanced post-render via MutationObserver in `StreamingMarkdown.tsx`.

**Built-in features** (via Streamdown):
- Syntax highlighting (Shiki plugin: `shikiHighlighter.ts`)
- Language label in header
- Copy button (hover on desktop, always on mobile)
- Download button (`controls.code.download = true`)
- Line numbers (CSS counters — Streamdown renders counter classes, we provide the CSS since no Tailwind)

**Custom enhancements** (injected via MutationObserver on `[data-streamdown="code-block"]`):
- **Word wrap toggle** — per-block button in header + global default in Settings → General (`uiStore.codeWordWrap`). Sets `data-word-wrap` attribute on code-block-body.
- **Collapsible blocks** — chevron toggle on blocks >15 lines. Sets `data-collapsed` attribute with CSS max-height transition.
- **Run in terminal** — for bash/sh/shell blocks. Sends code to active terminal via `uiStore.sendToTerminal` callback (set by `useTerminal` hook).
- **Diff highlighting** — `\`\`\`diff` blocks get green/red line backgrounds via `.diff-add`/`.diff-remove` CSS classes added to line spans.
- **Scroll overflow indicator** — gradient fade on right edge when code overflows horizontally. Sets `data-overflow-right` attribute.

**Markdown preprocessing** (`markdownNormalizer.ts`): 10 regex passes fixing LLM formatting issues (missing blank lines, broken headers, malformed fences, bare URL auto-linking). Runs during streaming (<0.1ms).

**Mermaid diagrams** (`mermaidSanitizer.ts`): Full sanitization pipeline (emoji stripping, arrow fixing, type upgrading, subgraph collision detection). Custom toolbar via MutationObserver (copy, download SVG, open in panel).

**Component files:**
- `StreamingMarkdown.tsx` — main renderer + MutationObserver enhancements
- `StreamingMarkdown.module.css` — all markdown/code block/mermaid styling
- `shikiHighlighter.ts` — Shiki plugin with async callback support for streaming
- `markdownNormalizer.ts` — LLM output fixup (streaming-safe)
- `mermaidSanitizer.ts` — Mermaid diagram repair (post-stream only)

**Settings Toolbox tab** (`SettingsDrawer.tsx` → "Toolbox" tab, replaces "Connections"):
- `ToolBudgetBar` — progress bar showing loaded/cap tool count + trigger badges from last message
- `BuiltinToolsSection` — expandable list of keyword-triggered tool groups with `[active]`/`[cond.]`/`[remote]` badges
- `ExternalSourceSettings` — unified MCP servers + CLI tools list with consistent card design, single add modal with type toggle
- `InfrastructureSettings` — SSH hosts + active connections (collapsed by default)

**Inference Tuning** (`InferenceTuning.tsx` — collapsible section in Local model panel):
- Per-preset parameter overrides (GPU layers, context size, batch size, sampling, etc.)
- Overrides persisted to `server/data/preset-overrides.json` via `PUT /api/llama/overrides/:presetId`
- Debounced auto-save (600ms) with "Restart to apply" button when dirty
- **Incompatibility guards:** Spec decoding is disabled (with tooltip) when native tool calling is active, vision model (mmproj) is loaded, or `useModelTemplate` is set. The `data-disabled` attribute dims the row.
- Base values from `GET /api/llama/overrides?presetId=` include `specType`, `temperature`, `repeatPenalty`, `topP`, `minP`, `mmproj`, `useModelTemplate` — shown as placeholders instead of "default".

**Settings Agents tab** (`AgentsPanel.tsx`):
- Shows 6 sub-agent models grouped by host (Local Ollama / melmbox)
- Each agent card: name, description, searchable model dropdown (populated from Ollama `/api/tags`)
- Model sizes shown in dropdown options (right-aligned, faded)
- Status dot on host group header (online/offline via Ollama `/api/show` probes)
- Changes persisted to `server/data/agent-config.json` (atomic writes, requires server restart)
- Reset button per-agent when overridden from default
- Backend: `server/src/routes/agents.ts` — `GET /api/agents`, `GET /api/agents/ollama-models?host=`, `PUT /api/agents/:id`, `DELETE /api/agents/:id`

**Settings General tab** — Terminal section:
- Theme selector — 8 presets (Default, Dracula, Nord, Monokai, Catppuccin, Solarized, Tokyo Night, Gruvbox)
- Font size selector — 10-20px
- Both apply live to running terminal via `useUIStore` subscription in `useTerminal.ts`
- Theme definitions: `src/components/terminal/terminalThemes.ts`

### Terminal Panel

Web terminal using **xterm.js 5.5.0** with PTY I/O via WebSocket (`/ws/terminal/:convId`).

**Addons loaded:**
| Addon | Package | Purpose |
|-------|---------|---------|
| FitAddon | `@xterm/addon-fit` | Auto-resize to container |
| WebLinksAddon | `@xterm/addon-web-links` | Clickable URLs |
| WebglAddon | `@xterm/addon-webgl` | GPU-accelerated rendering (canvas fallback) |
| Unicode11Addon | `@xterm/addon-unicode11` | Proper emoji/CJK character widths |
| LigaturesAddon | `@xterm/addon-ligatures` | JetBrains Mono font ligatures |
| SearchAddon | `@xterm/addon-search` | Ctrl+Shift+F search with highlight |
| ImageAddon | `xterm-addon-image` | Inline image rendering (Sixel/iTerm2/Kitty) |

**Terminal search** (`TerminalSearch.tsx`): Ctrl+Shift+F toggles overlay in top-right corner. Incremental search-as-you-type with amber highlights. Enter/Shift+Enter for next/prev, Escape to close.

**Live theming:** Terminal reads `terminalTheme` and `terminalFontSize` from `uiStore`. A Zustand `subscribe()` in `useTerminal.ts` applies changes instantly to the running xterm instance without restart.

**Component files:**
- `Terminal.tsx` — wrapper with search overlay + distro watermark
- `TerminalSearch.tsx` + CSS — search overlay component
- `terminalThemes.ts` — 8 ITheme preset definitions

### External Services

All optional — the app works without them but loses smart trimming, memory, and web search. Hosts defined in `server/src/config/networkRegistry.ts`.

**localhost** — local workstation:
- **Ollama (local)** (11434) — Granite 4.0 350M for fast summarization (~100ms). Auto-started by `localSummarizerService.ts` on server boot. Uses <1GB RAM on CPU, zero GPU contention.

**melmbox** (192.168.30.50) — inference server, NixOS 25.05, RTX 4070 Ti SUPER:
- **Ollama** (11434) — embeddings (pplx-embed-v1-0.6b) + summarizer (qwen3:8b)
- **Qdrant** (6333) — vector database for semantic memory and knowledge base
- **Meilisearch** (7700) — web content search index
- **Crawl4AI** (11235) — web scraping MCP server
- **ComfyUI/LTX** (8188) — LTX-2.3 image-to-video generation
- **MeTube** (8081) — media download utility

**raidbox** (192.168.20.2) — network appliance:
- **Gitea** (3032) — Git service with REST API
- **SearXNG MCP** (3000) — internet search (StreamableHTTP)

**Other:**
- **Airis MCP Gateway** (9400) — unified gateway for 25+ MCP servers

**CLI auto-provisioning:** On startup, `cliToolLayer.init()` auto-provisions `ocli` profiles for any network service with an `apiSpecPath` that passes a health check and has a valid OpenAPI spec. Auto-provisioned profiles are read-only by default and cleaned up when their service becomes unreachable. Currently provisions: Gitea (raidbox), Meilisearch (melmbox), Qdrant (melmbox).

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
- **SSE event types**: `tools`, `content`, `thinking`, `tool_calls`, `tool_result`, `tool_executing`, `usage`, `fallback`, `rate_limit`, `auth_error`, `error`, `[DONE]`.

## Known Issues

- **Spec decoding + jinja crash**: ik_llama.cpp SIGABRT (exit 134) when `--spec-type ngram-mod` + `--jinja`. `presetToArgs()` skips spec decoding when `nativeToolCalling=true`, when `mmproj` is set (vision model loaded), or when `jinja + useModelTemplate` is set (e.g. Foundation-Sec which uses `--jinja` for its native template but not for tool calling).
- **Qwen3.5 grammar engine crash with native tool calling (FIXED 2026-03-21)**: ik_llama.cpp crashes with `Unexpected empty grammar stack after accepting piece: =int` when Qwen3.5 models use `--reasoning-format deepseek` + `--jinja` + native tool calling (grammar-constrained JSON). The crash occurs during content→tool_call transition. Fixed: disabled `nativeToolCalling` on all local Qwen3.5 presets — tools are now injected via XML in the system prompt instead of grammar-constrained JSON. Side benefit: speculative decoding (`--spec-type ngram-mod`) is re-enabled since it's only incompatible with native tool calling.
- **CUDA fusion crash on Blackwell (FIXED 2026-03-17)**: ik_llama.cpp CUDA fusion causes illegal memory access on sm_120 GPUs (RTX 5060 Ti, 5070 Ti, 5090). Fixed: `-cuda fusion=0` added to `presetToArgs()`. See ik_llama.cpp issues #895, #1334.
- **Secure Boot + nvidia-uvm**: After Secure Boot key resets, `nvidia-uvm` module needs re-signing with MOK key at `/var/lib/shim-signed/mok/`. Without it, `cuInit()` returns error 999 and the model falls back to CPU (~7 t/s vs ~84 t/s). Sign with: `sudo /usr/src/linux-headers-$(uname -r)/scripts/sign-file sha256 /var/lib/shim-signed/mok/MOK.priv /var/lib/shim-signed/mok/MOK.der <module.ko>`
- **MCP tool call timeout (FIXED 2026-03-18)**: `mcpClient.callTool()` had no timeout — Crawl4AI scraping a slow page could block the orchestrator indefinitely. Fixed: 60s `Promise.race` timeout in `callTool()`.
- **Health monitor false-positive restart (FIXED 2026-03-18)**: Multi-tool rounds (30s+ of web scraping) triggered `[llama-health] inference stuck` because `markChunkReceived()` was only called on content chunks, not during tool execution or compaction. Fixed: added `markChunkReceived()` calls after tool completion and after compaction phase in `chatOrchestrator.ts`.
- **Tool result ager summarizer blocking (FIXED 2026-03-18)**: `toolResultAger.ts` called melmbox summarizer (15s timeout) + local 9B (10s timeout) between rounds, adding 25s+ blocking when services were cold. Fixed: replaced with instant `truncateContent()` — the model already consumed the full result in the previous round.
- **Frontend SSE reader connection leak (FIXED 2026-03-20)**: `chatService.ts:readSSEStream` never called `reader.cancel()` on abort/error. Aborted streams leaked TCP connections; after ~6 leaks the browser's per-origin connection limit caused all subsequent `fetch("/api/chat")` to hang forever. Fixed: added `reader.cancel()` in a `finally` block.
- **Remote stream hangs forever (FIXED 2026-03-20)**: `chatOrchestrator.ts` had no stall timeout or round timeout for remote API requests. A stalled remote API permanently locked the conversation. Fixed: added `REMOTE_STALL_TIMEOUT_MS=120s` and `REMOTE_ROUND_TIMEOUT_MS=300s`.
- **VRAM overflow on Q8 65K presets (FIXED 2026-03-20, REVISED 2026-04-01)**: Q8_0 presets with `contextSize: 65536` and `gpuLayers: 40` exceeded 16GB VRAM when KV cache fills. Original fix: reduced `gpuLayers` to 28 via `Q8_65K_OVERRIDES` — but this offloaded 12 layers to CPU, dropping generation from ~80 t/s to ~5 t/s (unacceptable). Revised fix: reduced `contextSize` to 32768 instead, keeping all 40 layers on GPU. `Q8_65K_OVERRIDES` still used by omnicoder-9b-q8.
- **Approval timeout causes false restart (FIXED 2026-03-20)**: Tool approval timeout was 300s (5 min) but health monitor stall detection fires at 30s. Users taking >34s to approve would trigger a false-positive llama-server restart. Fixed: reduced timeout to 60s, added 10s heartbeat interval calling `markChunkReceived()` during the approval wait.
- **Delete conversation doesn't abort stream (FIXED 2026-03-20)**: Deleting a conversation while streaming left the SSE stream running, leaking connections and writing to deleted state. Fixed: `deleteConversation` and `clearAllConversations` now call `abortStream()`/`abortAllStreams()` before removing.
- **Retry/fallback omits AbortSignal (FIXED 2026-03-20)**: Auto-restart retry and local fallback `streamChatCompletion` calls didn't pass `roundAbortCtrl.signal`, bypassing the round timeout. Fixed: signal now passed on all retry paths.

- **Spec-decode + mmproj VRAM overflow (FIXED 2026-03-30)**: `FORCE_XML_TOOLS=1` re-enabled ngram-mod spec-decode on vision presets (Q8_0 + 65K + mmproj), pushing VRAM over 16 GB → SIGSEGV (exit 139). Fixed: `presetToArgs()` now skips spec-decode when `preset.mmproj` is set.
- **Auto-restart GPU cooldown race (FIXED 2026-03-30)**: `AUTO_RESTART_COOLDOWN_MS` was 3s — shorter than NVIDIA GPU memory release (3-10s). Fixed: increased to 8s.
- **Infinite crash-loop on auto-restart (FIXED 2026-03-30)**: No crash-loop detection — a model crashing after >10s restarted indefinitely. Fixed: `_scheduleAutoRestart()` checks `CrashTracker.recentCount(60s)` and refuses restart after 3 crashes in 60s.
- **portGuard races with GPU memory release (FIXED 2026-03-30)**: `ensurePortFree()` waited only 3s after killing a stale process. Fixed: `PORT_FREE_TIMEOUT_MS` increased to 10s, `KILL_GRACE_MS` to 6s.
- **Operation lock has no aggregate queue timeout (FIXED 2026-03-30)**: Multiple rapid swap/restart calls queued indefinitely. Fixed: `AsyncLock` now caps queue depth at 2 — 3rd concurrent caller rejected immediately.
- **Missing file existence checks before spawn (FIXED 2026-03-30)**: `_startInner()` never verified binary/model/mmproj files existed before `Bun.spawn()`. Fixed: `existsSync()` checks with clear error messages before spawn.
- **Non-atomic preset-overrides.json writes (FIXED 2026-03-30)**: `writeFileSync()` with no backup — partial write corrupts all config. Fixed: write-to-tmp → backup → atomic `renameSync` pattern, plus corrupt JSON recovery in `loadOverrides()`.

- **MCP fetchTools timeout (FIXED 2026-03-30)**: `mcpClient.ts` `fetchTools()` had no timeout. Fixed: 30s `Promise.race` timeout (`FETCH_TOOLS_TIMEOUT_MS`) with graceful degradation (returns empty tool list on timeout).

- **Frontend stale timeout kills ComfyUI startup (FIXED 2026-04-01)**: Frontend `readSSEStream` stale detection was 90s — shorter than ComfyUI startup (90-150s). `ltxService.ensureRunning()` emitted only one progress event before the entire startup sequence, so no SSE data arrived for 90s+. Fixed: `ensureRunning()` now accepts `onProgress` callback with heartbeats every 15s during health polling. Frontend stale timeout bumped to 180s.
- **Round timeout kills video generation (FIXED 2026-04-01)**: `LOCAL_ROUND_TIMEOUT_MS` (120s) aborted the signal passed to `generate_video` during ComfyUI inference (which takes 2-5 minutes). The model retried 5+ times, each attempt cancelled at 120s. Fixed: `createRoundAbortController` now exposes `resetTimer()`. Tool progress heartbeats (via `onProgress`) reset the round timeout countdown, so long-running tools that prove liveness extend their deadline. `generate_video` risk tier also changed from `execute` to `read` (auto-approved) since it runs in a sandboxed ComfyUI container.

### Remaining Known Issues

(No critical known issues at this time.)

### Crash Diagnostics

`GET /api/llama/status` returns `crashHistory[]` — last 10 crash records with exit code, signal name, uptime, and preset. Llama-server stderr lines matching crash patterns (`error`, `fatal`, `abort`, `CUDA error`, `illegal memory`) are promoted to `log.warn()`. Crash history is now also surfaced in the ModelPanel UI when the model is in error state (signal name, uptime, preset, expandable history list).

### Frontend TypeScript

The `tsc` binary for frontend checks: `./node_modules/.bun/typescript@5.9.3/node_modules/typescript/bin/tsc --noEmit -p src/tsconfig.json`

## Maintenance Rules

- **CLAUDE.md must stay in sync with the codebase.** When adding, removing, or renaming tools, API routes, presets, tool groups, keyword triggers, risk tiers, or safety guardrails — update the corresponding section in this file. The tool system table, API routes table, tool safety guardrails section, and known issues list must always reflect the current implementation. Stale documentation causes models to hallucinate tool names and miss safety constraints.
