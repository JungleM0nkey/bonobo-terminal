# Testing Assessment Report

**Date**: 2026-03-11
**Scope**: Full-stack testing audit — backend (Hono/Bun) + frontend (React/Mantine/Zustand)

---

## Executive Summary

Bonobo Terminal has **336 backend tests across 21 files** using bun:test, but **zero frontend tests**. Key API endpoints (chat streaming, model management, SSH, MCP) lack route-level tests. The frontend has no test infrastructure at all — no framework, no config, no CI.

### Coverage Matrix

| Area | Test Files | Tests | Coverage |
|------|-----------|-------|----------|
| Backend services | 12 | ~195 | Good for tested services |
| Backend e2e | 1 | ~25 | Conversation CRUD, auth, validation |
| Backend tools | 1 | ~5 | Path traversal security only |
| Backend routes (untested) | 0 | 0 | chat, models, llama, ssh, mcp |
| Frontend components | 0 | 0 | No test infrastructure |
| Browser E2E | 0 | 0 | No Playwright |

---

## Part 1: Backend Assessment

### What IS Tested

| Service | Tests | Quality |
|---------|-------|---------|
| auth.ts | 9 | Good — timing-safe, token gen, validation |
| toolRouter.ts | 14 | Good — selection, risk tiers, approval logic |
| toolExecutor.ts | 5 | Partial — reads-only, no approval/write tests |
| streamInterceptor.ts | ~20 | Good — SSE parsing, tool call detection |
| contextManager.ts | 9 | Good — token budgets, trimming |
| memoryService.ts | 15 | Good — mock-based, graceful degradation |
| searchService.ts | 18 | Good — Meilisearch mock, error handling |
| conversationArchiver.ts | 7 | Good — MindBase archival |
| mcpClient.ts | ~8 | Partial — config validation only |
| sshManager.ts | ~10 | Partial — unit tests, no real SSH |
| sshDetector.ts | ~15 | Good — pattern matching |
| osc133Parser.ts | ~10 | Good — terminal escape sequences |
| readFile (path traversal) | 4 | Good — security test |
| e2e.test.ts | ~25 | Good for scope — health, auth, CRUD, validation |

### What IS NOT Tested (Critical Gaps)

#### Route-Level Gaps

| Route | Method | Issue |
|-------|--------|-------|
| `/api/chat` | POST | **CRITICAL** — Core feature, SSE streaming, multi-round tool calling — zero tests |
| `/api/chat/upload` | POST | **CRITICAL** — File upload + vision, multipart validation — zero tests |
| `/api/models` | GET | Model proxy — zero tests |
| `/api/llama/status` | GET | Status endpoint — zero tests |
| `/api/llama/status/stream` | GET | SSE status stream — zero tests |
| `/api/llama/config` | GET | Config endpoint (NO AUTH!) — zero tests |
| `/api/llama/presets` | GET | Presets list — zero tests |
| `/api/llama/start` | POST | Start server — zero tests |
| `/api/llama/stop` | POST | Stop server — zero tests |
| `/api/llama/restart` | POST | Restart — zero tests |
| `/api/llama/swap` | POST | Model swap — zero tests |
| `/api/ssh/*` | GET/DELETE | SSH connections, tunnels, hosts — zero tests |
| `/api/mcp/*` | GET/POST/DELETE | MCP server management — zero tests |

#### Service-Level Gaps

| Service | Gap |
|---------|-----|
| llmService.ts | Zero tests — core HTTP client to llama-server |
| llamaManager.ts | Zero tests — process lifecycle, router mode, native tools detection |
| systemPrompt.ts | Zero tests — conditional tool injection (native vs XML) |
| ptyManager.ts | Zero tests — terminal PTY management, backpressure |
| sessionState.ts | Zero dedicated tests (partially covered by e2e) |

#### Security Concerns

1. `/api/llama/config` has NO auth middleware — exposes config + dev auth token publicly
2. WebSocket auth is first-message-based — no middleware guard
3. `chat/upload` history Zod validation was added (good) but lacks test coverage
4. No rate limiting on any endpoint
5. No input size limits on chat message body (DoS vector)

---

## Part 2: Frontend Assessment

### Architecture Overview

```
App.tsx → AppLayout.tsx → Resizable Panels
├── ChatPanel (ChatMessages + ChatInput)
├── TerminalPanel (xterm.js + WebSocket)
├── SettingsDrawer (LlamaManager + ModelSelector + SSH + MCP)
└── ChatSidebar (conversation list + search + export)
```

**State**: Zustand store with 4 slices (settings, conversations, UI, tool approval)
**Storage**: IndexedDB via Dexie (conversations + messages) + localStorage (settings)
**API**: Custom fetch wrapper in `api.ts` with SSE streaming in `chatService.ts`

### Critical User Journeys (Zero Test Coverage)

| Journey | Components Involved | Risk |
|---------|-------------------|------|
| Send message → stream response | ChatInput, useChat, chatService, ChatMessages, StreamingMarkdown | **CRITICAL** — core flow |
| Tool call → approval → execution → result | ToolCallInline, useToolApproval, WebSocket | **HIGH** — interactive approval |
| File upload + vision | ChatInput (drag/paste/click), chatService multipart | **HIGH** — multipart + preview |
| Model swap via settings | LlamaManager, ModelSelector, SSE status stream | **HIGH** — real-time status |
| New conversation / switch / delete | ChatSidebar, useConversations, appStore, IndexedDB | **MEDIUM** |
| Terminal interaction | Terminal, useTerminal, WebSocket PTY | **MEDIUM** |
| Export conversation (JSON/Markdown) | exportService, ChatSidebar | **LOW** |
| Settings persistence | appStore persist, localStorage | **LOW** |

