# CLAUDE.md

Guidance for Claude Code in this repository.

## Build & Run

```bash
bun install                                # workspace root
bun run dev                                # frontend HMR + backend (no auto-reload)
bun run dev:hot                            # + backend auto-restart (prefer during backend work)
bun run dev:server | dev:client            # one side only

cd server && bun test                      # *.test.ts only; *.live.ts skipped by filename
                                           # NOTE: ~74 tests fail in the full run due to module-cache
                                           # pollution between files (Bun runs all tests in one process,
                                           # toolRegistry / DownloadCoordinator / SQLite singletons leak).
                                           # All pass in per-directory or per-file runs. CI + verification
                                           # should iterate `bun test src/__tests__/<dir>/` per subdir.
                                           # See docs/superpowers/notes/2026-05-16-test-failure-clusters.md.
cd server && bun test src/__tests__/...    # single file or single directory (preferred)
cd server && bun run test:fast | test:watch | test:changed
cd server && bun run test:live             # hits real HF + melmbox Ollama; fails loudly if unreachable
cd shared && bun test                      # Zod round-trip vs live HF fixtures
cd server && bun run typecheck             # backend
cd src && bun run typecheck                # frontend
cd src && bun run lint:css[:fix]           # warn-mode baseline; 0 errors today
cd server && bun run bench[:compare]
bun run test:e2e                           # Playwright
bun run build                              # frontend; server runs from source
```

`bun` is at `/home/ishevchenko/.bun/bin/bun`. Frontend `tsc`: `./node_modules/.bin/tsc --noEmit -p src/tsconfig.json`.

## Architecture

Monorepo, three Bun workspaces:
- `server/` — Bun + Hono + TypeScript. Entry: `server/src/index.ts`
- `src/` — React 19 + `@bonobo/ui` + Vite 6. Entry: `src/main.tsx` (Mantine 8 is a transitive peer dep inside `@bonobo/ui`; the host imports `@bonobo/ui` directly)
- `shared/` — `@bonobo/shared-schemas` (workspace-local). Zod schemas + live HF fixtures for the modelPortal API surface. See `shared/README.md`.

`@bonobo/ui` lives in its own Gitea repo (`http://192.168.20.2:3032/m0nkey/bonobo-ui`); built into the host from Verdaccio (`@bonobo/ui@^1.4.0`) and proxied at runtime via `/api/bonobo-ui/*` for the `/components` federation viewer.

Frontend ↔ backend channels:
- HTTP `/api/*` (Hono)
- WS `/ws/terminal/:convId` (PTY) + `/ws/approval/:convId` (tool approval)
- SSE via `POST /api/chat`

Vite proxies `/api` and `/ws` to the backend in dev.

### Backend layout

Tests mirror source under `server/src/__tests__/` (e.g. `services/chat/chatOrchestrator.ts` → `__tests__/services/chat/chatOrchestrator.test.ts`).

**Static config** (`server/data/` — JSON files have schemas in `schemas/`, loaded by `server/src/config/`; `shellIntegration/` ships bash + zsh OSC 633 hooks sourced by the PTY at spawn):
- `model-presets.json` — local presets only (`$base` inheritance + `${HOME}` interpolation). Remote provider presets (synthetic/deepinfra/minimax/anthropic) live in the `remote_models` SQLite table; the runtime list is fetched dynamically via `/api/remote-models/*` and surfaced through `getEnabledRemotePresets()` in `services/remoteModels/presetBridge.ts`.
- `tool-definitions.json` — flat 42-tool array; entries carry `title`, `category` (10-bucket enum), `riskTier`, optional `annotations` + `deprecated`
- `builtin-tools.json` — explicit DISABLED list of built-in tool names. Empty = all enabled. Read by `config/builtinToolState.ts` (in-memory cache, reload-on-write); served + edited via `GET/PUT /api/toolbox/builtin-tools`.
- `mcp-tools-disabled.json` — explicit DISABLED list of `serverName::toolName` keys for per-MCP-tool gating. Empty = all enabled. Read by `config/mcpToolState.ts` (mirror of `builtinToolState.ts`); served + edited via `GET/PUT /api/mcp/tools-state`. The disabled set is honoured by `getMcpTools()` in `services/mcp/mcpToolAdapter.ts` so disabled tools never reach the LLM tool list.
- `network-hosts.json`, `limits.json`, `language-map.json`, `video-models.json`, `task-patterns.json`, `preset-overrides.json`

**Services** (`server/src/services/`, organized by domain):
- `chat/` — orchestration pipeline, streaming, context compression, round execution
- `llama/` — local LLM process, updater, auto-tune, HTTP client. **Always import via `services/llama/index.ts` barrel** outside the folder; deep imports are tests-only.
- `modelPortal/` — HF Hub client, GGUF inspection, download/finalize, update checker, inventory/reconcile, one-shot migration. **Always import via `services/modelPortal.js`** (a 14-line shim that re-exports `modelPortal/index.ts`) — never reach into the focused submodules (`hf/{client,search,repo,avatar,token,failureCounter}.ts`, `gguf.ts`, `download.ts`, `presets.ts`, `inventory.ts`, `migration.ts`, `updates.ts`, `vramFit.ts`, `events.ts`, `filenames.ts`) from outside the package.
- `modelPortal/installPipeline/` — auto-install + tune state machine (resolve → select → download → bench → tune → activate). Exposed via `installPipeline/index.ts` barrel; SSE relay via `installPipelineEvents`; SQLite store with `resumeOrphans` on boot. Backed by the `/api/install-runs/*` route and the `install_model_for_hardware` macro tool (risk-tier `destructive`).
- `metrics/`, `tools/`, `ssh/`, `mcp/`, `agents/`, `stores/`, `skills/`, `guidance/`
- `hosts/`, `capabilities/`, `providers/` — see the **Capabilities subsystem** section below.
- `knowledge/` — split transport (`ports/`, `clients/`) from policy (`memory/memoryStore.ts`, `lifecycle.ts`); `memoryService.ts` is a backward-compat shim Plan 3 retires
- `downloadCoordinator/` — single `EventEmitter`-based coordinator (`coordinator.ts`) over a `DownloadStore` (per-id state), `GroupRegistry` + `GroupStateMachine` (group lifecycle), `ManagedDownloadRunner` (easydl + fetch-stream callbacks), `ExternalDownloadAdapter` (yt-dlp / gallery-dl / ikllama-updater), `LifecycleManager` (boot + crash-safe persist), and pure helpers (`urlValidation.ts`, `errors.ts`, `chunkCleanup.ts`, `awaitTerminalState.ts`). Singleton `downloadCoordinator` runs `lifecycle.boot()` (load `downloads.json` + orphan-file GC) at module import time. Public API is consumed via `services/downloadManager.ts` shim or the `./index.ts` barrel; do not deep-import the focused submodules from outside the package.
- root: `auth.ts`, `sessionState.ts`, `systemPrompt.ts`, `summarizerService.ts`, `localSummarizerService.ts`, `telemetryCollector.ts`

