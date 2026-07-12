# CLAUDE.md

Guidance for Claude Code in this repository.

## Build & Run

```bash
bun install                       # workspace root
bun run dev                       # frontend HMR + backend (no auto-reload)
bun run dev:hot                   # + backend auto-restart (prefer during backend work)
bun run dev:server | dev:client   # one side only
bun run dev:gui                   # Tauri debug window + MCP bridge (scripts/dev-tauri.sh);
                                  # runs scripts/dev-clean.ts first (same orphan sweep as bun run dev:clean)
bun run launcher                  # Ink TUI supervisor (web/desktop/build/clean/status/logs);
                                  # see docs/reference/launcher.md

# Agent debug MCP at /mcp/dev is ON by default for bun run dev* (BONOBO_DEV_MCP=1).
# Gateway mode: list_tools = search / explain / action (internal catalog via action).
# Flat escape: BONOBO_DEV_MCP_FLAT=1. See docs/reference/dev-mcp-bridge.md.
# Opt out: BONOBO_DEV_MCP=0 bun run dev:server
# FPS / Dev Info Center ON by default for bun run dev* / dev:gui (VITE_BONOBO_FPS_OVERLAY=1).
# Query via action({ name: "perf_overlay" }); in-app HUD: DevInfoCenter (perf + mcp tabs).
# Opt out: VITE_BONOBO_FPS_OVERLAY=0. Runtime: __bonoboPerf.devInfo() / .overlay() / .overlaySnapshot()

cd server && bun test src/__tests__/<dir>/   # per-directory or per-file, for fast iteration
cd server && bun run test                    # DEFAULT — runs scripts/test-by-dir.sh (per-directory;
                                             # some module-scope singletons still leak state across
                                             # files when run in one shared process — Bun runs a full
                                             # `bun test` in one process. See docs/reference/test-isolation.md).
cd server && bun run test:unsafe-full        # the old single-process full run, still useful for
                                             # confirming a failure is isolation-related vs a real bug
cd server && bun run test:fast | test:watch | test:changed
cd server && bun run test:live               # hits real HF + melmbox Ollama; loud-fail if unreachable
cd server && bun run bench:code-search       # code-search recall/latency/output release gates
cd shared && bun test                        # Zod round-trip vs live HF fixtures
cd server && bun run typecheck               # backend
cd src && bun run typecheck                  # frontend
cd src && bun run lint:css[:fix]
bun run test:e2e                             # Playwright
bun run build                                # frontend; server runs from source

bash scripts/build-sidecar.sh                # compile server/src/index.ts -> src-tauri/binaries/bonobo-server-<triple>
cd src-tauri && cargo tauri dev              # Tauri desktop window; BONOBO_TAURI_SIDECAR=1 to spawn+load the sidecar (skipped by default in debug builds)
cd src-tauri && cargo tauri build            # release bundle; .deb/.rpm on Linux (AppImage needs linuxdeploy — see Desktop packaging below)
```

`bun` is at `/home/developer/.bun/bin/bun`. Frontend `tsc`: `./node_modules/.bin/tsc --noEmit -p src/tsconfig.json`.

## Architecture

Monorepo, three Bun workspaces:
- `server/` — Bun + Hono + TypeScript. Entry: `server/src/index.ts`
- `src/` — React 19 + `bonobo-ui-core` + Vite 6. Entry: `src/main.tsx`
- `shared/` — `@bonobo/shared-schemas`. Zod schemas + live HF fixtures.

Channels: HTTP `/api/*` (Hono), WS `/ws/terminal/:convId` + `/ws/approval/:convId`, SSE via `POST /api/chat`. Vite proxies `/api` and `/ws` in dev.

### Backend layout

Tests mirror source under `server/src/__tests__/`.

**Static config** (`server/data/`, schemas in `schemas/`):
- `model-presets.json` — local presets only (`$base` inheritance + `${HOME}` interpolation). Remote presets live in the `remote_models` SQLite table, fetched via `/api/remote-models/*`.
- `tool-definitions.json` — 76-tool array (under a `tools` key alongside `$schema`); `title` / `category` / `riskTier` / optional `annotations` + `deprecated`.
- `builtin-tools.json`, `mcp-tools-disabled.json` — explicit DISABLED lists (empty = all enabled). Read by `config/builtinToolState.ts` + `config/mcpToolState.ts`.
- `limits.json`, `language-map.json`, `video-models.json`, `task-patterns.json`, `preset-overrides.json`.

**Services** (`server/src/services/`). **Always use barrels — never deep-import.** `llama/` and `modelPortal/installPipeline/` are lint-enforced (`__tests__/lint/serverBarrelHygiene.test.ts`).
- `llama/` → `services/llama/index.ts`
- `modelPortal/` → `services/modelPortal.js` (re-exports `modelPortal/index.ts`). Submodules: `hf/*`, `gguf.ts`, `download.ts`, `presets.ts`, `inventory.ts`, `migration.ts`, `updates.ts`, `vramFit.ts`, `events.ts`, `filenames.ts`, `installPipeline/`.
- `downloadCoordinator/` → `./index.ts` barrel (`getDownloadCoordinator()` lazy accessor; the back-compat `downloadCoordinator` singleton export still works but no longer boots at import). See `docs/reference/downloads-coordinator.md`.
- Other domains: `chat/`, `metrics/`, `tools/`, `ssh/`, `mcp/`, `agents/`, `stores/`, `skills/`, `guidance/`, `knowledge/`, `hosts/`, `capabilities/`, `providers/`.

**Tools** (`server/src/tools/`, grouped under `core/ codeSearch/ web/ memory/ download/ ssh/ system/ video/ diagram/ mcp/ meta/ agents/`). Each file calls `registerTool()` on import; `tools/index.ts` is the barrel.

### Desktop packaging (`src-tauri/`)

Tauri v2 desktop shell wrapping the same Bun/Hono backend as a sidecar process; ships alongside, not instead of, the browser-served dev flow.