### Fragile Areas Identified

1. **useChat.ts** (~complex): Manages streaming SSE, tool call accumulation, thinking token extraction, multi-round tool execution, abort controller lifecycle
2. **ChatMessages auto-scroll**: Uses RAF buffer + user-override detection — timing-sensitive
3. **Tool approval WebSocket flow**: Race condition window between approval request and user response
4. **IndexedDB + Zustand dual storage**: Conversations persisted in both — sync edge cases possible
5. **SSE stream parsing in chatService.ts**: Multi-chunk accumulation, `[DONE]` sentinel detection

---

## Part 3: Testing Infrastructure

### What Exists
- bun:test runner (zero-config, discovers `*.test.ts`)
- 21 test files, 336 tests, all pass (717 expect() calls)
- Playwright installed (chromium) for E2E tests

### What's Missing
- **Playwright** — not installed, no browser E2E
- **Vitest/Jest** — not installed for frontend
- **Coverage tools** — none configured (no c8, istanbul)
- **CI/CD** — no GitHub Actions, no automated test runs
- **Test scripts** — no `npm test` in any package.json

---

## Part 4: Improvement Roadmap

### Priority 1: Backend API Route Tests (bun:test)

Add Hono app.request()-based tests for untested routes. No external dependencies needed.

**Targets:**
- [ ] `/api/chat` — SSE streaming with mocked LLM (validate stream format, [DONE], error paths)
- [ ] `/api/chat` — Sampling parameter validation (edge cases: NaN, Infinity, negative)
- [ ] `/api/chat/upload` — Multipart validation, history injection prevention
- [ ] `/api/llama/*` — Status, start/stop/restart/swap (mock llamaManager)
- [ ] `/api/models` — Proxy behavior when LLM server is up/down
- [ ] `/api/mcp/*` — Server connect/disconnect/test
- [ ] `/api/ssh/*` — Connection/tunnel listing

**Estimated: 8-12 new test files, ~100 tests**

### Priority 2: Service Unit Tests

- [ ] llmService.ts — HTTP client with mocked fetch
- [ ] llamaManager.ts — Process lifecycle, router mode, native tools
- [ ] systemPrompt.ts — Native vs XML tool injection, guidelines constant

**Estimated: 3 new test files, ~40 tests**

### Priority 3: Playwright E2E (Browser)

Install Playwright, create browser-based E2E tests against a running dev server.

**Critical journeys:**
- [ ] Load app → see chat interface
- [ ] Send message → receive streamed response
- [ ] File upload → preview → send
- [ ] Open settings → check LLM status
- [ ] Switch conversations → verify persistence
- [ ] Terminal opens and accepts input

**Estimated: 1 playwright.config.ts + 4-6 spec files**

### Priority 4: Security Fixes

- [ ] Add auth to `/api/llama/config` endpoint
- [ ] Add message body size limit to chat routes
- [ ] Add rate limiting middleware

### Priority 5: CI/CD + Coverage

- [ ] Add `test` scripts to package.json files
- [ ] Create GitHub Actions workflow for automated tests
- [ ] Configure coverage reporting (c8 or bun:test coverage)

---

## Implementation Results

### What Was Done

| Item | Before | After | Current |
|------|--------|-------|---------|
| Backend test files | 14 | 18 (+4) | 21 (+7) |
| Backend tests | 220 | 287 (+67) | 336 (+116) |
| Assertions | 442 | 599 (+157) | 717 (+275) |
| Playwright installed | No | Yes (chromium) | Yes |
| E2E browser specs | 0 | 1 (app.spec.ts, 12 tests) | 1 |
| Test scripts in package.json | 0 | 3 (test, test:server, test:e2e) | 3 |

### New Test Files Created

| File | Tests | What It Covers |
|------|-------|---------------|
| `routes/llama.test.ts` | 22 | Status, config (public), presets, start/stop/restart/swap, auth enforcement |
| `routes/chat.test.ts` | 22 | Input validation, sampling params (ranges, types), history, system prompt |
| `config/modelPresets.test.ts` | 11 | Preset lookup, CLI args, INI generation, 35B MoE specifics, router mode args |
| `services/systemPrompt.test.ts` | 12 | Native vs XML tool injection, guidelines, context slots, model name |
| `e2e/app.spec.ts` | 12 | App loads, header, sidebar, settings, chat input, char counter |

### Remaining Gaps (Future Work)

1. **Frontend unit tests** — No React component tests (would need vitest + @testing-library/react)
2. **Chat SSE streaming E2E** — Requires mocked or real LLM to test full round-trip
3. **WebSocket tests** — Terminal and approval channels untested
4. **CI/CD pipeline** — No GitHub Actions workflow yet
5. **Coverage reporting** — No metrics on which lines are tested
6. **MCP/SSH route tests** — Agent didn't create these (lower priority)
7. **Rate limiting** — No middleware for DoS protection