**Tools** (`server/src/tools/`, grouped under `core/ codeSearch/ web/ memory/ download/ ssh/ system/ video/ diagram/ mcp/ meta/ agents/`). Each file calls `registerTool()` on import; `tools/index.ts` is the barrel.

### Request flow (chat)

```
POST /api/chat → chatOrchestrator
  → orchestrationPrep (assemble context via contextBuilders)
  → systemPrompt (inject tools / native API; planMode appends Plan-First block)
  → toolRouter (keyword regex + trigger carry-forward)
  → taskPatterns + skillRetriever (semantic top-3, shared 1,200-tok budget)
  → queryExpander (web-research only)
  → PER-ROUND LOOP (≤16, override via `maxRounds` request param, clamped by `BONOBO_MAX_ROUNDS_CEILING`):
    Layer 1 toolResultAger → Layer 2 conversationCompactor (>60% soft budget) → Layer 3 contextManager (last resort)
    → llmService → roundExecutor → streamReader/Interceptor + toolCallParser
    → toolExecutor (approval if needed) → loop with results appended
```

### API routes (`server/src/routes/`)

Files are grouped by domain bucket. The bucket folder is the second path segment.

| Prefix | File | Purpose |
|---|---|---|
| `/api/chat` | chat/chat.ts | SSE streaming chat |
| `/api/conversations` | chat/conversations.ts | conversation CRUD |
| `/api/models` | models/catalog/models.ts | HF search/repo/inspect/installed/download |
| `/api/downloads` | models/catalog/downloads.ts | download manager + SSE progress |
| `/api/install-runs` | models/catalog/installRuns.ts | install pipeline list/get/SSE/cancel (auto-install + tune macro) |
| `/api/llama` + `/api/llama/updates` | models/engine/{llama,llamaUpdate}.ts | llama-server control + ik_llama.cpp updater |
| `/api/remote-models` | models/remote/remoteModels.ts | remote model catalog (SQLite-backed source of truth for synthetic/deepinfra/minimax/anthropic presets) |
| `/api/synthetic` | models/remote/synthetic.ts | remote API status/quota |
| `/api/agents` | models/agents/agents.ts | sub-agent model config |
| `/api/huggingface`, `/api/hf-presets` | models/_deprecated/{huggingface,hfPresets}.ts | 308 redirect shims, slated for removal next deploy |
| `/api/mcp` | tools/mcp.ts | MCP config + discovery; `/mcp/tools-state` (GET/PUT) holds the explicit per-tool disabled list (`serverName::toolName` keys); `/mcp/config/:name` (PATCH) accepts `trustAnnotations` |
| `/api/cli-tools` | tools/cliTools.ts | ocli/mcp2cli profiles |
| `/api/knowledge` | tools/knowledge.ts | RAG ingestion |
| `/api/toolbox` | tools/toolbox.ts | tools catalog, disabled list, profiles |
| `/api/skills` | tools/skills.ts | SKILL.md import/list/toggle/rescan |
| `/api/capabilities` | system/capabilities.ts | binding CRUD per `CapabilityId`; `/capabilities/registry` returns static capability + provider metadata (label, description, iconKey) consumed by onboarding `BindStep` + settings CapabilityRow |
| `/api/system` | system/system.ts | health, knowledge map, memory graph + lazy memory body (`/system/memory/:id`), env, tracked-tasks, finish-rate-stats |
| `/api/screenshots` | system/screenshots.ts | save/list/thumb/delete |
| `/api/benchmarks` | system/benchmarks.ts | streaming perf benchmarks |
| `/api/vpn-gateway` | system/vpnGateway.ts | VPN gateway status |
| `/api/bonobo-ui` | system/bonoboUi.ts | proxy to Gitea releases for `/components` viewer |
| `/api/projects` | projects/projects.ts | project CRUD + script-runner |
| `/api/profiles` | projects/profiles.ts | config profile snapshots |
| `/api/ssh` | infra/ssh.ts | SSH connections |
| `/api/media` | infra/media.ts | media file streaming |

### LLM integration

Backend manages `ik_llama.cpp` via `llama/process/llamaManager.ts`:
- **Single model**: spawn with preset CLI args
- **Router mode** (`LLAMA_ROUTER_MODE=1`): hot-swap without restart
- **Remote presets** (Synthetic API): bypass `llamaManager`, route via `llama/client/llmService.ts` with per-request `baseUrl`/`Authorization`

`llamaManager.probe()` adopts running llama-servers (PID via `lsof`, polls `/proc/<pid>` every 2s). Crash policy: auto-restart 8s after exit if uptime > 10s; give up after 3 crashes in 60s. Last 10 crashes at `GET /api/llama/status` and surfaced in ModelPanel when in error state.

