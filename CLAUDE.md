# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Build & Run Commands

```bash
# Install dependencies (workspace root — installs server + frontend)
bun install

# Start both — frontend HMR via Vite, backend NO auto-reload (plain bun run)
bun run dev

# Start both — frontend HMR via Vite AND backend auto-restart via bun --watch
# Prefer this during active backend work.
bun run dev:hot

# Server only (plain, port 3000 — NO auto-reload)
bun run dev:server

# Frontend only (Vite HMR, port 5173)
bun run dev:client

# Run server tests (deterministic; *.test.ts only — *.live.ts skipped by filename convention)
cd server && bun test

# Run a single test file
cd server && bun test src/__tests__/config/modelPresets.test.ts

# Inner-loop scripts (added 2026-04-24)
cd server && bun run test:fast        # bun test --bail (stops on first failure)
cd server && bun run test:watch       # bun test --watch
cd server && bun run test:changed     # tests whose files appear in `git diff`

# Run live integration tests (real HuggingFace + melmbox Ollama; fail loudly if unreachable)
cd server && bun run test:live

# Run shared-schema tests (Zod round-trip against live HF fixtures)
cd shared && bun test

# Type check
cd server && bun run typecheck        # backend
cd src && bun run typecheck            # frontend

# Lint CSS modules (warn-mode baseline; 0 errors, 58 known warnings)
cd src && bun run lint:css
cd src && bun run lint:css:fix         # auto-fix what stylelint can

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

**Monorepo** with three Bun workspaces:
- `server/` — Backend (Bun + Hono + TypeScript). Entry: `server/src/index.ts`
- `src/` — Frontend (React 19 + Mantine 8 + Vite 6). Entry: `src/main.tsx`
- `shared/` — `@bonobo/shared-schemas` (workspace-local, not published). Zod schemas + live HuggingFace fixtures for the modelPortal API surface. Both `server/` and `src/` depend on it via `workspace:*`. See `shared/README.md`.

The `@bonobo/ui` component library lives in its own repo at `http://192.168.20.2:3032/m0nkey/bonobo-ui` (Gitea). The host resolves it from Verdaccio (`@bonobo/ui@^0.7.14`) for build-time imports, and from Gitea release assets via `/api/bonobo-ui/*` proxy for the runtime `/components` federation viewer. See Component Library section.

The frontend is a SPA that communicates with the backend via:
- **HTTP** `/api/*` — REST endpoints (Hono routes)
- **WebSocket** `/ws/terminal/:convId` — terminal PTY I/O
- **WebSocket** `/ws/approval/:convId` — tool approval flow
- **SSE** via `POST /api/chat` — streaming chat responses

Vite proxies `/api` and `/ws` to the backend in dev mode.

### Test Directory (`server/src/__tests__/`)

All backend tests live in `server/src/__tests__/`, mirroring the source tree layout. For example, `server/src/services/chat/chatOrchestrator.ts` is tested by `server/src/__tests__/services/chat/chatOrchestrator.test.ts`. Run individual tests with `cd server && bun test src/__tests__/<path>.test.ts`.

### Config Data (`server/data/`)

Static configuration data lives in JSON files with formal JSON schemas. TypeScript loaders in `server/src/config/` read these files and export typed objects.

| JSON file | Schema | TS loader | Description |
|-----------|--------|-----------|-------------|
| `model-presets.json` | `schemas/model-presets.schema.json` | `config/modelPresets.ts` | Model presets with `$base` inheritance + `${HOME}` interpolation |
| `tool-definitions.json` | `schemas/tool-definitions.schema.json` | `config/toolDefs/index.ts` | All 42 tool definitions in a single flat array; entries carry `title`, `category` (10-bucket enum), `riskTier`, optional `annotations` (MCP-style hints) + `deprecated`. Backward-compat per-bucket named exports preserved on the loader; see Phase 2 follow-up. |
| `network-hosts.json` | `schemas/network-hosts.schema.json` | `config/networkRegistry.ts` | Network hosts and services |
| `limits.json` | `schemas/limits.schema.json` | `config/limits.ts` | Operational limits (env vars override at runtime) |
| `language-map.json` | `schemas/language-map.schema.json` | `config/languageMap.ts` | File extension to language mapping |
| `video-models.json` | `schemas/video-models.schema.json` | `config/videoModels.ts` | Video model definitions |
| `task-patterns.json` | `schemas/task-patterns.schema.json` | `config/taskPatterns.ts` | Step-by-step guides injected by trigger |
| `preset-overrides.json` | `schemas/preset-overrides.schema.json` | `config/presetOverrides.ts` | Runtime preset parameter overrides |

### Services Directory (`server/src/services/`)

Services are organized into domain-specific subdirectories:

| Directory | Purpose | Key files |
|-----------|---------|-----------|
| `chat/` | Chat orchestration pipeline — streaming, context compression, round execution | `chatOrchestrator.ts`, `roundExecutor.ts`, `orchestrationPrep.ts`, `fallbackRouter.ts`, `streamInterceptor.ts`, `contextManager.ts`, `conversationCompactor.ts` |
| `llama/` | Local LLM process management, updates, auto-tuning, HTTP client. **Import from the barrel `services/llama/index.ts`** outside this folder; deep imports are reserved for tests. | `index.ts` (barrel), `process/` (llamaManager + spawnArgs + nativeToolsProbe + portGuard + healthMonitor + crashTracker + processRunner), `updater/` (ikLlamaUpdater + buildManager + download + installer + versionMetadata + sourceBuild), `tuning/` (autoTuneService + autoTuneDb), `client/` (llmService) |
| `metrics/` | Host resource metrics — local + melmbox SSH (CPU, RAM, GPU, disk) | `resourceCollector.ts` |
| `tools/` | Tool routing, execution, safety, CLI-as-Tool layer | `toolExecutor.ts`, `toolRouter.ts`, `commandRisk.ts`, `cliToolLayer.ts`, `runAsUser.ts`, `sandbox.ts` |
| `ssh/` | SSH subsystem — connections, SFTP, tunnels, host detection | `sshManager.ts`, `sshConfigParser.ts`, `sshTunnelManager.ts`, `sshTypes.ts` |
| `mcp/` | MCP protocol — client, connection management, tool dispatch | `mcpClient.ts`, `mcpConnectionManager.ts`, `mcpToolAdapter.ts`, `mcpToolDispatch.ts` |
| `knowledge/` | Knowledge & memory — ports, clients, RAG pipeline, embeddings, memory graph | `ports/{EmbeddingProvider,VectorStore,types}.ts`, `clients/{ollamaEmbeddings,qdrantStore,qdrantBackfill}.ts`, `memory/memoryStore.ts`, `lifecycle.ts`, `memoryService.ts` (shim), `knowledgeService.ts`, `memoryGraphService.ts`, `knowledgeIndex.ts` |
| `agents/` | Sub-agent delegation — research, diagrams, vision | `researchAgentService.ts`, `mermaidAgentService.ts`, `visionAgent.ts`, `agentConfigService.ts` |
| `stores/` | SQLite-backed data persistence | `sqliteStore.ts`, `toolResultStore.ts`, `projectStore.ts`, `benchmarkResultStore.ts`, `speedTestDb.ts` |
| `skills/` | SKILL.md consumption — explicit import, semantic retrieval, adversarial sanitizer, drift detection | `skillBootstrap.ts`, `skillLoader.ts`, `skillStore.ts`, `skillRetriever.ts`, `skillSanitizer.ts`, `skillBundleHash.ts`, `skillScriptGate.ts`, `skillQdrant.ts`, `circuitBreaker.ts` |
| `guidance/` | Shared 1,200-token budget enforcer for built-in task patterns + imported skill bodies | `budget.ts` |
| _(root)_ | Standalone services — auth, session, summarization, system prompt, PTY | `auth.ts`, `sessionState.ts`, `systemPrompt.ts`, `summarizerService.ts`, `localSummarizerService.ts`, `telemetryCollector.ts` |

**Knowledge module layout (Phase 2 refactor):** Transport is split from policy:
- `ports/` — interface contracts (`EmbeddingProvider`, `VectorStore`, `MemoryRecord`/`MemoryMetadata` discriminated union)
- `clients/` — concrete impls (`ollamaEmbeddings`, `qdrantStore`, `qdrantBackfill`)
- `memory/memoryStore.ts` — embed-then-store wrapper
- `lifecycle.ts` — composition root with init/shutdown + test seams (`setMemoryStoreForTesting`)
- `memoryService.ts` — backward-compat singleton shim that delegates via `getMemoryStore()`. Plan 3 retires this shim by migrating each caller off it.

### Shape validation — modelPortal routes

All modelPortal routes (`server/src/routes/models.ts`) emit bodies through `jsonValidated(c, schema, body)` at `server/src/lib/jsonValidated.ts`. The helper `.safeParse`s the body against the matching `@bonobo/shared-schemas` schema before it hits the wire. On failure: structured `{"event":"schema-drift","endpoint":"...","direction":"egress","issues":[...]}` log line + `HttpError(500)` — there is no path that silently ships a malformed body.

Service functions (`searchModels`, `getRepoInfo`, `getRepoTree`) also `.parse()` HuggingFace responses against the ingress schemas in `@bonobo/shared-schemas/hfIngress`. Ingress and egress schemas are deliberately separate — HF adding a field doesn't force a coordinated client bump.

Frontend `src/services/modelPortalApi.ts` mirrors this: every `withHint(res, schema)` call runs `.safeParse` on the response; on failure throws `PortalError{kind:"shape-drift"}` which the store catches and surfaces via `<ShapeDriftBanner>` at the top of the Models panel. The pattern is modelPortal-only today; other routes (`/api/llama/*`, `/api/ssh/*`, etc.) still use the `fetchJson<T>` unchecked cast at `src/services/api.ts:56` — deferred.

Full history + extension recipe: `docs/superpowers/plans/2026-04-23-test-suite-reliability-roadmap.md` + `shared/README.md`.

### Tools Directory (`server/src/tools/`)

Tool implementations are organized into domain-specific subdirectories. Each file calls `registerTool()` on import; the barrel `tools/index.ts` imports all of them.

| Directory | Purpose | Files |
|-----------|---------|-------|
| `core/` | Shell execution, file I/O, sandboxed code | `execCommand`, `execScript`, `batchCommands`, `readTerminal`, `readFile`, `writeFile`, `runCode` |
| `codeSearch/` | Code navigation and search | `searchCode`, `findFiles`, `searchCodeStructural`, `listSymbols` |
| `web/` | Web scraping, crawling, browsing, search | `webScrape`, `webSearch`, `webCrawl`, `browseWeb`, `internetSearch`, `searchWebIndex`, `crawl4aiUtils` |
| `memory/` | Recall and persistence | `saveMemory`, `searchMemory`, `searchKnowledge`, `searchToolResults` |
| `download/` | Media downloads | `downloadFile`, `downloadYoutube`, `downloadDeviantart` |
| `ssh/` | Remote operations | `sshConnect`, `sshRun`, `sshScript`, `sshReadFile`, `sshWriteFile`, `sshTunnel`, `sshListConnections`, `sshDisconnect` |
| `system/` | System diagnostics and updates | `systemInfo`, `checkLlamaUpdates` |
| `video/` | Video generation and ComfyUI workflows | `generateVideo`, `comfyuiWorkflow`, `comfyuiProgress`, `framepackWorkflow` |
| `diagram/` | Diagram generation | `generateNetworkDiagram`, `generateDiagram` |
| `mcp/` | MCP tool discovery and connection | `discoverTools`, `connectMcpServer` |
| `meta/` | Meta-tools for dynamic discovery | `findTool`, `callTool` |
| `agents/` | Sub-agent delegation | `analyzeImage`, `delegateResearch` |
| _(root)_ | Shared utility + barrel | `pathGuard.ts`, `index.ts` |