- **Sidecar spawn + window origin** (`src-tauri/src/sidecar.rs`, `src-tauri/src/lib.rs`): the compiled server binary (`bonobo-server-<triple>`, built by `scripts/build-sidecar.sh` from `server/src/index.ts` via `bun build --compile`) is spawned through `tauri-plugin-shell`'s sidecar API. The main window is constructed in `setup()` only after `spawn_and_wait_ready()` resolves a port, then navigated to the sidecar's own loopback origin (`http://127.0.0.1:<port>/`) rather than the bundled `app://` asset origin. Sidecar mode is always on in release builds; under `cargo tauri dev` it's opt-in via `BONOBO_TAURI_SIDECAR=1` (unset dev runs skip the sidecar, so the debug build can be driven headless — e.g. via the dev-only MCP bridge — with no live backend).
- **Orphan-reap watchdog** (Phase 4, extended Phase 6 Task 7): `server/scripts/bonobo-desktop-watchdog.ts` reaps an orphaned `llama-server` — and, as of Task 7, the sidecar itself — left behind by a hard app kill. Packaged installs ship a standalone compiled binary (`scripts/build-watchdog.sh` → `src-tauri/binaries/bonobo-desktop-watchdog-<triple>`, bundled to `usr/lib/bonobo-terminal/bin/`) plus a `bun`-free, checkout-free systemd `--user` installer (`scripts/install-desktop-watchdog-packaged.sh`) — distinct from Phase 4's dev-oriented `install-desktop-watchdog-service.sh`, which hard-requires `bun` on `$PATH` and a live `server/` checkout, neither guaranteed in a packaged install. Never auto-enabled: a `postinst`/`%post` maintainer script (`src-tauri/scripts/postinst-watchdog-note.sh`) only prints a one-line opt-in instruction on install, matching Phase 4's own never-auto-enable-without-consent precedent.
- **Packaged-mode `SERVER_DATA_DIR` (Task 2 — genuinely non-obvious; read before touching any of the ~30 files that import `SERVER_DATA_DIR`)**: `server/src/config/paths.ts` now branches on `BONOBO_RESOURCE_DIR`. Unset (dev/test/CI, the default) → unchanged `SERVER_ROOT/data`. Set (packaged sidecar) → resolves to a writable, per-user `$HOME/.bonobo-terminal/data`, idempotently seeded on first boot from the bundle's read-only `BONOBO_RESOURCE_DIR/data` via `cpSync({ recursive: true, force: false, errorOnExist: false })` — `force: false` means a locally-modified file from a prior boot is never clobbered by a later app update's bundled defaults. No consumer of `SERVER_DATA_DIR` was (or needs to be) touched; every one of them just behaves differently automatically once `BONOBO_RESOURCE_DIR` is set.
- **Bundled resources** (`bundle.resources` in `src-tauri/tauri.conf.json`): the built frontend (`src/dist` → `public/`), `branding/` (3 PNGs), and the git-tracked-only subset of `server/data/` (52 explicit `<path>` → `data/<path>` entries, verified via `git ls-files` to exclude every untracked/secret file such as `api-keys.json`/`hosts.json`). `server/src/bootstrap/app.ts`'s two static-file routes (branding proxy, SPA fallback) resolve off `SERVER_ROOT` rather than `process.cwd()` so they work regardless of the sidecar's launch directory. App icons at `src-tauri/icons/` are real (generated from `branding/bmac-avatar-charcoal.png` via `cargo tauri icon`), not the Tauri placeholder set.
- **Bundle targets**: `cargo tauri build` produces `.deb`/`.rpm` packages on Linux (`bundle.category: "DeveloperTool"`, matching `scripts/install-desktop-launcher.sh`'s `Categories=Development;`) — the build itself has been verified, but a real `sudo dpkg -i` install → launch → remove cycle has never been run against either package, so runtime installability (dependency resolution, desktop-launcher wiring, clean removal) is unverified. AppImage is configured but currently fails on the dev machine — missing the `linuxdeploy` tool, an environment gap, not a packaging defect (see the sharp/thumbnailing item in Known issues below for the actual code-level one).
- **Auto-update**: `tauri-plugin-updater` (desktop-only, excluded from mobile targets) checks `plugins.updater.endpoints` — a static `latest.json` manifest published as an asset on a rolling `latest`-tagged release on melmbox's Gitea (`m0nkey/bonobo-terminal`; the rolling tag/release is deleted and recreated on every publish since Gitea has no GitHub-style `/latest/` alias). The signing keypair lives outside the repo (`~/.tauri/`, unversioned). Version tags on Gitea drive `.gitea/workflows/release.yml`, which builds Docker + desktop and publishes to Docker Hub, Gitea (updater), and GitHub Releases — see `docs/reference/release-pipeline.md`.

### Request flow (chat)

```
POST /api/chat → chatOrchestrator
  → orchestrationPrep → systemPrompt (planMode appends Plan-First block)
  → toolRouter (regex + trigger carry-forward)
  → taskPatterns + skillRetriever (1,200-tok shared budget)
  → queryExpander (web-research only)
  → PER-ROUND LOOP (≤16, clamped by `BONOBO_MAX_ROUNDS_CEILING`):
    L1 toolResultAger → L2 conversationCompactor (>60% soft budget) → L3 contextManager
    → llmService → roundExecutor → toolExecutor (approval if needed) → loop
```

### API routes (`server/src/routes/`)

Bucket folder is the second path segment.

| Prefix | File | Purpose |
|---|---|---|
| `/api/chat` | chat/chat.ts | SSE streaming chat; `GET /chat/:convId/resume` replays the bounded in-memory SSE ring for a reconnecting client (read-only) |
| `/api/conversations` | chat/conversations.ts | conversation CRUD |
| `/api/research/plan` | chat/researchPlan.ts | research-mode sub-question plan widget backing the `/research` slash command |
| `/api/models` | models/catalog/models.ts | HF search/repo/inspect/installed/download |
| `/api/downloads` | models/catalog/downloads.ts | download manager + SSE progress |
| `/api/install-runs` | models/catalog/installRuns.ts | install pipeline list/get/SSE/cancel |
| `/api/llama` + `/api/llama/updates` | models/engine/{llama,llamaUpdate}.ts | llama-server lifecycle/presets/overrides + ik_llama updater |
| `/api/llama/{speed-test,experiments,auto-tune}` | models/engine/llamaExperiments.ts | benchmarking + ad-hoc config experimentation + LLM-powered auto-tune |
| `/api/remote-models` | models/remote/remoteModels.ts | SQLite-backed remote preset source of truth; `POST/PUT/DELETE /remote-models/providers` for user-added OpenAI-compat endpoints (`custom-*` ids); `PATCH /remote-models/providers/:id` `{enabled}` flips the provider **availability gate** (built-in + custom) — enforced in `getEnabledRemotePresets` (`presetBridge.ts`, `provider.enabled === false` drops all its presets), so a gated-off provider vanishes from `/api/llama/presets` → ModelPicker → routing |
| `/api/synthetic` | models/remote/synthetic.ts | remote API status/quota |
| `/api/mcp` | tools/mcp.ts | MCP config; `/mcp/tools-state` (GET/PUT), `/mcp/config/:name` (PATCH `trustAnnotations`) |
| `/api/cli-tools` | tools/cliTools.ts | ocli/mcp2cli profiles |
| `/api/knowledge` | tools/knowledge.ts | RAG ingestion |
| `/api/toolbox` | tools/toolbox.ts | tools catalog, disabled list, profiles |
| `/api/toolbox/filters` | tools/outputFilters.ts | output-distiller filter CRUD + `/test`, `/suggest` |
| `/api/skills` | tools/skills.ts | SKILL.md import/list/toggle/rescan |
| `/api/scripts` | tools/scripts.ts | deterministic saved-script library: `GET` list, `PATCH /:id` trusted/status (only writer of `trusted`), `DELETE /:id` hard delete |
| `/api/capabilities` | system/capabilities.ts | `CapabilityId` binding CRUD; `/registry` for metadata |
| `/api/capabilities/:id/configurator` | system/capabilitiesConfigurator.ts | "Configure with AI" agent: `POST` SSE-streamed run proposing a host/provider/model binding; `GET /readiness` gates the wand; `POST /apply` commits the run's staged pending effects (add-host/enable-model) + binding atomically; `DELETE /:runId` aborts a run |
| `/api/hosts` | system/hosts.ts | infrastructure host CRUD; `/probe`, `/probe-all`, `/probe-ports` |
| `/api/system/host-health` | system/hostHealthSse.ts | SSE stream of live host reachability/service status |
| `/api/system` | system/system.ts | health, knowledge map, memory graph, `/memory/:id`, env, tracked-tasks, `/token-usage/:presetId` (durable per-preset token history) |
| `/api/system/auth-bootstrap` | system/authBootstrap.ts | one-time bearer-token handoff for a fresh desktop install |
| `/api/screenshots` | system/screenshots.ts | save/list/thumb/delete |
| `/api/signal` | system/signal.ts | Signal capability: `/signal/status`, `/qrcodelink`, `/register`, `/verify`, `/test-send` (proxies signal-cli-rest-api via the `signal-notify` binding's host) |
| `/api/benchmarks` | system/benchmarks.ts | tool-mode + in-chat `/benchmark` (`POST /chat-run`) SSE |
| `/api/vpn-gateway` | system/vpnGateway.ts | VPN gateway status |
| `/api/bonobo-ui` | system/bonoboUi.ts | proxy to Gitea releases for `/components` viewer |
| `/api/github` | system/github.ts | GitHub repo/user/topic metadata proxy |
| `/api/learn` | system/learn.ts | bonobo-learn run trigger/list/SSE + pending/active pattern review |
| `/api/onboarding` | system/onboarding.ts | capability-binding recommendations, model-gap detection, dismiss/state |
| `/api/diagnostics` | system/diagnostics.ts | Diagnostics-tab log ring query surface; `/v1/{ingest,events,health,config,stream}` |
| `/mcp/dev` | mcp/dev (fetch intercept) | **Dev-only** agent MCP (`BONOBO_DEV_MCP=1`) — gateway `search`/`explain`/`action` over logs, diagnostics, app control, and bounded code search; see `docs/reference/dev-mcp-bridge.md` |
| `/mcp/tools` | mcp/tools (fetch intercept) | **Dev-only** chat-tool MCP (`BONOBO_TOOLS_MCP=1`) — curated exec/read/write for Claude Desktop |
| `/api/projects` | projects/projects.ts | project CRUD + script-runner |
| `/api/profiles` | projects/profiles.ts | config profile snapshots |
| `/api/ssh` | infra/ssh.ts | SSH connections |
| `/api/media` | infra/media.ts | media file streaming |
| `/api/video-project` | media/videoProject.ts | agentic video editor declarative edit-doc + ffmpeg render |

**Dev MCP code search:** internal actions are `repomap_outline`, `find_files`, `code_search`, `code_search_structural`, and `symbol_list`. `symbol_list` is durable-repomap-first with an optional validated universal-ctags fallback; structural search validates the ast-grep executable identity. Bounded results expose `structuredContent` plus text fallback, `schemaVersion` 1.0, stable `items`, query-bound `page.nextCursor`, and truncation metadata. `explain` includes examples and output schemas. `dev_status`, `bonobo://dev/status`, and `GET /api/system/dev-mcp` expose dependency and durable index health, including explicit optional-dependency absence.

### LLM integration

`llama/process/llamaManager.ts` runs `ik_llama.cpp`: single-model spawn or `LLAMA_ROUTER_MODE=1` hot-swap. Remote presets bypass `llamaManager` and route via `llama/client/llmService.ts` with per-request `baseUrl`/`Authorization`. `probe()` adopts running PIDs via `lsof`. Crash policy: auto-restart 8s after exit if uptime > 10s; give up after 3 crashes in 60s; last 10 surfaced at `GET /api/llama/status`.

Preset loader: `server/src/config/modelPresets.ts` (`findPreset`, `presetToArgs`, `isNativeToolCalling`). Remote presets carry `remote: true`, `baseUrl`, `apiKeyEnv`, `remoteModelId`.

**Anthropic adapter** (`services/llama/client/anthropicAdapter.ts`): when `baseUrl` matches `api.anthropic.com`, the adapter translates OpenAI-shaped calls into the Messages API and re-emits SSE in OpenAI shape so `StreamInterceptor` is unchanged. Prompt caching on by default — three ephemeral `cache_control` markers per request: system block, last tool definition, and the user message of the previous turn (Phase 4.1, F1.4 — leaves one slot of headroom under Anthropic's 4-marker cap). `ANTHROPIC_DISABLE_CACHING=1` opts out entirely. Static catalog at `server/data/static-catalogs/anthropic.json` (no public `/v1/models` endpoint). See the file for full translation rules.

### Tool system

`services/tools/toolRouter.ts` regex-selects per request. Cap: 18 local / 24 remote (`LOCAL_TOOL_CAP`/`REMOTE_TOOL_CAP`), **group-aware** (Stream 1.1, 2026-06-10): always-on tools are never truncated (startup assert `assertToolCapHeadroom()` reserves `MIN_TRIGGER_HEADROOM` slots, exit 78 on violation), fired trigger groups add whole in priority order, the first contributing group may be partially included in importance order (group arrays are importance-ordered: `ssh_run`/`internet_search` first), later over-cap groups drop whole and are reported in `meta.droppedGroups` (warn log + Toolbox state). Meta-tools (`find_tool`, `call_tool`, `exec_tool_chain`) always-on; `add_script_to_project` is trigger-gated (project-management), like `write_files` (multi-file). Trigger carry-forward decays after 3 turns without a **fresh** trigger match (`meta.freshTriggers`; carried labels don't refresh themselves). Injection mode is `preset.nativeToolCalling` (Native = OpenAI tools API + grammar) or XML (`<tools>` block + `+xml` format). On the XML path, in-flight tool results use the same `[T:name]: ` user-message encoding as the history rewrap (one encoding everywhere; encoding-aware readers via `isToolResultMessage`/`toolResultBody`).

**Per-conversation tool freeze (Phase 2.1, F1.1, 2026-05-27):** the first request seeds a `frozenToolNames` set on the per-conversation `SessionStateTracker`. Every subsequent request **reuses** that set so the `<tools>` JSON block stays byte-identical across turns (the local llama-server KV-cache prefix can no longer be invalidated by trigger shuffling). New triggers may *grow* the set (capped at the existing 18-local/24-remote limit). When room is short, missing frozen names fill **used-tools-first** (Stream 1.5); when everything fits, frozen-list order is preserved exactly. Set `BONOBO_FREEZE_TOOLS=0` to restore per-turn selection for debugging.

`exec_tool_chain` lets the model author a JS async body that chains tools; user approves the generated code with inner-call plan + risk badges upfront.

**Tool groups + triggers:**

| Group | Triggers | Tools |
|---|---|---|
| Core (always) | — | exec_command, exec_script, read_terminal, read/write_file, web_scrape, query_url, save/search_memory, run_code (write_files → multi-file trigger; add_script_to_project → project-management trigger) |
| Meta (always) | — | find_tool, call_tool, exec_tool_chain, update_progress, list_artifacts |
| Code search | find/grep/class/function/definition | search_code, find_files, search_code_structural, list_symbols |
| Web | URL/browse/scrape/online/website (NOT bare "web"/"pages") | internet_search, search_web_index, web_crawl; research trigger adds delegate_research first |
| Tool results | previous/earlier result, recall output, retrieve hash, full output, retrieve symbol/body, elided | search_tool_results, retrieve_command_output, retrieve_symbol |
| MCP | connect mcp / add tools / discover / available | discover_tools, connect_mcp_server |
| SSH | `\bssh\b`, `\bscp\b`, remote host, deploy to/on | importance order: ssh_run, ssh_connect, ssh_script, ssh_write/read_file, ssh_list, ssh_disconnect, ssh_tunnel |
| Browser | click/form/navigate | browse_web |
| Knowledge | knowledge/document/uploaded | search_knowledge |
| Model install | install/download/tune/swap/activate + model noun, OR action verb within 40 chars of a versioned family name (bare "qwen3" no longer fires) | install_model_for_hardware, swap_active_model, auto_tune_preset, pick_optimal_quant |
| Cloud deploy | deploy/provision + model/gpu/endpoint, "which gpus", "inference endpoint" | deploy_model_to_cloud, list_hf_gpus |
| Signal (cond) | "signal/notify/text/ping/message me", "let me know when" | send_signal_notification |
| Sub-agent (cond) | image/photo/screenshot (when `!preset.vision`) | analyze_image |

**Discoverable** (via `find_tool`/`call_tool`): `generate_video`, `download_media`, `download_file`, `get_system_info`, `check_llama_updates`, `generate_network_diagram` (see `docs/reference/network-diagram.md`; shared semantic colours in `docs/reference/graph-palette.md`), `provision_hf_endpoint` / `list_hf_endpoints` / `delete_hf_endpoint` (dedicated HF Inference Endpoints lifecycle; provision/delete are `destructive`), `query_diagnostics` (SQLite diagnostics store for agent self-debug).

### Risk tiers & approval (`tools/commandRisk.ts`)

`read` auto-approved; `write`/`execute`/`destructive` need WS approval. Safe-command auto-approval covers `exec_command` and `ssh_run` (ls/cat/df/uptime/...).

`send_signal_notification` is `write` by default but downgrades to read-tier auto-approval when no `recipient` is given (self-notify); an explicit recipient keeps `write` and prompts.

Unknown MCP tools default to `MCP_UNKNOWN_DEFAULT_TIER` (`"execute"`); static overrides win.

**Resolution priority**: `RISK_TIERS[name]` → trusted MCP annotation → `MCP_UNKNOWN_DEFAULT_TIER`. Per-server `trustAnnotations: boolean` controls whether annotations may LOWER the tier (default: `stdio` trusted, `sse`/`streamable-http` not). `destructiveHint: true` always escalates.

JSON↔runtime tier parity asserted at startup (`assertNoToolTierDrift()`); drift → `process.exit(78)` before HTTP bind. Local triage: `BONOBO_SKIP_TIER_DRIFT_CHECK=1`.

### Tool safety guardrails

Numbers live in `config/limits.ts` / `config/sandboxPolicy.ts`. Policy that won't drift:

- **`run_code`** dispatches via `services/sandbox/dispatcher.ts → executeWithFallback()`. SmolVM libkrun microVM with bwrap auto-fallback (transparent mid-call retry on `SandboxSetupError`). Pin via `SANDBOX_BACKEND=auto|smolvm|bwrap` env or `limits.json.sandboxBackend` (env wins). **Known divergence**: SmolVM mounts cwd ro WITHOUT bwrap's per-file `.env`/`.auth-token` overlay masks. Operator docs: `docs/reference/sandbox-smolvm.md`.
- **`exec_command` / `exec_script` / project script-runner** route through `runShell()` (`services/tools/runAsUser.ts`). With bwrap available: tmpfs `$HOME`, ro mount of `~/.gitconfig`/`~/.bun`/`~/.config/bun`, rw-bind cwd, mask `.env*`/`.auth-token` in cwd, `--unshare-user/pid/ipc/uts`, `--cap-drop ALL`, network on. Cgroup limits via `systemd-run` (prefers `--user --scope`; falls back to system-mode). **Sudo bypasses the sandbox** (cap-drop incompat) and stays unconfined under approval.
- `exec_tool_chain`: model JS via AsyncFunction or worker (`CHAIN_USE_WORKER`). Pre-flight: banned-globals scan + static plan extraction. Runtime: `write`/`execute` inner calls re-prompt; `destructive` inner calls hard-blocked. **Rejection is uncatchable** — `state.rejected` short-circuits subsequent bindings even when wrapped in `try/catch`.
- `download_media`: URL-based dispatch — YouTube via yt-dlp + MeTube fallback, DeviantArt via gallery-dl. Explicit `site` overrides for proxied frontends.
- `web_scrape`: fallback to `curl -sL` on Crawl4AI errors; warning after 3+ consecutive failures.
- `save_memory`: `[UNVERIFIED]` tag during scraping outages.
- Duplicate `(toolName, args)` short-circuited if already failed.
- `skillScriptGate`: commands touching an imported skill's dir force `execute` unless `allowBundledScripts=true`. Broken/pendingReview skills hard-reject.

### Sub-agent delegation

- **`analyze_image`** (`agents/visionAgent.ts`): melmbox Ollama `gemma3:4b` → remote vision → error. Injected only when `!preset.vision`.
- **`delegate_research`** (`agents/researchAgentService.ts`): ≤6 rounds of `internet_search`+`web_scrape`. Local `qwen3:1.7b` → melmbox `qwen3:8b-q4_K_M` → null. Env: `RESEARCH_AGENT_{MODEL,URL,MELMBOX_MODEL,MELMBOX_URL}`. Parallel fan-out when `subQuestions[]` is provided (1-8 items): one sub-agent per question, concurrency capped by `RESEARCH_CONCURRENCY` (default 3, max 8) — see `services/agents/parallelResearchService.ts`. The `/research` slash command emits a plan widget that drives this path.

### Context management

Three layers per round: tool-result aging (Granite 350M) → rolling compaction at 60% soft budget → smart trim (last resort).

**Host-fact grounding + anti-fabrication** (commit 2c706c63, 2026-06-08): when a user message names a known host alias or capability, `prepareOrchestration` injects an authoritative `## Infrastructure` block (host hardware/os/services from the host store + capability bindings) into the system prompt via `buildHostContextSection` / `buildCapabilityContextSection` (`services/contextBuilders.ts`); `get_system_info` also gained a `capabilities` scope. UUID masking in `roundProgress._normalize` lets the existing no-progress loop-break catch connect-style loops (fresh-UUID receipts no longer read as novel). At max-rounds finalization, `runFinalizationRound` tracks substantive (non-receipt) tool results and emits a deterministic honest-stall message when zero were gathered instead of letting the model fabricate; otherwise the synthesis nudge carries a no-fabrication caveat. `RECEIPT_LIKE_TOOLS` covers the ssh session tools plus update_progress/save_memory/find_tool/list_artifacts/connect_mcp_server/discover_tools (Stream 1.7).

**Stream 1 orchestration fixes (2026-06-10):** the wrap-up nudge fires **once** per request at `max(wrapUpNudgeRound, ceil(0.7 × effective round cap))` and never forbids file writes in research mode; malformed XML `<tool_call>` blocks get a one-shot `[System]` repair nudge plus one forced continuation round (`StreamInterceptor.getMalformedParseCount` + a consume-once latch on `RoundStateStore`); the base prompt carries an observed-facts-only rule and the `## Infrastructure` preamble declares unlisted hosts unknown; system-prompt tool references are gated on surface presence (`buildToolGuidelines(toolNames)`).

**Stable prefix (Stream 2, 2026-06-11):** all per-round/per-turn volatile content (artifact pin, progress block, recent-actions, memory/repomap/infra) is injected as ONE regenerated `[Session context]` user message at the END of the array (`services/chat/context/volatileTail.ts`); the system prompt is byte-stable across rounds and turns. The /chat routes thread `prep.result.volatileContext` into `SessionContext`. Aged summaries are deterministic (Granite temp 0 + content-hash cache, `context/agedSummaryCache.ts`). Frozen tools emit in frozen-list order (at-cap eviction takes the last never-used frozen name); follow-up rounds keep the round-1 tool surface (`resolveRoundTools`). Anthropic: cache markers skip synthetic user messages (`[System]`/`[Conversation summary`/`[T:`/`[Session context]`); L1/L2 compaction is skipped below 50% of the context window. Kill switch: `BONOBO_STABLE_PREFIX=0` (also the A/B baseline). Benchmark: `bun scripts/cache-bench.ts --label <name>`; `cachedTokens` surfaces on `round_usage` SSE events.

**Stream stability (Stream 3, 2026-06-13):** the client SSE reader's hard watchdog actively `reader.cancel()`s a dead socket, and reader EOF without a `[DONE]` surfaces a truncation error (`sseReader.ts`). Each send stamps a per-conversation generation; superseded streams' callbacks no-op so a rapid re-send can't bleed text across bubbles (`streamCallbacks.ts`). The orchestrator's `writeSSE` is guarded (`makeGuardedWriteSSE`): round-state latch + transport `aborted`/`closed` poll + raw try/catch. A 15s `: ping` SSE heartbeat (`heartbeat.ts`, `meta.writeComment`) keeps idle streams warm. `prepareOrchestration` is bounded by a 20s deadline → 504 (`withDeadline.ts`). The approval WS tolerates drops: a 12s server grace window before auto-deny (`approvalGrace.ts`) plus client exponential-backoff reconnect (`useToolApproval.ts`). A bounded per-conversation SSE replay ring (`replayRing.ts`, ≤512 events / ~256KB) backs `GET /api/chat/:convId/resume`. Full reference: `docs/reference/llm-pipeline-remediation.md`.

**Multi-tab session safety:** soft single-live-tab lock (`tabLeadership` / Web Locks + BroadcastChannel) so a second tab is view-only (no terminal/approval/host-health sockets) until Take over; `?force-live=1` bypasses. Server: approval-WS last-disconnect runs `cleanupConversationRuntime` + `destroyPtyIfOrphaned` (PTY survives while any terminal WS is open); terminal `outQueue` drops oldest past 16MB with `{type:"lag"}`. See `docs/reference/multi-tab-session.md`.

**Local summarizer** (`localSummarizerService.ts`): Granite 4.0 350M via local Ollama (11434), CPU-only, ~100ms. Auto-started on boot. Env: `LOCAL_SUMMARIZER_MODEL`, `LOCAL_OLLAMA_PORT`, `LOCAL_OLLAMA_URL`.

**Artifact trail** (`services/artifacts/`): deterministic per-conversation SQLite record (`artifacts.db`) of files created/modified/read, recorded straight from `write_file`/`write_files`/`read_file` (keyed on absolute path, store-owned monotonic `seq` for recency). Surfaced as a regenerated-each-round `[Artifact index]` section: in stable-prefix mode (default) it rides inside the `[Session context]` volatile tail at the END of the array; with `BONOBO_STABLE_PREFIX=0` it falls back to the legacy pinned message injected by `compressAndTrimContext` **after** the three compaction layers (right after the system prompt, before any summary). Either way it can't be lost to compaction, plus the always-on read-tier `list_artifacts` tool. Pin caps at 20 files (write-priority then recency); overflow + full detail via `list_artifacts`. Status precedence created > modified > read. Rows are cleared on `DELETE /api/conversations/:id` (`clearConversationArtifacts`); `cleanupConversation` on WS disconnect does **not** wipe artifacts. Age-pruned on insert past `limits.json.artifactMaxAgeDays` (default 30; `BONOBO_ARTIFACT_MAX_AGE_DAYS`). Full reference: `docs/reference/artifact-trail.md`.

### Output distiller

Deterministic, zero-LLM filter that strips terminal noise from `exec_command` / `exec_script` / `run_code` / `ssh_run` output **at capture time**, upstream of `toolResultAger`. Call sites use `distillForChat()` (`services/outputDistiller/`); the PTY mirror always gets raw output. Critical lines (errors/FAILED/panic/traceback) are never dropped. Omitted raw output is archived in a hash-addressed rewind store; the model fetches it via the `retrieve_command_output(hash)` tool (read tier). Per-family telemetry drives one-way **adaptive softening** (eases aggressiveness for families whose output is retrieved often). Built-in filters: `server/data/output-filters.json`; optional per-machine `output-filters.user.json` (gitignored) with `{ filters, overrides }` merged builtin → override → user. Config in `limits.json` (`distillEnabled`, `distillAggressiveness`, `distillBypassTokens`, `rewindMaxRows`, `rewindMaxAgeDays`, `adaptiveSoftenRatio`); `BONOBO_PREFILTER_OFF=1` disables. Full reference: `docs/reference/output-distiller.md`.

### Task patterns

`server/data/task-patterns.json` injected by `taskPatterns.ts` on trigger match or `keywords` regex (600-tok cap). Patterns: `video-generation`, `ssh-operations`, `browser-interaction`, `web-research`, `download-workflows`, `sandbox-code`, `project-scaffold`, `network-audit`, `data-visualization`. `video-generation`/`download-workflows`/`data-visualization` are keyword-only (their old trigger labels never existed — Stream 1.3); an integrity test asserts every pattern trigger label exists in `TOOL_TRIGGERS`. Query expansion (`queryExpander.ts`) fires for `web-research` only.

### Shape validation (modelPortal-only today)

- **Backend egress**: `jsonValidated(c, schema, body)` (`server/src/lib/jsonValidated.ts`). Drift → schema-drift log + `HttpError(500)`.
- **Backend ingress**: `searchModels`/`getRepoInfo`/`getRepoTree` `.parse()` HF responses against `@bonobo/shared-schemas/hfIngress`.
- **Frontend**: `withHint(res, schema)` `.safeParse`; failure → `PortalError{kind:"shape-drift"}` → `<ShapeDriftBanner>`.

Other routes use unchecked `fetchJson<T>` (`src/services/api.ts`). Recipe in `shared/README.md`.

### Frontend

- **State**: Zustand (`src/stores/`) + Dexie v4 in `src/services/storageService.ts`.
- **Approval**: `ApprovalGate` mounted once in `ChatPanel` — compact popover anchored above the composer for all pending tool approvals (chat + terminal share `toolStore.pendingApprovals` + `/ws/approval/:convId`). See `docs/reference/chat-ui.md`.
- **Markdown**: Streamdown + Shiki in `StreamingMarkdown.tsx`.
- **In-chat flow diagram**: `ChatFlowDiagram` wraps bonobo-ui-core's `FlowDiagramTeaser` to render mermaid from `generate_network_diagram` (and streamed segments) via `parseMermaidFlow` (bonobo-ui-core). Map focus: `flowFocusTarget.ts` → `pickFlowFocusTarget()` zooms `local_node` when present. See `docs/reference/network-diagram.md`.
- **Signal Recursion generative UI**: `SignalLoopGlyph` (`components/chat/blocks/`) replaces the thinking-indicator dot with a tiny canvas mark that randomly alternates between two perfectly-looping variants (arc rings / pulse lattice) per mount. `SignalBackdrop` (`components/shared/`) is a faint ambient canvas field (four variants: deep-field, dot-drift, contours, aurora) mounted behind the chat pane and onboarding overlays; variant + seed derive deterministically from the conversation id / surface name. Both resolve live `--bonobo-*` theme tokens, honor `prefers-reduced-motion`, and cost nothing while their tab is hidden.
- **Terminal**: `@xterm/headless` 6 + custom Canvas2D renderer (`src/components/terminal/renderer/`). Driven by `useTerminalHeadless` + `terminalSetup.ts`. OSC 633 typed-block protocol produces `TerminalBlock`s for the gutter, hover chip, inline approval hints, and `Ctrl+↑/↓` jump-nav.
- **3D Memory Graph** (`src/components/memory-graph/`): react-force-graph-3d + Three.js, persisted camera/selection via `memoryGraphStore`. `<ContextTreeSidebar>` renders the chronological tree (chat/tool/memory-group rows) using shared trunk+branch CSS. Selection IS expansion. See `docs/reference/3d-graph.md`.
- **2D Knowledge Map** (`src/components/knowledge-map/`): React Flow, `GET /api/system/knowledge-map`. Bottom-left `<Controls>` bar + custom Home button re-fires `doInitialZoom()`. `<KMapDetailSheet>` (top-pinned datasheet) shows node details.
- **Graph tab sub-header** (`KnowledgeMemoryPanel.tsx`): `Map` ↔ `3D Context` switch via `<Tabs variant="subtle">`. Conditional render unmounts the inactive view; `memoryGraphStore` preserves cross-toggle state.
- **Model avatars**: `<ModelAvatar>` backed by `useModelAvatarStore` + Dexie 7-day TTL.
- **Plan mode chip**: `ChatInput` infoRow toggle → `planMode: true` in request body. `defaultPlanMode` in `settingsStore`.
- **Inference Tuning**: `InferenceTuning.tsx` → `server/data/preset-overrides.json`.
- **Onboarding gate** (`src/components/onboarding/`): `AppLayout` renders three stages — Machine Setup (`FirstRunOverlay` → `OnboardingFlow`, gated by the machine-level `dismissedAt` in `onboarding-state.json`), then `ProfilePickerOverlay`, then per-profile `ProfileConnectOverlay` (gated by each profile's optional `onboarding` field; `profileConnectMachine` source-fork → local model or cloud provider+key+model). Creating a profile launches `ProfileConnectOverlay` in **create mode**: a `create` step (name + avatar, `CreateProfileStep`) becomes the wizard's first screen (5-dot rail), POSTs the profile, then `CREATED` advances to the connect (source) step with history cleared (no un-create). Per-card actions on the picker tiles (reset/export/delete) collapse under a single hover-revealed `...` trigger that slide-down-reveals the stack. Cloud profiles persist the key to both the global store and `profile.apiKeys`. Per-profile state at rest = `inference.activePresetId` + `apiKeys` + `onboarding`; `applyProfile` flattens those to the global runtime on switch (hosts are machine-global, not restored).

Hooks live under `src/hooks/<domain>/` (chat/, terminal/, models/, modelPortal/, projects/, system/). No barrels — direct deep imports.

### Shared CSS (`src/styles/`)

- `animations.module.css` — slide/fade/pulse/spin/marquee + global `--duration-*` / `--ease-*` tokens. Don't redefine matching `@keyframes` locally.
- `utilities.module.css` — `.empty`, `.scrollbar`.
- `treeBranchVars.css` — trunk+branch geometry vars shared by Settings tree + `<ContextTreeSidebar>`.

### `bonobo-ui-core` component library

Lives in Gitea (`http://192.0.2.20:3032/m0nkey/bonobo-ui`). Two consumption paths:
- **Build-time**: public npm (`bonobo-ui-core`), pinned in `src/package.json`.
- **Runtime (`/components` viewer)**: Module Federation from Gitea releases via `/api/bonobo-ui/*` proxy. `VITE_BONOBO_UI_LOCAL=1` swaps to `http://localhost:5000/remoteEntry.js` for local iteration.

**Theming contract**: library owns `html, body` base rules and all theme tokens. `BonoboProvider` only flips `data-theme` and `.light`/`.dark` on `<html>`; never write `--bonobo-*` from JS. Mantine tokens removed in 1.0.0 — use `--bonobo-*` directly.

**Build target**: host `src/vite.config.ts` requires `build.target = "esnext"` (MF runtime uses top-level await).

**Live-source dev mode**: `ln -sfn ~/bonobo-ui ~/bonobo-terminal/src/node_modules/bonobo-ui-core` aliases to source for HMR. Vite refuses `vite build` while linked. Deactivate with `rm` + `bun install`. **Don't use `bun link`** — it duplicates Vite into `src/node_modules` and breaks the workspace.

**Version floor**: `bonobo-ui-core@>=1.8.3`. Peer deps: React 18/19, @tabler/icons-react 3, Radix UI (dropdown-menu/popover/tabs/tooltip).

### Capabilities subsystem

Chat orchestrator, MCP defaults, ltx SSH dispatch, and host-metrics collector all dereference services through `services/capabilities/` + `services/hosts/` + `services/providers/`. **There is no static `networkRegistry.ts` table** — every URL/hostname resolves at call time from the operator-managed host store.

- `services/hosts/` — `Host`/`HostService` + `createHostStore(hostsPath)` for `USER_DATA_DIR/hosts.json`. `Host.sshAlias?` lets ltx spawn `ssh <alias> …` so `~/.ssh/config` blocks keep working.
- `services/capabilities/` — `Resolver`, `BindingStore` (`USER_DATA_DIR/capability-bindings.json` maps `CapabilityId` → `{hostId, providerId, model?}`), `Breaker`, `BindingHistory`.
- `services/providers/` — 9 built-in plugins (ollama, openai-compat, qdrant, meilisearch, crawl4ai, comfyui, metube, openchart, signal-cli). `_resetProvidersForTesting()` clears the registry.

**Boot** (`bootstrap/initCapabilities.ts`): always runs. `hosts.json`/`capability-bindings.json`/`binding-history.json` are rooted under `USER_DATA_DIR` (`~/.bonobo-terminal/`), not `SERVER_DATA_DIR` — the latter resolves inside a read-only app-resource bundle under real Tauri packaging. `migrateCapabilitiesDataDir()` runs first as a one-shot copy (not move) of any pre-existing `SERVER_DATA_DIR`-rooted files into `USER_DATA_DIR`, so upgrading operators don't lose config. Then runs one-shot `migrateNetworkHosts()` (renames `network-hosts.json` → `.legacy.json` on success), `runEnvBootstrap()` for env-driven host synthesis (`VISION_OLLAMA_URL`, `RESEARCH_AGENT_URL`, `LOCAL_OLLAMA_URL`, etc.), then `seedHostLocal()`.

**Consumer rule**: look up via `getCapabilitiesRuntime()`. Hardcoded `MELMBOX_HOST` / `RAIDBOX_HOST` / `"melmbox"` / `192.0.2.50` literals are blocked outside the allowlist in `__tests__/lint/melmboxLiteralsHygiene.test.ts`. `mcpServersStore.dropUnresolvedHostUrls()` filters out entries with empty hostnames.

### External services

All optional — app works without them.

- **localhost**: Ollama 11434 (Granite 4.0 350M summarizer; auto-started).
- **melmbox** (192.0.2.50, NixOS 25.05, RTX 4070 Ti SUPER): Ollama 11434 (embeddings `pplx-embed-v1-0.6b` + summarizer `qwen3:8b`), Qdrant 6333, Meilisearch 7700, Crawl4AI 11235, ComfyUI/LTX 8188, MeTube 8081, signal-cli-rest-api 8082 (no account linked yet — link in-app via Settings > Capabilities).
- **raidbox** (192.0.2.20): Gitea 3032, SearXNG MCP 3000.
- **Airis MCP Gateway** 9400 — 25+ MCP servers via streamable-http; default `trustAnnotations: false`.

**Cloud LLM providers**: Synthetic (`api.synthetic.new/openai/v1`, `SYNTHETIC_API_KEY`), DeepInfra (`api.deepinfra.com/v1/openai`, `DEEPINFRA_API_KEY`), MiniMax (`api.minimaxi.com/v1`, `MINIMAX_API_KEY`), Anthropic (`api.anthropic.com/v1`, `ANTHROPIC_API_KEY` — native Messages API via adapter), Hugging Face (`router.huggingface.co/v1`, `HF_TOKEN` — OpenAI-compat serverless inference router; `:fastest` routing; dedicated GPU endpoints via the `provision_hf_endpoint` lifecycle tools or the orchestrated `deploy_model_to_cloud` + `list_hf_gpus` cloud deploy path, see `docs/reference/cloud-deploy.md`).

CLI auto-provisioning: `cliToolLayer.init()` provisions `ocli` profiles for services with OpenAPI specs (Gitea, Meilisearch, Qdrant).

## Conventions

- **Runtime**: Bun (not Node). Tests use `bun:test`. Imports use `.js` extension for ESM.
- **Auth**: All API/WS requests require `Authorization: Bearer <token>` from `server/.auth-token`. Frontend HTTP must go via `apiFetch()`/`getAuthToken()` (`src/services/api.ts` — canonical owner of `"ta-auth-token"` localStorage). Raw `fetch()` only for SSE/streaming; gated by `STREAMING_FETCH_ALLOWLIST` in `__tests__/lint/frontendAuthHygiene.test.ts`.
- **No emojis** in LLM output (enforced in system prompt).
- **Test naming**: `*.test.ts` deterministic units (each suite <1s; inject timers via constant + optional param — Bun 1.3.10 has no `useFakeTimers`); `*.live.ts` tag-gated integration that hits real services and throws loudly in `beforeAll` if unreachable. The `.live.` infix evades Bun's auto-discovery.
- **SSE event types** + **WS terminal control messages** + **OSC 633 protocol**: full reference at `docs/reference/chat-stream-events.md`. Encoders/parsers in `server/src/utils/osc633.ts`. Shell-integration scripts at `server/data/shellIntegration/`.
- **Chat request body**: `message`, `conversationId`, `model?`, `history?`, `projectId?`, `planMode?: boolean`, `researchMode?: boolean` (mutually exclusive with `planMode` — 400 on both, enforced on the JSON schema refine AND the upload route; `buildSystemPrompt` drops the research block if both leak through), `researchPlan?: string[]` (1-8 sub-questions, forces research mode), `maxRounds?: int 1–40`. `maxRounds` clamped by `BONOBO_MAX_ROUNDS_CEILING` (default 30) or — when `researchMode` is on — `BONOBO_RESEARCH_MAX_ROUNDS_CEILING` (default 40); research-mode default round budget is `BONOBO_RESEARCH_MAX_ROUNDS` (default 20). All via `resolveMaxRounds()`.
- **Path guards are asymmetric on purpose**: `read_file`/`write_file` enforce cwd containment in `server/src/tools/pathGuard.ts`. `exec_command`/`exec_script` do NOT — they're sandboxed at the kernel level via bwrap (the source of truth). When the model needs to read outside cwd, reach for `exec_command cat …` rather than `read_file`.
- **Docs lifecycle**: Active plans in `docs/roadmaps/`; reference guides in `docs/reference/` (tracked); research notes in `docs/research/` (append-only — supersede, don't archive). Finished roadmaps `mv` to `docs/archive/` and update cross-refs. `docs/roadmaps/`, `docs/research/`, `docs/archive/` are gitignored.

## Known issues

- **Spec decoding + jinja crash**: ik_llama.cpp SIGABRT (exit 134) when `--spec-type ngram-mod` + `--jinja`. `presetToArgs()` skips spec decoding when `nativeToolCalling=true`, `mmproj` is set, or `jinja + useModelTemplate` is set.
- **Secure Boot + nvidia-uvm**: After Secure Boot key resets, `nvidia-uvm` needs re-signing with the MOK key at `/var/lib/shim-signed/mok/`. Without it `cuInit()` returns 999 (CPU fallback ~7 t/s vs ~84 t/s GPU). Sign with `sudo /usr/src/linux-headers-$(uname -r)/scripts/sign-file sha256 /var/lib/shim-signed/mok/MOK.priv /var/lib/shim-signed/mok/MOK.der <module.ko>`.
- **Desktop is capped at 60 fps and CPU-rasterizes on NVIDIA**: WebKitGTK caps `requestAnimationFrame` at 60 Hz engine-level (upstream bug 173434), so the Tauri build can never match high-refresh displays; and on NVIDIA + WebKitGTK 2.52.x Skia paints on CPU even with the DMABUF renderer enabled, so always-on canvas animation must stay behind `shouldDrawFrame` draw-rate caps (`src/services/animation/frameRateCap.ts`). Details and measured-inert knobs: `docs/reference/desktop-wayland.md`.
- **Sharp doesn't work inside a `bun build --compile` binary** (e.g. the Tauri sidecar): the compiled binary's virtual `$bunfs` filesystem doesn't embed sharp's native `.node` platform bindings, so the module resolves but `sharp(buffer)` throws `TypeError: sharp is not a function` at runtime — an open, unresolved upstream Bun limitation. `generateThumbnail()` (`server/src/services/screenshots/helpers.ts`) catches this and falls back to serving the un-resized original image with a warning log. Net effect: screenshot-gallery thumbnails are full-size (larger payloads, no downscaling) in any packaged desktop build until Bun fixes native-addon embedding or the project ships `node_modules/sharp` alongside the sidecar.

## Maintenance

Keep this file in sync with code. Update the API routes table, tool groups table, risk-tier policy, safety guardrails, and known-issues list whenever the corresponding code changes — stale docs make models hallucinate tool names and miss safety constraints. Long-form implementation details belong in `docs/reference/`, not here. Release/publish ops: `docs/reference/release-pipeline.md`.