Preset data: `server/data/model-presets.json` (`$base` inheritance + `${HOME}` interpolation). Loader: `server/src/config/modelPresets.ts` exports `findPreset`, `presetToArgs`, `isNativeToolCalling`. Remote presets carry `remote: true`, `baseUrl`, `apiKeyEnv`, `remoteModelId`.

**Anthropic adapter** (`services/llama/client/anthropicAdapter.ts`): when `baseUrl` matches `api.anthropic.com`, `streamChatCompletion()` fans out to the adapter, which translates the OpenAI-shaped request into Anthropic's Messages API (`POST /v1/messages`) and re-emits the SSE response as OpenAI-shaped `data: {choices:[{delta:...}]}` chunks so `StreamInterceptor` consumes it unchanged. Conversions: `role:"system"` → top-level `system`; consecutive `role:"tool"` → single `{role:"user", content:[{type:"tool_result",...}]}`; tools strip the `type:"function"` wrapper; vision `image_url{data:...base64,...}` → `{type:"image", source:{type:"base64",...}}`; Anthropic's `thinking_delta` maps to OpenAI's `delta.reasoning_content` (already handled by `StreamInterceptor` for DeepSeek/Kimi). Extended thinking activates when `preset.thinkingBudget >= 1024` and forces `temperature: 1` (Anthropic constraint). Prompt caching is on by default (system block + last tool); disable via `ANTHROPIC_DISABLE_CACHING=1`. `presetBridge.ts` seeds `thinkingBudget: 8000` for any Anthropic model with `supportsThinking: true`. Static catalog at `server/data/static-catalogs/anthropic.json` (Anthropic has no public `/v1/models` listing endpoint); `AnthropicStrategy.probeConnectivity` treats `404` from `/v1/models` as `ok: true` since that path returns 404 for valid keys.

### Tool system

Tools selected per request by `services/tools/toolRouter.ts` via regex keyword matching. Cap: 16 local / 24 remote. Meta-tools (`find_tool`, `call_tool`, `exec_tool_chain`) always-on; they let the model invoke tools not in the initial `<tools>` block. Effective count = `min(cap, eligible − disabledList)`.

**`exec_tool_chain`** lets the model write a JS async function body that chains multiple tool calls in one shot; all built-in and MCP tools are pre-injected as named async functions. The user approves the generated code (with inner-call plan + risk badges) upfront.

Trigger carry-forward (`SessionStateTracker.previousTriggers`): follow-ups inherit triggers, decay after 3 turns (`MAX_TRIGGER_CARRY`).

Two injection modes (`preset.nativeToolCalling`): **Native** (OpenAI tools API, grammar-constrained) or **XML** (`<tools>` block + `+xml` format).

**Tool groups + triggers:**

| Group | Triggers | Tools |
|---|---|---|
| Core (always) | — | exec_command, exec_script, read_terminal, read/write_file, write_files, web_scrape, query_url, save/search_memory, run_code |
| Meta (always) | — | find_tool, call_tool, exec_tool_chain, update_progress |
| Code search | find/grep/class/function/definition | search_code, find_files, search_code_structural, list_symbols |
| Web | URL/browse/scrape/research | web_crawl, internet_search, search_web_index, delegate_research (research only) |
| Tool results | previous/earlier result, recall output | search_tool_results |
| MCP | connect mcp / add tools / discover / available | discover_tools, connect_mcp_server |
| SSH | `\bssh\b`, `\bscp\b`, remote host, deploy to/on | ssh_connect, ssh_run, ssh_script, ssh_read/write_file, ssh_tunnel, ssh_list/disconnect |
| Browser | click/form/navigate | browse_web |
| Knowledge | knowledge/document/uploaded | search_knowledge |
| Model install | install/download/tune/swap/activate + model/gguf/llama/qwen/etc., or `<family>\d` | install_model_for_hardware, swap_active_model, auto_tune_preset, pick_optimal_quant (last 2 cap-droppable but recoverable via `find_tool`) |
| Sub-agent (cond) | image/photo/screenshot (when `!preset.vision`) | analyze_image |

**Discoverable** (via `find_tool`/`call_tool`, `DISCOVERABLE_TOOL_NAMES` in `toolRouter.ts`): `generate_video`, `download_media`, `download_file`, `get_system_info`, `check_llama_updates`, `generate_network_diagram`.

### Risk tiers & approval (`tools/commandRisk.ts`)

`read` auto-approved; `write`/`execute`/`destructive` need user approval over WS. Safe-command auto-approval covers both `exec_command` and `ssh_run` (ls/cat/df/uptime/...).

Unknown MCP tools (`mcp_*` not in `RISK_TIERS`) default to `MCP_UNKNOWN_DEFAULT_TIER` (`"execute"`); static overrides win (currently the three `mcp_airis_*`).

Resolution priority: `RISK_TIERS[name]` → trusted MCP annotation → `MCP_UNKNOWN_DEFAULT_TIER`. Per-server `trustAnnotations: boolean` controls whether annotations may LOWER the tier (default by transport: `stdio` trusted, `sse`/`streamable-http` not). `destructiveHint: true` always escalates regardless of trust.

JSON↔runtime tier parity is asserted at startup (`assertNoToolTierDrift()`); drift → `process.exit(78)` (sysexits.h `EX_CONFIG`) before HTTP bind. Local triage only: `BONOBO_SKIP_TIER_DRIFT_CHECK=1` (non-prod only).

### Tool safety guardrails (`config/limits.ts`)