### Request Flow (Chat)

```
ChatInput → POST /api/chat → chat.ts → chat/chatOrchestrator.ts
  → chat/orchestrationPrep.ts (assemble context via contextBuilders.ts)
  → systemPrompt.ts (build prompt, inject tools or use native API; planMode=true appends Plan-First Workflow block after systemPromptExtra and before taskPatterns)
  → tools/toolRouter.ts (select tools by keyword matching + trigger carry-forward)
  → taskPatterns.ts (inject step-by-step guides when triggers match)
  → services/skills/skillRetriever (semantic top-3 → guidance/budget)
  → queryExpander.ts (expand search queries via Granite 350M when web-research fires)
  → PER-ROUND LOOP (up to 10 rounds):
    → chat/toolResultAger.ts (Layer 1: compress stale tool results)
    → chat/conversationCompactor.ts (Layer 2: rolling summary if >60% soft budget)
    → chat/contextManager.ts (Layer 3: smart trim with embeddings, last resort)
    → llama/client/llmService.ts (HTTP to ik_llama.cpp or remote API)
    → chat/roundExecutor.ts → chat/streamReader.ts (read SSE stream)
    → chat/streamInterceptor.ts + chat/toolCallParser.ts (parse chunks, detect tool calls, strip orphan XML)
    → tools/toolExecutor.ts (dispatch tool, wait for approval if needed)
    → chat/roundExecutor.ts: duplicate call detection, scrape failure warning injection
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
| `system.ts` | `/api/system` | Health, knowledge map, memory graph, tool groups, env context, whoami, tracked-task health (`GET /system/tracked-tasks`) |
| `toolbox.ts` | `/api/toolbox` | Built-in tools catalog (GET /tools), disabled-list (GET/PUT /builtin-tools), MCP/CLI/infrastructure profile data |
| `ssh.ts` | `/api/ssh` | SSH connection management |
| `knowledge.ts` | `/api/knowledge` | Document ingestion for RAG knowledge base |
| `benchmarks.ts` | `/api/benchmarks` | Streaming performance benchmarks |
| `agents.ts` | `/api/agents` | Sub-agent model config (list/update/reset, Ollama model discovery) |
| `skills.ts` | `/api/skills` | Import/list/toggle/rescan Claude-Code-format SKILL.md files |

### LLM Integration

The backend manages `ik_llama.cpp` (OpenAI-compatible local LLM server) via `llama/process/llamaManager.ts`:
- **Single model mode**: spawns llama-server with a preset's CLI args
- **Router mode** (`LLAMA_ROUTER_MODE=1`): hot-swap models via API without restart
- **Remote presets** (Synthetic API): bypass llamaManager entirely, route to external API via `llama/client/llmService.ts` with per-request `baseUrl`/`Authorization` override

Outside the `services/llama/` folder, import from the barrel `services/llama/index.ts` (e.g. `import { llamaManager, ikLlamaUpdater, LLM_BASE_URL } from "../services/llama/index.js"`) so internal moves don't ripple across the codebase. Tests are the only sanctioned deep-import sites.

Spawn argument construction (`buildSpawnArgs`) and pre-spawn validation (`validateSpawnPaths`) live in `llama/process/spawnArgs.ts`. The native-tool-calling probe (`/props` fetch) lives in `llama/process/nativeToolsProbe.ts`. Updater plumbing is split across `llama/updater/{download,installer,versionMetadata,sourceBuild}.ts`; `ikLlamaUpdater.ts` itself is the orchestrator (~465 LOC, was 778 before the 2026-04-25 refactor).

Model preset data lives in `server/data/model-presets.json` (with `$base` inheritance for DRY definitions). The TS loader `server/src/config/modelPresets.ts` resolves inheritance, interpolates `${HOME}` env templates, and exports typed arrays + helpers (`findPreset`, `presetToArgs`, `isNativeToolCalling`). Local presets produce CLI args via `presetToArgs()`. Remote presets have `remote: true` with `baseUrl`, `apiKeyEnv`, `remoteModelId`.

**Process lifecycle:** On startup, `llamaManager.probe()` adopts any running llama-server (discovers PID via `lsof`, polls `/proc/<pid>` every 2s). On crash: auto-restart after 8s cooldown if uptime > 10s, max 3 crashes in 60s before giving up. Crash history (last 10) at `GET /api/llama/status`.

### Tool System

Tool definitions live in `server/data/tool-definitions.json` (flat tools array, 10 categories), loaded by `server/src/config/toolDefs/index.ts`. Tool implementations are in `server/src/tools/` (organized into 12 domain subdirectories — see Tools Directory above). The tool router (`services/tools/toolRouter.ts`) dynamically selects tools per request via regex keyword matching. Tool cap: 16 local, 24 remote. Meta-tools (`find_tool`, `call_tool`, `exec_tool_chain`) are always-on — they let the model discover and invoke tools not in the initial `<tools>` block. `exec_tool_chain` lets the model write a JS async function body that chains multiple tool calls in one shot; all built-in and MCP tools are pre-injected as named async functions; the user approves the generated code (with inner-call plan and risk badges) upfront, then `write`/`execute`-tier inner calls prompt again at runtime (risk tier: `execute`). Effective tool count per LLM request is min(cap, eligible − disabledList).

**Trigger carry-forward:** Follow-up messages inherit previous triggers via `SessionStateTracker.previousTriggers`. Decay after 3 turns (`MAX_TRIGGER_CARRY`). Tool execution: `services/tools/toolExecutor.ts`. Command risk assessment: `services/tools/commandRisk.ts`.

Tool groups and keyword triggers:

| Group | Trigger keywords | Tools |
|-------|-----------------|-------|
| Core (always on) | — | `exec_command`, `exec_script`, `read_terminal`, `read_file`, `write_file`, `web_scrape`, `query_url`, `save_memory`, `search_memory`, `run_code` |
| Meta (always on) | — | `find_tool`, `call_tool`, `exec_tool_chain` |
| Code search | find, grep, class, function, definition... | `search_code`, `find_files`, `search_code_structural`, `list_symbols` |
| Web | URL, browse, scrape, research... | `web_crawl`, `internet_search`, `search_web_index`, `delegate_research` (research trigger only) |
| Tool results | previous result, earlier result, recall output... | `search_tool_results` |
| MCP | connect mcp, add tools, discover, available tools... | `discover_tools`, `connect_mcp_server` |
| SSH | \bssh\b, \bscp\b, remote host/server, deploy to/on... | `ssh_connect`, `ssh_run`, `ssh_script`, `ssh_read_file`, `ssh_write_file`, `ssh_tunnel`, `ssh_list_connections`, `ssh_disconnect` |
| Browser | click, form, navigate... | `browse_web` |
| Knowledge | knowledge, document, uploaded... | `search_knowledge` |
| Sub-agent (conditional) | image, photo, screenshot... (only when `!preset.vision`) | `analyze_image` |

### Discoverable Tools (via `find_tool` / `call_tool`)

Tools not in the `<tools>` block — discovered on demand. Controlled by `DISCOVERABLE_TOOL_NAMES` in `tools/toolRouter.ts`.

| Tool | Category |
|------|----------|
| `generate_video` | Video generation (LTX/ComfyUI) |
| `download_media` | YouTube/DeviantArt/media download (URL-based site dispatch) |
| `download_file` | General file download |
| `get_system_info` | System diagnostics |
| `check_llama_updates` | ik_llama.cpp updater |
| `generate_network_diagram` | Mermaid network diagram |

Two tool injection modes (`preset.nativeToolCalling`): **Native** (OpenAI tools API, grammar-constrained) or **XML** (system prompt `<tools>` block with `+xml` format).

Risk tiers (`tools/commandRisk.ts`): `read` (auto-approved), `write`/`execute`/`destructive` (require user approval via WebSocket). Safe-command auto-approval applies to both `exec_command` and `ssh_run` — read-only commands (ls, cat, df, uptime, etc.) are auto-approved regardless of whether they run locally or over SSH. Unknown MCP tools (any `mcp_*` name not explicitly mapped in `commandRisk.RISK_TIERS`) default to the `MCP_UNKNOWN_DEFAULT_TIER` constant (currently `"execute"`); the static `RISK_TIERS` overrides — currently the three `mcp_airis_*` entries — take precedence. The server enforces JSON↔runtime tier parity at startup via `assertNoToolTierDrift()`; any drift causes `process.exit(78)` (sysexits.h `EX_CONFIG`) before HTTP bind. Local triage only: `BONOBO_SKIP_TIER_DRIFT_CHECK=1 bun run dev:server` (honoured only when `NODE_ENV !== "production"`). Per-server `trustAnnotations: boolean` (in `McpServerConfig`) controls whether MCP tool annotations may LOWER the runtime tier (e.g. `readOnlyHint: true` → "read"); default derives from transport (`stdio` trusted, `sse`/`streamable-http` untrusted). Annotation `destructiveHint: true` ESCALATES to "destructive" regardless of trust. Resolution priority: `RISK_TIERS[name] → mcpAnnotationTier (if trusted) → MCP_UNKNOWN_DEFAULT_TIER`.

**Tool safety guardrails** (centralized in `config/limits.ts`):
- **`run_code`** dispatches to a pluggable backend via `services/sandbox/dispatcher.ts → executeWithFallback()`. Default = **SmolVM** libkrun microVM (`services/sandbox/smolvmBackend.ts`) when its probe passes (binary on PATH + agent-rootfs at `~/.local/share/smolvm/agent-rootfs`); auto-falls-back to bwrap (`services/sandbox/bwrapBackend.ts`) when SmolVM is unavailable, and **transparently** retries through bwrap mid-call when SmolVM throws `SandboxSetupError` (image-pull failure, mount validation error, ENOENT). Pin the backend with `SANDBOX_BACKEND=auto|smolvm|bwrap` env or `limits.json.sandboxBackend` (env wins). SmolVM uses OCI images per language (`python:3.12-alpine`, `bash:latest`, `oven/bun:alpine`); pre-pull via `bun run sandbox:warmup-images` (or run with `--net` once). **Known divergence:** virtiofs only mounts directories — SmolVM mode mounts the project cwd ro WITHOUT bwrap's per-file `.env` / `.auth-token` overlay masks (those files are readable inside the guest). Mitigated by no-network-by-default, single-user system, user-visible chat stream. Phase E observation gate revisits if needed. Operator docs: `docs/sandbox-smolvm.md`. Result JSON includes `backend_used` and `backend_fallback_reason` for visibility.
- **`exec_command` / `exec_script` / `routes/projects.ts` script-runner** route through `runShell()` (`services/tools/runAsUser.ts`). When bwrap is available, this auto-picks the **bwrap exec_profile** sandbox (allowlist HOME mounts: tmpfs `$HOME` + ro `~/.gitconfig`, `~/.bun`, `~/.config/bun`; rw-bind project `cwd`; mask `.env*` / `.auth-token` in cwd; `--unshare-user/pid/ipc/uts`; network on by default; `--cap-drop ALL`). Cgroup limits via `systemd-run` when available: **MemoryHigh=1GiB, CPUQuota=200%, TasksMax=256** (`EXEC_PROFILE_DEFAULTS` in `config/sandboxPolicy.ts`). **Sudo invocations bypass the sandbox** (cap-drop incompatible) and remain unconfined under approval. Pure unit tests: `__tests__/config/sandboxPolicy.execProfile.test.ts`. Integration tests (bwrap-gated, skip cleanly when probe fails): `__tests__/services/tools/runAsUserSandboxed.test.ts`.
- `exec_command`: 5min timeout, sudo detection with password prompt (10min TTL cache)
- `exec_script`: 2min default / 10min max timeout, `set -euo pipefail` by default, no sudo — use for multi-step local operations with single approval
- `exec_tool_chain`: 5min timeout (`CHAIN_TIMEOUT_MS` env var), runs model-generated JS in-process via AsyncFunction constructor or worker (`CHAIN_USE_WORKER`). Pre-flight: static banned-globals scan (`chainScanner.ts`) + static plan extraction (`chainPlanExtractor.ts`) — the upfront approval shows both the code and the list of inner tool calls with risk-tier badges, plus a warning line when the chain contains dynamic or in-loop calls. Runtime: inner calls at `write`/`execute` tier fire per-call approval prompts (with an "approve all remaining" shortcut); `destructive`-tier inner calls remain hard-blocked. MCP tools with unknown risk tier are gated as `execute` on both the normal path and inside chains (see Risk tiers above). Rejection is uncatchable: `state.rejected` short-circuits every subsequent binding at entry, the worker (when used) is terminated, and the post-check in `runChain` discards any return value the chain body tried to produce — even when the body wraps the rejected call in `try/catch`.
- `exec_script` commands-mode: per-command auto-pick (sudo bypasses to `runAsUser`, others sandboxed), MAX_COMMANDS=10, 30s per command, `stop_on_error` default true. Use `exec_command` for sudo flows that need the password-prompt UI.
- `download_file`: 2GB pre-flight size check (`MAX_DOWNLOAD_SIZE_BYTES` env var)
- `download_media`: URL-based site dispatch (YouTube via yt-dlp + MeTube fallback; DeviantArt via gallery-dl). YouTube defaults to `--no-playlist` unless `options.playlist=true` is explicit. Explicit `site` param overrides for proxied frontends.
- Read limits: `read_file` 2000 lines, `read_terminal` 500 lines, `search_code` 200 results, `find_files` 500 results
- `web_crawl`: max 20 pages, max 3 depth
- `web_scrape`: fallback to `curl -sL` on Crawl4AI errors; scrape failure warning after 3+ consecutive errors
- `save_memory`: tags `[UNVERIFIED]` during scraping outages
- Duplicate tool call detection: same `(toolName, args)` short-circuited if already failed
- `skillScriptGate`: commands touching an imported skill's dir force `execute` risk tier unless the user has set `allowBundledScripts=true` for that skill. Broken/pendingReview skills hard-reject.

### Sub-Agent Delegation

When the active model lacks a capability, subtasks are delegated to secondary models via tool calls.

**Vision (`analyze_image`):** Service in `server/src/services/agents/visionAgent.ts`. Fallback: melmbox Ollama (`gemma3:4b`, 60s) → remote vision API (30s) → error. Conditionally injected when `!preset.vision` and image-related content detected.

**Research (`delegate_research`):** Service in `server/src/services/agents/researchAgentService.ts`. Multi-round autonomous loop (up to 6 rounds) with `internet_search` + `web_scrape`. Fallback: local Ollama (`qwen3:1.7b`) → melmbox (`qwen3:8b-q4_K_M`) → null (main model does its own search). Env vars: `RESEARCH_AGENT_MODEL`, `RESEARCH_AGENT_URL`, `RESEARCH_AGENT_MELMBOX_MODEL`, `RESEARCH_AGENT_MELMBOX_URL`.

### Context Management

Three-layer progressive compression before every LLM round:

1. **Tool Result Aging** (`chat/toolResultAger.ts`): Compresses stale tool results via Granite 350M (~100ms), fallback to head/tail truncation.
2. **Rolling Compaction** (`chat/conversationCompactor.ts`): At 60% of `softContextBudget` (default: `contextSize / 2`), merges old turns into a rolling summary. Single `[Conversation summary` sentinel message.
3. **Smart Trim** (`chat/contextManager.ts`): Last-resort drop logic. Rarely needed with Layers 1+2.

**Local Summarizer** (`localSummarizerService.ts`, root level): Granite 4.0 350M via local Ollama (port 11434). <1GB RAM, CPU-only, ~100ms latency. Auto-started on server boot. Env: `LOCAL_SUMMARIZER_MODEL`, `LOCAL_OLLAMA_PORT`, `LOCAL_OLLAMA_URL`.

### Task Patterns & Query Expansion

Step-by-step guides in `server/data/task-patterns.json`, injected by `taskPatterns.ts` when triggers/keywords match. 600-token cap, priority-ordered.

| Pattern ID | Triggers | Purpose |
|------------|----------|---------|
| `video-generation` | `video` | generate_video workflow |
| `ssh-operations` | `ssh` | SSH connection lifecycle |
| `browser-interaction` | `browser` | browse_web snapshot/ref protocol |
| `web-research` | `research`, `web` + keyword fallback | Multi-step search/scrape/synthesize |
| `download-workflows` | `download`, `youtube`, `deviantart` | Download tool selection |
| `sandbox-code` | keyword only | run_code I/O paths |

**Query expansion** (`queryExpander.ts`): Generates 2-3 search query variants via Granite 350M when `web-research` pattern fires (local models only, 500ms timeout).

### Frontend Key Components

- **State:** Zustand stores (`src/stores/`) + Dexie (IndexedDB) persistence. Dexie schema lives in `src/services/storageService.ts` (currently v3 — `conversations`, `messages`, `avatars`).
- **Markdown:** Streamdown + Shiki highlighting in `StreamingMarkdown.tsx`, with MutationObserver enhancements (word wrap, collapse, run in terminal, diff highlighting, mermaid toolbar)
- **Terminal:** xterm.js 5.5.0 with WebGL, search, ligatures, image rendering. Themes in `terminalThemes.ts`.
- **3D Memory Graph:** `src/components/memory-graph/` — react-force-graph-3d + Three.js. API: `POST /api/system/memory-graph`
- **2D Knowledge Map:** `src/components/knowledge-map/` — React Flow. API: `GET /api/system/knowledge-map`
- **Model avatars:** `<ModelAvatar>` (`src/components/shared/`) renders the HF org/user avatar for any preset across the app — chat header, model picker, status bar, speed test, agents panel. Backed by `useModelAvatarStore` (`src/stores/modelAvatarStore.ts`) with a 7-day TTL persisted in the Dexie `avatars` table. Author resolution uses the explicit `avatarAuthor` field on each preset (see `server/data/model-presets.json`). `<AuthorAvatar>` is the lower-level primitive used directly by the Models tab where the HF author is already known.
- **Settings tabs:** Toolbox (tool budget, MCP/CLI tools, SSH), Agents (sub-agent model config), General (terminal theme/font, code word wrap, default plan mode toggle)
- **Plan mode chip:** `ChatInput` infoRow exposes a per-conversation "Plan" toggle; when ON, `planMode: true` is sent in the chat request body and the system prompt receives a Plan-First Workflow block. Per-conversation state persists in Dexie; `defaultPlanMode` in `settingsStore` seeds new conversations.
- **Inference Tuning:** Per-preset parameter overrides in `InferenceTuning.tsx`, persisted to `server/data/preset-overrides.json`

Key hooks: `useChat`, `useChatActions`, `useInputHistory`, `useFileAttachment`, `useDragDrop`, `useVram`, `useMelmboxStatus`, `useLlamaActions`, `useTerminal`, `useConversations`, `useToolApproval`, `useDownloads`, `useLlamaStatus`, `usePresetSync`, `useScreenshots`

### Shared CSS modules (`src/styles/`)

Cross-component patterns extracted out of co-located component CSS. Files here are imported by multiple components; one-off styling stays in `src/components/<area>/<Component>.module.css`.

| File | Use when |
|---|---|
| `animations.module.css` | Slide-in, fade-in, pulse, spin, loading marquee, panel slide-in, or row delete-out animation. Hosts the global `--duration-*` / `--ease-*` tokens. Don't define new local `@keyframes` matching these names. |
| `utilities.module.css` | Empty-state placeholder (`.empty`) or consistent scrollbar styling (`.scrollbar`). |
| `modalActions.module.css` | **DEPRECATED** — migrated to `<Modal.Footer>` from `@bonobo/ui@0.7.9+`. Safe to delete once any straggler imports are confirmed gone. |

**Animation tokens** (in `:global(:root)` from `animations.module.css`): `--duration-fast` (40ms), `--duration-base` (80ms), `--duration-slow` (120ms), `--duration-modal` (300ms), `--ease-default` (ease), `--ease-out` (ease-out). All var() consumers use fallback values so a missing import is graceful, not a regression.

**Lint baseline** (`cd src && bun run lint:css`): 0 errors, 58 warnings — 41 `color-no-hex` (raw hex; should use `--bonobo-color-*` tokens) + 17 `declaration-no-important` (mostly `KMapNode`, `ProfilesModal`, `SpeedTestModal`). Warnings are non-blocking; tracked as future migration work.

### Component Library (`@bonobo/ui`)

Reusable React components live in **its own repo** at `http://192.168.20.2:3032/m0nkey/bonobo-ui` (Gitea). No workspace mirror exists — the host installs from Verdaccio like any other npm package.

**Two consumption paths:**
- **Build-time (app UI):** npm install from Verdaccio (`@bonobo:registry=http://192.168.100.133:4873/`). Pinned to `@bonobo/ui@^0.7.14` in `src/package.json`. 44+ `import … from "@bonobo/ui"` sites in the frontend.
- **Runtime (`/components` viewer):** Module Federation bundle fetched from Gitea release assets through a backend proxy. See `docs/component-viewer.md`.

**Primitive surface highlights (0.7.14+):**
- **`<Modal>`** — props: `opened`, `onClose`, `title`, `size` (`sm`/`md`/`lg`/`xl`/`full`), `withCloseButton`, `radius`, `centered` (no-op since 0.7.13 — overlay always flex-centers; prop retained for backward compat), `classNames.body`, `describedBy` (id of in-body description for SR users), `ariaLabel` (for title-less modals). Built-in: ESC close, click-outside, `role="dialog"`, `aria-modal`, `aria-labelledby` (auto from title), focus management (focus into dialog on open, restore previous on close), body scroll lock.
- **`<Modal.Footer>`** — compound subcomponent for the right-aligned button row. Use this instead of a hand-rolled `<div className="actions">`. Replaces the deprecated `src/styles/modalActions.module.css`.
- **`<Button>`** — `variant`: `filled`/`outline`/`ghost`/`subtle`/`light`/`default`. `color`: `default`/`danger` (other legacy values like `red`/`yellow`/`gray` accepted as no-op compat shim — migrate `red` → `danger`). `loading` and `disabled` props; library merges `disabled || loading` internally so don't double-gate.
- **`<TextInput>`** — `variant="terminal"` (sharp corners + 12px monospace) for terminal/CLI surfaces. Replaces inline `styles={{ input: { borderRadius: 0, fontFamily: ... } }}` blocks.
- **`<Alert>`** — `color`: `red`/`yellow`/`blue`/`green`/`gray`. `variant`: `light`/`filled`/`outline`. Use this for in-modal warning copy, paired with `<Modal describedBy={alertId}>`.

**Version floor:** `@bonobo/ui@>=0.7.1` is required for consumers that do not wrap their app in `MantineProvider` (i.e. use `BonoboProvider` alone). Earlier 0.7.x releases shipped theme tokens without the `html, body` base rules, producing a black-text-on-dark-background regression once `@mantine/core/styles.css` was removed. See `docs/dark-mode-regression-0.7.0.md` for the full post-mortem.

**Theming contract:** The library owns the `html, body` base rules and every theme token definition in CSS (`src/theme/tokens.css`). `BonoboProvider` only flips `data-theme` and the `.light`/`.dark` class on `<html>` — it does **not** set theme tokens via JS. Consumers must not write `--bonobo-*` / `--mantine-*` values through `root.style.setProperty` either; doing so fights the cascade and will drift across releases. Prefer the `--bonobo-*` scale; the `--mantine-*` scale is retained as a compat alias for the 0.6.x → 0.7.x migration window and is **deprecated** — it may be removed in a future major.

**Peer deps:** React 18/19, Mantine 8, @tabler/icons-react 3. **Optional peers:** streamdown, mermaid, shiki, @xyflow/react, @xterm/xterm, @xterm/addon-search, simple-icons.

**What lives in the library:** Pure display components (callback props, no store access), utility functions (formatters, timing constants, model preset helpers), types shared between frontend and library consumers, standalone CSS Module styles.

**What stays in the app:** Components with store dependencies, API-calling logic, business-logic-coupled features (ChatInput, StatusBar, Terminal, etc.).

**App integration pattern:** App-side files are thin re-export wrappers (`export { Foo } from "@bonobo/ui"`), so consumers import from the same relative path with zero changes. Components needing app-specific wiring use a wrapper that injects API calls via callback props.

**Runtime viewer wiring (see `server/src/routes/bonoboUi.ts` and `src/components/viewer/`):**
- `GET /api/bonobo-ui/releases[/:tag]` — lists releases / resolves the asset URL for a tag (proxy hits Gitea with `BONOBO_UI_GITEA_TOKEN`).
- `GET /api/bonobo-ui/asset/:tag/*` — streams the federation bundle (remoteEntry.js + chunks) with correct JS MIME; auth-exempt so MF's runtime loader can fetch.
- Resolver/loader in `src/components/viewer/{remoteResolver,remoteLoader}.ts` calls `registerRemotes` + `loadRemote` from `@module-federation/runtime`.
- Env: `VITE_BONOBO_UI_LOCAL=1` swaps to `http://localhost:5000/remoteEntry.js` for local iteration (`bun run dev:remote` in the library repo).

**Infrastructure notes:**
- `WORKFLOW_TOKEN` Gitea Actions secret was regenerated 2026-04-13 with `write:repository`; CI's `akkuman/gitea-release-action` should now upload federation assets automatically. `BONOBO_UI_GITEA_TOKEN` in `server/.env` is a fallback PAT for manual upload.
- `gitea-runner-bonobo` on melmbox is a declarative NixOS module (`services.gitea-actions-runner.instances.bonobo`) since 2026-04-13. State at `/var/lib/gitea-runner/bonobo`. Survives reboot.

**Host build target (`src/vite.config.ts`):** `build.target = "esnext"` is required — the Module Federation runtime uses top-level await, which the default `es2020` target rejects.

**Live-source dev mode:** The host's `src/vite.config.ts` checks if `src/node_modules/@bonobo/ui` is a symlink. If yes, it aliases `@bonobo/ui` → `~/bonobo-ui/src/index.ts` and `@bonobo/ui/styles.css` → `~/bonobo-ui/src/theme/variables.css` so Vite imports source directly with full HMR (no rebuild loop, no federation involved). Activate:
```bash
ln -sfn ~/bonobo-ui ~/bonobo-terminal/src/node_modules/@bonobo/ui
```
Deactivate (restore published version):
```bash
rm ~/bonobo-terminal/src/node_modules/@bonobo/ui && bun install
```
The vite config refuses `vite build` while linked (loud error) so a stale symlink can't ship to production. **Do not use `bun link` directly** — it side-effect-installs duplicate Vite/etc. into `src/node_modules` and breaks the workspace. Plain `ln -sfn` is the only safe activation.

### External Services

All optional — app works without them. Hosts defined in `server/src/config/networkRegistry.ts`.

**localhost:**
- **Ollama** (11434) — Granite 4.0 350M for local summarization. Auto-started by `localSummarizerService.ts`.

**melmbox** (192.168.30.50) — NixOS 25.05, RTX 4070 Ti SUPER:
- **Ollama** (11434) — embeddings (pplx-embed-v1-0.6b) + summarizer (qwen3:8b)
- **Qdrant** (6333) — vector DB for semantic memory and knowledge base
- **Meilisearch** (7700) — web content search index
- **Crawl4AI** (11235) — web scraping
- **ComfyUI/LTX** (8188) — LTX-2.3 image-to-video
- **MeTube** (8081) — media download

**raidbox** (192.168.20.2):
- **Gitea** (3032) — Git service with REST API
- **SearXNG MCP** (3000) — internet search (StreamableHTTP)

**Other:**
- **Airis MCP Gateway** (9400) — unified gateway for 25+ MCP servers. Connects via streamable-http; default `trustAnnotations: false` (annotations from this server can only ESCALATE the tier, not lower it). Operators who hand-verified the Airis tool surface can set `trustAnnotations: true` in `McpServerConfig` for that server to enable annotation-driven `read`-tier auto-approval.

**CLI auto-provisioning:** `cliToolLayer.init()` auto-provisions `ocli` profiles for services with OpenAPI specs (currently: Gitea, Meilisearch, Qdrant).

## Preferred Tools (MCP)

**IMPORTANT:** When editing files in this project, prefer Morph MCP tools over built-in equivalents for speed and accuracy.

### `edit_file` — Fast file editing (~10,500 tok/s)

**ALWAYS use `edit_file` over `str_replace` or full file writes.** Use `// ... existing code ...` placeholders to skip unchanged sections.

```typescript
import { newThing } from "./new";
// ... existing code ...

function myFunc() {
  // ... existing code ...
  const newLogic = doSomething(); // Added line
  // ... existing code ...
}
```

### `codebase_search` — Semantic codebase search

Use at the **start of any codebase exploration**. Best for semantic queries, NOT specific keywords (use Grep for that).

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
- **SSE event types**: `tools`, `content`, `content_rollback`, `thinking`, `tool_calls`, `tool_call_delta`, `tool_result`, `tool_executing`, `usage`, `fallback`, `rate_limit`, `auth_error`, `error`, `[DONE]`. `tool_call_delta` carries the live in-flight value of an authored-content arg (write_file/exec_script/exec_tool_chain) so the frontend can render it as it streams.
- **WS approval payload**: `requestApproval` outbound messages may include `toolCall.displayName?: string` (the tool's human-readable title from `tool-definitions.json`). Frontend uses `displayLabel(payload, tool)` to resolve the label; falls back to `tool.title` then `tool.name` when `displayName` is absent.
- **Test naming**: `*.test.ts` = deterministic unit tests; runs every `bun test`; each suite must complete in <1s or inject its timers via an exported constant + optional param (see `portGuard.ts`, `conversationArchiver.ts` for the pattern — Bun 1.3.10 has no `useFakeTimers`). `*.live.ts` = tag-gated integration tests that hit real external services (HF, melmbox Ollama); run via `bun run test:live` (globs `./src/__tests__/**/*.live.ts`); must throw loudly (`beforeAll` guard) if required env vars or services are unreachable — no silent early-return. The `.live.` infix evades Bun 1.3.10's `.test.` / `.spec.` auto-discovery. Current live files: `modelPortal.live.ts`, `summarizerService.live.ts`.
- **Chat request body** fields (POST `/api/chat` and `/api/chat/upload`): `message`, `conversationId`, `model?`, `history?`, `projectId?`, `planMode?: boolean`. The upload route accepts `planMode` as the FormData string `"true"`.
- **Shape validation** (modelPortal only today): HTTP trust boundaries use `.parse()` / `.safeParse` on Zod schemas from `@bonobo/shared-schemas`. Backend: `jsonValidated(c, schema, body)` helper for egress + `.parse()` in service functions for ingress. Frontend: `withHint(res, schema)` via `.safeParse`. On drift, `<ShapeDriftBanner>` surfaces a dev-facing banner; silent swallow is forbidden. Pattern extends to other routes in future work. See `shared/README.md`.

## Known Issues

- **Spec decoding + jinja crash**: ik_llama.cpp SIGABRT (exit 134) when `--spec-type ngram-mod` + `--jinja`. `presetToArgs()` skips spec decoding when `nativeToolCalling=true`, when `mmproj` is set, or when `jinja + useModelTemplate` is set.
- **Secure Boot + nvidia-uvm**: After Secure Boot key resets, `nvidia-uvm` module needs re-signing with MOK key at `/var/lib/shim-signed/mok/`. Without it, `cuInit()` returns error 999 (CPU fallback ~7 t/s vs ~84 t/s GPU). Sign with: `sudo /usr/src/linux-headers-$(uname -r)/scripts/sign-file sha256 /var/lib/shim-signed/mok/MOK.priv /var/lib/shim-signed/mok/MOK.der <module.ko>`

### Crash Diagnostics

`GET /api/llama/status` returns `crashHistory[]` — last 10 crash records with exit code, signal, uptime, preset. Crash patterns in stderr promoted to `log.warn()`. Surfaced in ModelPanel UI when in error state.

### Frontend TypeScript

The `tsc` binary for frontend checks: `./node_modules/.bun/typescript@5.9.3/node_modules/typescript/bin/tsc --noEmit -p src/tsconfig.json`

## Maintenance Rules

- **CLAUDE.md must stay in sync with the codebase.** When adding, removing, or renaming tools, API routes, presets, tool groups, keyword triggers, risk tiers, or safety guardrails — update the corresponding section in this file. The tool system table, API routes table, tool safety guardrails section, and known issues list must always reflect the current implementation. Stale documentation causes models to hallucinate tool names and miss safety constraints.
