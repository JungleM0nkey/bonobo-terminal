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
  → contextManager.ts (trim messages to fit token budget)
  → llmService.ts (HTTP to ik_llama.cpp or remote API)
  → streamInterceptor.ts (parse SSE, detect tool calls)
  → toolExecutor.ts (dispatch tool, wait for approval if needed)
  → loop back for multi-round tool calling
```

### LLM Integration

The backend manages `ik_llama.cpp` (OpenAI-compatible local LLM server) via `llamaManager.ts`:
- **Single model mode**: spawns llama-server with a preset's CLI args
- **Router mode** (`LLAMA_ROUTER_MODE=1`): hot-swap models via API without restart
- **Remote presets** (Synthetic API): bypass llamaManager entirely, route to external API via `llmService.ts` with per-request `baseUrl`/`Authorization` override

Model presets are defined in `server/src/config/modelPresets.ts`. Local presets produce CLI args via `presetToArgs()`. Remote presets have `remote: true` and specify `baseUrl`, `apiKeyEnv`, `remoteModelId`.

### Tool System

Tools are defined in `server/src/config/toolDefinitions.ts` (pure data) and implemented in `server/src/tools/`. The tool router (`toolRouter.ts`) dynamically selects which tools to include per request based on regex keyword matching against the user message. Tool cap is 16 to keep small models focused.

Two tool injection modes (controlled by `preset.nativeToolCalling`):
- **Native**: tools passed via OpenAI tools API body, grammar-constrained output
- **XML**: tools injected into system prompt as `<tools>` block with `<tool_call>` format

Risk tiers (`commandRisk.ts`): `read` (auto-approved), `write`/`execute`/`destructive` (require user approval via WebSocket).

### Smart Context Trimming

When conversation exceeds token budget, `contextManager.ts` uses:
1. Recency: last 4 message groups always kept
2. Relevance: older messages scored by cosine similarity (embeddings from melmbox Ollama)
3. Drop least-relevant first, optionally summarize dropped content
4. Falls back to basic oldest-first trimming if embedding service unavailable

### Frontend State

Single Zustand store (`src/stores/appStore.ts`) with slices. Client-side persistence via Dexie (IndexedDB). Key hooks: `useChat`, `useTerminal`, `useConversations`, `useToolApproval`.

### External Services (melmbox @ 192.168.30.50)

All optional — the app works without them but loses smart trimming, memory, and web search:
- **Ollama** (11434) — embeddings + summarizer models
- **MindBase** (18003) — semantic memory
- **Meilisearch** (7700) — web content search index
- **Crawl4AI** (11235) — web scraping MCP server
- **Airis MCP Gateway** (9400) — unified gateway for 25+ MCP servers

## Key Conventions

- **Runtime**: Bun (not Node). Tests use `bun:test`. Imports use `.js` extension for ESM compatibility.
- **Auth**: All API/WS requests require `Authorization: Bearer <token>`. Token is in `server/.auth-token`.
- **No emojis** in LLM output — enforced in system prompt.
- **SSE event types**: `tools`, `content`, `thinking`, `tool_calls`, `tool_result`, `tool_executing`, `usage`, `[DONE]`.

## Known Issues

- **Spec decoding + native tool calling crash**: ik_llama.cpp SIGABRT (exit 134) when `--spec-type ngram-mod` + `--jinja` + tools API. `presetToArgs()` already skips spec decoding when `nativeToolCalling=true`.
- **Pre-existing type errors**: Minor issues in `server/src/index.ts` and `server/src/services/streamInterceptor.ts` — non-blocking, pre-existing.