- **`run_code`** dispatches via `services/sandbox/dispatcher.ts → executeWithFallback()`. Default = SmolVM libkrun microVM (probe checks binary on PATH + `~/.local/share/smolvm/agent-rootfs`); auto-falls-back to bwrap, and **transparently retries through bwrap** mid-call on `SandboxSetupError`. Pin with `SANDBOX_BACKEND=auto|smolvm|bwrap` env or `limits.json.sandboxBackend` (env wins). Pre-pull OCI images: `bun run sandbox:warmup-images`. **Known divergence:** SmolVM mounts cwd ro WITHOUT bwrap's per-file `.env`/`.auth-token` overlay masks (virtiofs is dir-only). Mitigated by no-network default + chat visibility. Result JSON includes `backend_used` + `backend_fallback_reason`. Operator docs: `docs/reference/sandbox-smolvm.md`.
- **`exec_command` / `exec_script` / `routes/projects/projects.ts` script-runner** route through `runShell()` (`services/tools/runAsUser.ts`). With bwrap available: `exec_profile` sandbox (tmpfs `$HOME` + ro `~/.gitconfig`/`~/.bun`/`~/.config/bun`; rw-bind cwd; mask `.env*`/`.auth-token` in cwd; `--unshare-user/pid/ipc/uts`; network on; `--cap-drop ALL`). Cgroup limits via `systemd-run` — prefers `--user --scope` (no polkit prompt; requires `loginctl enable-linger` or active login), falls back to system-mode `--scope` (polkit-gated): MemoryHigh=1GiB, CPUQuota=200%, TasksMax=256 (`EXEC_PROFILE_DEFAULTS` in `config/sandboxPolicy.ts`). **Sudo bypasses the sandbox** (cap-drop incompat) and stays unconfined under approval.
- `exec_command`: 5min timeout; sudo password prompt with 10min TTL cache.
- `exec_script`: 2min default / 10min max, `set -euo pipefail`, no sudo. Use for multi-step ops with single approval.
- `exec_tool_chain`: 5min (`CHAIN_TIMEOUT_MS`); model JS via AsyncFunction or worker (`CHAIN_USE_WORKER`). Pre-flight: banned-globals scan (`chainScanner.ts`) + static plan extraction (`chainPlanExtractor.ts`); approval shows code + per-call risk badges + warning when calls are dynamic / in-loop. Runtime: `write`/`execute` inner calls re-prompt (with "approve all remaining"); `destructive` inner calls hard-blocked. **Rejection is uncatchable**: `state.rejected` short-circuits subsequent bindings, worker is terminated, and `runChain` discards any return value the body tried to produce — even when wrapped in `try/catch`.
- `exec_script` commands-mode: per-command auto-pick (sudo bypasses to `runAsUser`), MAX_COMMANDS=10, 30s/cmd, `stop_on_error` default true.
- `download_file`: 2GB pre-flight (`MAX_DOWNLOAD_SIZE_BYTES`).
- `download_media`: URL-based dispatch — YouTube via yt-dlp + MeTube fallback (`--no-playlist` unless `options.playlist=true`), DeviantArt via gallery-dl. Explicit `site` overrides for proxied frontends.
- Read limits: `read_file` 2000 lines, `read_terminal` 500, `search_code` 200 results, `find_files` 500.
- `web_crawl`: max 20 pages / depth 3.
- `web_scrape`: fallback to `curl -sL` on Crawl4AI errors; warning after 3+ consecutive failures.
- `save_memory`: `[UNVERIFIED]` tag during scraping outages.
- Duplicate `(toolName, args)` short-circuited if already failed.
- `skillScriptGate`: commands touching an imported skill's dir force `execute` unless `allowBundledScripts=true` for that skill. Broken/pendingReview skills hard-reject.

### Sub-agent delegation

When the active model lacks a capability, work is delegated.

- **`analyze_image`** (`agents/visionAgent.ts`): melmbox Ollama `gemma3:4b` (60s) → remote vision (30s) → error. Injected only when `!preset.vision`.
- **`delegate_research`** (`agents/researchAgentService.ts`): up to 6 rounds of `internet_search`+`web_scrape`. Local `qwen3:1.7b` → melmbox `qwen3:8b-q4_K_M` → null (caller does its own). Env: `RESEARCH_AGENT_{MODEL,URL,MELMBOX_MODEL,MELMBOX_URL}`.

### Context management

Three layers run before every LLM round:
1. **Tool result aging** (`chat/toolResultAger.ts`): Granite 350M (~100ms), fallback head/tail truncation.
2. **Rolling compaction** (`chat/conversationCompactor.ts`): at 60% of `softContextBudget` (default `contextSize/2`), merges old turns into a single `[Conversation summary` sentinel.
3. **Smart trim** (`chat/contextManager.ts`): last-resort drop with embeddings; rare with 1+2.

**Local summarizer** (`localSummarizerService.ts`): Granite 4.0 350M via local Ollama (11434), <1GB RAM, CPU-only, ~100ms. Auto-started on boot. Env: `LOCAL_SUMMARIZER_MODEL`, `LOCAL_OLLAMA_PORT`, `LOCAL_OLLAMA_URL`.

### Task patterns + query expansion

Step-by-step guides in `server/data/task-patterns.json`, injected by `taskPatterns.ts` on trigger match. 600-token cap, priority-ordered. Patterns: `video-generation`, `ssh-operations`, `browser-interaction`, `web-research`, `download-workflows`, `sandbox-code`, `project-scaffold`.

Query expansion (`queryExpander.ts`): 2-3 variants via Granite 350M when `web-research` fires (local only, 500ms timeout).

### Shape validation (modelPortal-only today)

Trust boundaries `.parse()`/`.safeParse` against Zod schemas from `@bonobo/shared-schemas`:
- **Backend egress**: `jsonValidated(c, schema, body)` (`server/src/lib/jsonValidated.ts`). Drift → `{"event":"schema-drift","endpoint":"...","direction":"egress","issues":[...]}` log + `HttpError(500)`.
- **Backend ingress**: `searchModels`/`getRepoInfo`/`getRepoTree` `.parse()` HF responses against `@bonobo/shared-schemas/hfIngress`. Ingress and egress schemas are deliberately separate.
- **Frontend**: `withHint(res, schema)` `.safeParse`; failure throws `PortalError{kind:"shape-drift"}` → `<ShapeDriftBanner>` at top of Models panel.

Other routes still use unchecked `fetchJson<T>` (`src/services/api.ts:56`) — deferred. Recipe in `shared/README.md`.

### Frontend

- **State**: Zustand (`src/stores/`) + Dexie v3 (`conversations`, `messages`, `avatars`) in `src/services/storageService.ts`.
- **Markdown**: Streamdown + Shiki in `StreamingMarkdown.tsx` (MutationObserver-based word wrap, collapse, run-in-terminal, diff highlighting, mermaid toolbar).
- **Terminal**: `@xterm/headless` 6 (parser/state only) + custom Canvas2D renderer in `src/components/terminal/renderer/` (CanvasRenderer, glyphAtlas with DPR-aware tinting workspace, palette, keyboard, mouse SGR 1006, selection, blockOverlay, search). Driven by `useTerminalHeadless`. Themes in `terminalThemes.ts` (8 palettes via `@bonobo/ui`). OSC 633 typed-block protocol on the byte stream produces `TerminalBlock`s for the gutter, hover chip (copy / copy-as-md), inline approval card, and `Ctrl+↑/↓` jump-nav. `BlockOverlayLayer` mounts as a DOM overlay anchored to the canvas.
- **3D Memory Graph** (`src/components/memory-graph/`): react-force-graph-3d + Three.js. Data fetch via `useMemoryGraphData` (`POST /api/system/memory-graph`); per-frame scale-in animation via `useNodeAnimation` (driven by `onEngineTick`); selection/hover ring opacity + core emissive animated by `useNodeHighlight` (independent rAF loop, runs after the d3 sim cools); pure Three.js geometry/materials in `memoryGraphRenderers.ts` (each node group carries `userData.highlight = { core, selectionRing, hoverRing, baseEmissive }` for the highlight loop to lerp). Camera lives in `useMemoryGraphCamera` + `memoryGraphStore` (Zustand + `persist`, key `bonobo.memory-graph.v1`): click a node → camera tweens in front of it and TrackballControls' orbit pivot moves to the node so subsequent drags rotate around it; first open of a conversation auto-zooms to the seed (lowest-`messageIndex` user node) on `onEngineStop`; selection + camera survive Map↔Memory toggles AND page reloads (per latest conversation). The context sidebar (`<ContextTreeSidebar>`, host-side, top-left of the canvas, ~380px wide, full canvas height) replaces the previous `<ConversationSummaryPanel>` + `<MemoryDetailPanel>` split: it renders a chronological flat tree (via `useChronologicalTree`) using the same trunk+branch CSS pattern as Settings (`ConfigSection`/`TreeServiceRow`), with the trunk/branch geometry vars lifted into shared `src/styles/treeBranchVars.css`. `useChronologicalTree` returns a `TreeItem[]` union — `{kind:"node", row}` for chat/tool/system nodes and `{kind:"memory-group", groupId, parentId, memories, topScore, ...}` for memories sharing a parent assistant turn (plus one trailing `__unlinked__` group for orphan memories). The group row (`<ContextTreeMemoryGroup>`) shows "Memories (N)" + top-score chip in 28px collapsed form and expands into a nested `<ul>` of `<ContextTreeRow>`s so the sidebar stays compact even when retrieval pulls many memories per turn. Group open state is local (`Map<string,boolean>` in the sidebar's `useState`, not persisted) and combined with selection: a group is effectively open when manually toggled OR when its contents include the currently-selected memory, so clicking a memory node in the 3D scene auto-reveals it without a chevron click. Selection IS expansion — the row whose node id matches `useMemoryGraphCamera.selectedNodeId` is the only expanded row, rendering body (`<ChatStyleMessageBody>` for chat, monospace for tool/memory, memory body lazy-loaded via `useMemoryBody` against `GET /api/system/memory/:id`), a dim meta footer, and a nested "Connections" sub-tree (prev/next sequence neighbors for chat, top 5 similarity neighbors for memory). Tree row clicks call the same shared `handleNodeSelect` the 3D `onNodeClick` uses (focus camera + emit `scrollToMessage`); the selected row auto-scrolls into view. Layout forces: `forceManyBody` charge -600, `forceCollide` with type-aware padding, soft `forceX/Y/Z(0, 0.05)` to keep the cluster centered in the grid cube, `forceLink` with type-dependent distance/strength (`sequence` 80, `similarity` 150, `memory-link` 250). Memory-link rendering: thicker cyan line (~3× similarity width) with 3 directional particles. A `.cameraOverlay` loader covers the canvas until `cameraReady` flips.
- **Graph tab sub-header** (`KnowledgeMemoryPanel.tsx`): `Map` ↔ `3D Context` switch lives in a `<Tabs variant="subtle">` sub-header at the top of the panel (mirrors the `ModelsPage` Browse/Installed/Updates/Remote pattern). Body uses a conditional render (not `<Tabs.Panel>`) so Three.js / SSE streams unmount when their view isn't active; cross-toggle state is preserved by the persisted `memoryGraphStore`. The legends in both child views moved back to `top: 10px` since the toolbar is no longer a floating overlay.
- **2D Knowledge Map** (`src/components/knowledge-map/`): React Flow, `GET /api/system/knowledge-map`. The toolbar (zoom/fit/reset) lives in React Flow's `<Controls>` bar at bottom-left; a custom `<ControlButton>` with an `IconHome` glyph sits directly below Fit View and re-fires `doInitialZoom()` (bypasses the once-only `hasInitialZoomRef` guard). On first mount, the camera centers on the LLM root node (id `"model"`, world `(0,0)`) at zoom 1.1 with the model positioned at screen anchor `(0.25, 0.25)` so neighbor nodes radiate into the visible lower-right quadrant. Clicking any node smooth-zooms to it at zoom 1.2 with anchor `(0.4, 0.5)` so the right-side `<KMapDetailPanel>` (top-right, ~310 px) doesn't cover it. Re-clicking the selected node deselects but does not move the camera. `hasInitialZoomRef` guards the first-zoom — the ResizeObserver only fires it before the user's first explicit framing; after that, resizes are no-ops so the user keeps their view across conv switches. Camera uses `rfInstanceRef.current.setCenter(cx, cy, { zoom, duration })`; the world-to-screen math (`cx = nx + (0.5 - anchorX) * W / zoom`) lives in `focusOnNode()`.
- **Model avatars**: `<ModelAvatar>` (`src/components/shared/`) backed by `useModelAvatarStore` + Dexie 7-day TTL; resolves the `avatarAuthor` field on each preset. `<AuthorAvatar>` is the lower-level primitive used where the HF author is already known.
- **Plan mode chip**: `ChatInput` infoRow has a per-conversation toggle; sends `planMode: true` (system prompt receives a Plan-First Workflow block). Persists in Dexie; `defaultPlanMode` in `settingsStore` seeds new conversations.
- **Inference Tuning**: per-preset overrides in `InferenceTuning.tsx` → `server/data/preset-overrides.json`.

Hooks live under `src/hooks/<domain>/` — six folders (`chat/`, `terminal/`, `models/`, `modelPortal/`, `projects/`, `system/`) plus `__tests__/<domain>/`. Direct deep imports (`hooks/models/useVram`); no barrels. `useInputHistory` + `useDragDrop` re-export from `@bonobo/ui`.

### Shared CSS (`src/styles/`)

Cross-component patterns (one-offs stay co-located):
- `animations.module.css` — slide/fade/pulse/spin/marquee, hosts global `--duration-*` / `--ease-*` tokens. Don't redefine matching `@keyframes` locally.
- `utilities.module.css` — `.empty`, `.scrollbar`.
- `modalActions.module.css` — **DEPRECATED**, migrated to `<Modal.Footer>` (`@bonobo/ui@0.7.9+`).

Animation tokens (`:global(:root)`): `--duration-fast` 40ms, `--duration-base` 80ms, `--duration-slow` 120ms, `--duration-modal` 300ms, `--ease-default` ease, `--ease-out` ease-out. All consumers use `var(... , <fallback>)` so a missing import is graceful.

### `@bonobo/ui` component library

Lives in `http://192.168.20.2:3032/m0nkey/bonobo-ui` (Gitea). No workspace mirror. Two consumption paths:
- **Build-time**: Verdaccio (`@bonobo:registry=http://192.168.100.133:4873/`), pinned `@bonobo/ui@^1.4.0` in `src/package.json`.
- **Runtime (`/components` viewer)**: Module Federation bundle from Gitea releases via `/api/bonobo-ui/*` proxy. Wiring: `server/src/routes/system/bonoboUi.ts` + `src/components/viewer/{remoteResolver,remoteLoader}.ts`. `VITE_BONOBO_UI_LOCAL=1` swaps to `http://localhost:5000/remoteEntry.js` for local iteration.

**Theming contract**: library owns `html, body` base rules and all theme tokens (`src/theme/tokens.css`). `BonoboProvider` only flips `data-theme` and `.light`/`.dark` on `<html>`; never write `--bonobo-*` from JS. `--mantine-*` tokens were removed in 1.0.0 — use `--bonobo-*` directly.

**Version floor**: `@bonobo/ui@>=1.6.0` for the new `<KMapDetailSheet>` (the wide top-pinned datasheet for the 2D Knowledge Map, with `connections` rail, `capabilities`/`facts`/`description` slots, optional `headerIcon`, breadcrumb history, and drag-resize). The legacy `<KMapDetailPanel>` is `@deprecated` in 1.6.0 and removed in 1.7.0 — see `src/components/knowledge-map/KMapDetailPanel.tsx` (host wrapper) and `nodeDecorators.tsx` for the per-category slot rendering. Subsumes `>=1.5.0` (`<ChatStyleMessageBody>`, used by the host's new context sidebar), `>=1.3.2` (graph timing constants), and `>=1.0.0` (`--bonobo-*` token requirement). The library's `<MemoryDetailPanel>`, `<ConversationSummaryPanel>`, and `<MemorySummaryStats>` are no longer mounted by the host as of 2026-05-14 (the host migrated to a unified `<ContextTreeSidebar>`); they may be removed from the library in a future major. The legacy `<MemoryStatsOverlay>` is `@deprecated` in 1.5.0 and removed in 1.6.0 — use `<MemorySummaryStats>` (the inner block) or `<ConversationSummaryPanel>` instead.

**Build target**: host `src/vite.config.ts` requires `build.target = "esnext"` — MF runtime uses top-level await.

**Live-source dev mode**: `ln -sfn ~/bonobo-ui ~/bonobo-terminal/src/node_modules/@bonobo/ui` aliases the library to source for HMR. Vite refuses `vite build` while linked. Deactivate with `rm` + `bun install`. **Don't use `bun link`** — it duplicates Vite into `src/node_modules` and breaks the workspace.

Primitives at 1.0.1: `<Modal>` + `<Modal.Footer>`, `<Button>` (`color: default|danger`; legacy `red/yellow/gray` are no-op shims), `<TextInput variant="terminal">`, `<Alert>`, `<SquareToggle>` (off-state uses `--bonobo-surface-active` since 1.0.1 — fixed dark-mode brightness bug). See library README for prop details.

Peer deps: React 18/19, Mantine 8, @tabler/icons-react 3. Optional: streamdown, mermaid, shiki, @xyflow/react, @xterm, simple-icons.

**Infra**: `WORKFLOW_TOKEN` Gitea Actions secret regenerated 2026-04-13 with `write:repository`; `BONOBO_UI_GITEA_TOKEN` in `server/.env` is the manual-upload fallback. `gitea-runner-bonobo` is a declarative NixOS module since 2026-04-13; state at `/var/lib/gitea-runner/bonobo`.

### Capabilities subsystem

The chat orchestrator, MCP defaults, ltx SSH dispatch, and host-metrics collector all dereference services through a capability/provider/host model rooted at `services/capabilities/` + `services/hosts/` + `services/providers/`. There is no static `networkRegistry.ts` constant table any more — every URL/hostname is resolved at call time from the operator-managed host store.

**Layout:**
- `services/hosts/` — `Host` and `HostService` types + `createHostStore(hostsPath)` for `data/hosts.json` (operator-owned). `Host.sshAlias?` lets ltx spawn `ssh <alias> …` so `~/.ssh/config` blocks keep working. `HostService` carries `displayName`/`healthPath`/`apiSpecPath`/`apiLabel`/`protocol` for diagnostic consumers; only `providerId`+`port`+`enabled`+`auth` participate in capability resolution. `seedHostLocal()` always seeds a `host_local` entry.
- `services/capabilities/` — `Resolver`, `BindingStore` (`data/capability-bindings.json` maps each `CapabilityId` → `{hostId, providerId, model?}`), `Breaker`, `BindingHistory`. `resolveCapabilityBaseUrl("video-gen")` and friends walk binding → host → service → provider.
- `services/providers/` — 7 built-in provider plugins (ollama, openai-compat, qdrant, meilisearch, crawl4ai, comfyui, metube). Each plugin defines the `auth` shape, the `discover` probe, and the `factory` that builds a typed client. `_resetProvidersForTesting()` clears the registry; tests re-register what they need.

**Boot path** (`bootstrap/initCapabilities.ts`): always runs as of Phase G — no `CAPABILITIES_BOOT_GATE` env opt-in. Reads `data/hosts.json`, runs the one-shot `migrateNetworkHosts()` against any leftover `data/network-hosts.json` (renames to `.legacy.json` on success), runs `runEnvBootstrap()` for env-driven host synthesis (`VISION_OLLAMA_URL`, `RESEARCH_AGENT_URL`, `LOCAL_OLLAMA_URL`, etc.), then `seedHostLocal()`. Background `HostHealthMonitor` only starts when ≥1 host exists.

**Consumer rule:** look up capabilities via `getCapabilitiesRuntime()`. Hardcoded `MELMBOX_HOST` / `RAIDBOX_HOST` / `"melmbox"` / `192.168.30.50` literals are blocked outside the four files in the `__tests__/lint/melmboxLiteralsHygiene.test.ts` allowlist (mcpServersStore, migrateNetworkHosts, two operator-run benchmarks). When a host isn't registered, `mcpServersStore.dropUnresolvedHostUrls()` filters out entries with empty hostnames so the MCP client never tries `http://:port/...`.

**Operator action:** Phase F+G assume `data/hosts.json` has bare `id: "melmbox"` / `id: "raidbox"` entries with `sshAlias: "melmbox"` set when ltx is in use. If you upgrade from a pre-Phase-A install, the migration runner does this for you on first boot; otherwise add the entries by hand.

### External services

All optional — app works without them.

- **localhost**: Ollama 11434 (Granite 4.0 350M summarizer; auto-started by `localSummarizerService.ts`).
- **melmbox** (192.168.30.50, NixOS 25.05, RTX 4070 Ti SUPER): Ollama 11434 (embeddings `pplx-embed-v1-0.6b` + summarizer `qwen3:8b`), Qdrant 6333, Meilisearch 7700, Crawl4AI 11235, ComfyUI/LTX 8188, MeTube 8081.
- **raidbox** (192.168.20.2): Gitea 3032, SearXNG MCP 3000 (StreamableHTTP).
- **Airis MCP Gateway** 9400 — 25+ MCP servers via streamable-http; default `trustAnnotations: false` (annotations can only ESCALATE the tier). Set `trustAnnotations: true` in `McpServerConfig` to enable annotation-driven `read`-tier auto-approval.

**Cloud LLM providers** (not in `networkRegistry.ts` — that file is for LAN hosts):
- **Synthetic** `api.synthetic.new/openai/v1` (key: `SYNTHETIC_API_KEY`).
- **DeepInfra** `api.deepinfra.com/v1/openai` (key: `DEEPINFRA_API_KEY`).
- **MiniMax** `api.minimaxi.com/v1` (key: `MINIMAX_API_KEY`).
- **Anthropic** `api.anthropic.com/v1` (key: `ANTHROPIC_API_KEY`). Native Messages API via `services/llama/client/anthropicAdapter.ts`. Opt-out for prompt caching: `ANTHROPIC_DISABLE_CACHING=1`.

CLI auto-provisioning: `cliToolLayer.init()` provisions `ocli` profiles for services with OpenAPI specs (Gitea, Meilisearch, Qdrant).

## Conventions

- **Runtime**: Bun (not Node). Tests use `bun:test`. Imports use `.js` extension for ESM.
- **Auth**: All API/WS requests require `Authorization: Bearer <token>` from `server/.auth-token`. Frontend HTTP must go via `apiFetch()`/`getAuthToken()` from `src/services/api.ts` (the canonical owner of the `"ta-auth-token"` localStorage key); raw `fetch()` is allowed only for SSE/streaming, gated by `STREAMING_FETCH_ALLOWLIST` in `server/src/__tests__/lint/frontendAuthHygiene.test.ts`.
- **No emojis** in LLM output (enforced in system prompt).
- **Test naming**: `*.test.ts` deterministic units (each suite <1s; inject timers via constant + optional param — Bun 1.3.10 has no `useFakeTimers`); `*.live.ts` tag-gated integration that hits real services, must throw loudly in `beforeAll` if env/services unreachable. The `.live.` infix evades Bun's `.test.`/`.spec.` auto-discovery. Run via `bun run test:live`.
- **SSE event types**: `tools`, `content`, `content_rollback`, `thinking`, `tool_calls`, `tool_call_delta`, `tool_result`, `tool_executing`, `usage`, `fallback`, `rate_limit`, `auth_error`, `error`, `max_rounds_hit`, `stream_warning`, `install_progress`, `[DONE]`. `tool_call_delta` carries the live in-flight value of an authored-content arg (`write_file`/`exec_script`/`exec_tool_chain`) so the UI can stream it. `max_rounds_hit` (Phase D, 2026-05-11) carries `{ roundsUsed, toolCallsCompleted, hadPendingToolCalls, contentLength }` and triggers the Continue-CTA banner on the assistant bubble. `stream_warning` (Phase A2, 2026-05-13) carries `{ tier: "soft"|"hard", silentMs }` so the UI can render a slow/stalled chip before the 180s hard cap. `install_progress` (Phase C1, 2026-05-13) bridges the install pipeline's events into the chat stream (`runId`, `phase`, optional `bytesDone`/`bytesTotal`/`candidates`); byte-progress throttled to ~1Hz. `suggestion` (project-runner `/logs` SSE only, not chat) is emitted by `exitCodeScanner` when runner logs match a missing-dependency pattern — payload `{kind:"install-dep", framework, command, hint, ts}` so the UI can show a "Run `bun install`?" chip. Full reference: `docs/reference/chat-stream-events.md`.
- **WS approval**: `requestApproval` may include `toolCall.displayName?` (the tool's `title` from `tool-definitions.json`); frontend resolves via `displayLabel(payload, tool)`, falling back to `tool.title` then `tool.name`.
- **WS terminal control messages** (`/ws/terminal/:convId`, JSON-encoded text frames): `{type:"auth",token}` (required first message), `{type:"resize",cols,rows}` (panel resize → `TIOCSWINSZ`), `{type:"run:block",cmd,blockId}` (chat-launched "Run in terminal" — server wraps in OSC 633 `T;tool;<blockId>` and writes `cmd + "\r"` to the PTY; server strips `\r`/`\n`/`\x03` and caps at 8 KB). All other text frames are forwarded as raw keystrokes.
- **OSC 633 typed-block protocol**: tool execution and shell prompts emit `\x1b]633;<code>(;<param>)*\x07` frames over the PTY byte stream. Codes: `A` prompt start, `B` prompt end, `C` pre-exec, `D[;exitCode]` finished, `E;<cmd>` command label, `P;<key>=<value>` properties (e.g. `Cwd`), `T;<kind>;<id>(;k=v)*` bonobo-specific tool/approval annotation. Encoders + streaming parser in `server/src/utils/osc633.ts`. Shell-integration scripts at `server/data/shellIntegration/{shell-integration.bash,shell-integration.zsh,.zshrc}` are sourced by bash via `--rcfile` and by zsh via `ZDOTDIR`. Backend-side parsing in `server/src/services/ptyManager.ts` produces `TerminalBlock` records consumed by `getBlocks(convId, query)` (replaces `getScrollback` for chat context auto-injection at `services/chat/prep/contextAssembly.ts:114`). Frontend parser in `src/components/terminal/renderer/blockOverlay.ts` builds an `IMarker`-anchored block list for the gutter and `BlockOverlayLayer`.
- **Chat request body** (POST `/api/chat` and `/api/chat/upload`): `message`, `conversationId`, `model?`, `history?`, `projectId?`, `planMode?: boolean`, `maxRounds?: int 1–30`. The upload route accepts `planMode` as the FormData string `"true"` and `maxRounds` as a stringified int. `maxRounds` is clamped against `BONOBO_MAX_ROUNDS_CEILING` (default 30) via `resolveMaxRounds()` (Phase B, 2026-05-11); the per-conversation override surfaces from the Continue-CTA banner / Settings drawer slider via `Conversation.maxRoundsOverride`.
- **Path guards are asymmetric on purpose**: `read_file`/`write_file` enforce cwd containment in `server/src/tools/pathGuard.ts` (a defense-in-depth check that runs even before the request hits the executor). `exec_command`/`exec_script` do NOT carry the same path guard — they're sandboxed at the kernel level via bwrap (rw-bind cwd + `--unshare-*` + cap-drop), which is the source of truth. When the model needs to read a file outside the conversation cwd, it should reach for `exec_command cat …` rather than `read_file`. The `read_file` error message + system-prompt blurb point at this path. Tracked under Phase C1 of `docs/roadmaps/2026-05-11-orchestrator-forced-finalization.md`.
- **Docs lifecycle**: Active plans live in `docs/roadmaps/`; reference guides in `docs/reference/`; research notes in `docs/research/` (append-only — supersede, don't archive). When a roadmap is finished (all phases shipped / status reads "Complete"), `mv` it to `docs/archive/` and update cross-refs in `CLAUDE.md`, `README.md`, `CHANGELOG.md`, and sibling docs. `docs/roadmaps/`, `docs/research/`, and `docs/archive/` are gitignored working content (local-only history); `docs/reference/` and `docs/api/` are tracked.

## Known issues

- **Spec decoding + jinja crash**: ik_llama.cpp SIGABRT (exit 134) when `--spec-type ngram-mod` + `--jinja`. `presetToArgs()` skips spec decoding when `nativeToolCalling=true`, when `mmproj` is set, or when `jinja + useModelTemplate` is set.
- **Secure Boot + nvidia-uvm**: After Secure Boot key resets, `nvidia-uvm` needs re-signing with the MOK key at `/var/lib/shim-signed/mok/`. Without it `cuInit()` returns 999 (CPU fallback ~7 t/s vs ~84 t/s GPU). Sign with `sudo /usr/src/linux-headers-$(uname -r)/scripts/sign-file sha256 /var/lib/shim-signed/mok/MOK.priv /var/lib/shim-signed/mok/MOK.der <module.ko>`.

## Maintenance

CLAUDE.md must stay in sync with the codebase. Update the API routes table, tool groups table, risk-tier policy, safety guardrails, and known-issues list whenever the corresponding code changes — stale docs make models hallucinate tool names and miss safety constraints.
