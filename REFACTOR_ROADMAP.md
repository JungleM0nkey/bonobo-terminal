# Code Refactor Roadmap

Generated: 2026-04-23
Last Updated: 2026-04-24

## Overview

Re-audit of `bonobo-terminal` codebase after changes on main. Status:

| File | Prev Audit | Current | Change |
|------|------------|---------|--------|
| `modelPortal.ts` | 1,736 | **1,819** | 🔴 Worse — B-2 migration added |
| `llamaManager.ts` | 851 | 851 | 🟡 Same |
| `chatOrchestrator.ts` | 761 | 761 | 🟢 Better — 6 sub-modules extracted |
| `ltxService.ts` | 521 | 521 | 🟡 Same |
| `downloadManager.ts` | 421 | 421 | 🟡 Same |
| `modelsStore.ts` | 420 | **512** | 🔴 Worse — +92 lines, now 9 slices crammed in |
| `modelPortalApi.ts` | 356 | **502** | 🔴 Worse — +146 lines, crossed 500-line threshold |
| `ChatInput.tsx` | 423 | 423 | 🟡 Same |
| `useChatActions.ts` | 276 | 276 | 🟡 Same |

**Net assessment:** `modelPortal.ts` is the critical priority (grew, not shrank). Two frontend files (`modelsStore.ts`, `modelPortalApi.ts`) are now worse than previously audited. `chatOrchestrator.ts` refactored positively.

---

## Priority 1: Critical — God Objects

### 1. `server/src/services/modelPortal.ts` (1,819 lines)

**Status:** 🔴 **GROWN since last audit** — now the largest file in the codebase (73KB).

**Why it's worse:** A ~400-line Cluster B-2 migration block was added (bare-path → subdirectory layout migration). This is a one-shot task that should NOT live in the main service file.

**12+ distinct responsibilities still jammed together:**
| Concern | Description |
|---------|-------------|
| HF API Client | Search, repo info, tree, resolve, token validation |
| GGUF Metadata | Local + remote parsing |
| Download Coordination | Start, pause, resume, cancel, finalize |
| Verification | SHA-256 + file movement |
| Preset Management | Upsert, delete, migration |
| Update Checking | Single-flight caching/fencing |
| Legacy Migration | Bare-path → namespaced subdirs (B-2 block — NEW) |
| Orphan Detection | Orphan file scanning |
| VRAM Classification | Fitting logic |
| Error Handling | HF error classification + throttling |
| Event Emission | SSE progress |

**Proposed Split:**

```
server/src/services/modelPortal/
├── index.ts                 # Re-exports & backward compat alias
├── hfClient.ts              # HuggingFace API calls only
├── ggufMetadata.ts          # GGUF parsing (local + remote)
├── bundleManager.ts         # Download orchestration (pause/resume/cancel)
├── verification.ts          # SHA-256 + file movement
├── presetStore.ts           # Preset CRUD + migration
├── updateChecker.ts         # Update checking + caching
├── migrationService.ts      # Legacy migration logic (B-1 + B-2)
├── orphanDetector.ts        # Orphan file scanning
├── vramClassifier.ts        # VRAM fitting classification
└── errors.ts               # HF error classification + throttling
```

**Priority extraction order:**
1. `migrationService.ts` — Remove the B-2 migration block (253 lines, one-shot task)
2. `bundleManager.ts` + `verification.ts` — Download lifecycle is the most complex remaining concern
3. Remaining files

---

### 2. `src/stores/modelsStore.ts` (512 lines)

**Status:** 🔴 **GROWN** — +92 lines since last audit.

**Problem:** Now larger than originally audited. 9 unrelated Zustand slices still crammed into one store.

**Proposed Split (3-store pragmatic approach):**

```
src/stores/models/
├── index.ts                 # Combined exports for backward compat
├── modelsStore.ts           # Installed models + updates
├── searchStore.ts           # Search query, sort, results
└── downloadStore.ts         # Download management, SSE streaming, orphan scan, mmproj prompt
```

---

## Priority 2: High — Feature Monoliths

### 3. `server/src/services/ltxService.ts` (521 lines)

**Status:** 🟡 **Unchanged** — still a single class with 5+ concerns.

**Proposed Split:**

```
server/src/services/ltx/
├── index.ts                 # Re-export
├── ltxService.ts            # Thin orchestrator
├── containerLifecycle.ts    # Start/stop/restart
├── resourceManager.ts       # RAM pre-flight, VRAM checking, freeRam
├── healthPoller.ts          # Health polling with progress callbacks
└── failureTracker.ts       # Ring buffer + error cooldown
```

---

### 4. `server/src/services/downloadManager.ts` (421 lines)

**Status:** 🟡 **Unchanged** — mixed responsibilities but stable.

**Proposed Split:**

```
server/src/services/
├── downloadManager.ts       # Orchestration + concurrency limiting
├── downloadPersistence.ts    # JSON persistence
├── downloadValidator.ts     # URL validation (private network blocking)
└── chunkManager.ts          # Chunk cleanup
```

---

### 5. `server/src/services/knowledge/knowledgeService.ts` (~403 lines)

**Status:** 🟡 **Unchanged**.

**Proposed Split:**

```
server/src/services/knowledge/
├── knowledgeService.ts      # Thin orchestrator
├── ingestionPipeline.ts     # Document ingestion + dedup
├── chunker.ts               # Document chunking logic
├── vectorStore.ts           # Qdrant batch saving
└── indexStore.ts            # SQLite indexing
```

---

## Priority 3: Medium — Component/Hook Splitting

### 6. `src/components/chat/ChatInput.tsx` (423 lines)

**Status:** 🟡 **Unchanged**.

**Proposed Split:**

```
src/components/chat/
├── ChatInput.tsx            # Thin container
├── ChatInputField.tsx       # Text input + state + input history
├── SlashCommandMenu.tsx     # Slash command autocomplete
├── FileAttachmentPanel.tsx  # File attachment + preview
├── ModelPickerOverlay.tsx   # Model picker modal
├── InputToolbar.tsx         # Send/stop buttons, copy/export, quota
└── CharacterStatus.tsx       # Character/speed status display
```

---

### 7. `src/hooks/useChatActions.ts` (276 lines)

**Status:** 🟡 **Unchanged**.

**Proposed Split:**

```
src/hooks/
├── useChatActions.ts        # Thin orchestrator
├── useScreenshot.ts         # Tab screenshot capture
├── useDebugDump.ts          # Debug dump export
└── useSlashCommands.ts     # Slash command parsing + execution
```

---

## Already Refactored Positively

### `server/src/services/chat/chatOrchestrator.ts` (761 lines) — 🟢 IMPROVED

This file has been **successfully refactored** since the last audit. Six sub-modules were extracted:

| Extracted Module | Lines | Purpose |
|-----------------|-------|---------|
| `roundExecutor.ts` | 656 | Per-round streaming execution |
| `fallbackRouter.ts` | 495 | LLM endpoint selection + retry logic |
| `orchestrationPrep.ts` | 569 | Pre-orchestration context assembly |
| `streamInterceptor.ts` | 580 | SSE chunk parsing + thinking detection |
| `contextManager.ts` | 420 | Message trimming + token budgeting |
| `stuckDetector.ts` | ~150 | Stuck detection |

**Remaining extraction target:** `handlePostRoundOutcome()` + `isContentTruncated()` (~170 lines) — this is the last major block that should be extracted to `outcomeAnalyzer.ts`.

---

### `server/src/services/llama/llamaManager.ts` (851 lines) — 🟢 PARTIALLY IMPROVED

`ikLlamaUpdater.ts` (778 lines) was split off for binary update management.

**Remaining structure:**
```
server/src/services/llama/
├── llamaManager.ts          # Thin orchestrator (851 lines)
├── llamaHealthMonitor.ts    # Already separate
├── llamaCrashTracker.ts     # Already separate
├── llamaProcessRunner.ts    # Already separate
├── ikLlamaUpdater.ts        # 778 lines — binary updates (split off)
├── swapCoordinator.ts       # (not yet extracted)
└── configBuilder.ts         # (not yet extracted)
```

**Still to extract:** `swapCoordinator.ts` (router mode vs single-mode swap) and `configBuilder.ts` (CLI arg building).

---

## New Large Files to Monitor

These files appeared since the original audit or grew significantly:

| File | Lines | Notes |
|------|-------|-------|
| `server/src/services/llama/ikLlamaUpdater.ts` | 778 | Binary update management — already split, worth monitoring |
| `server/src/services/chat/roundExecutor.ts` | 656 | Extracted from chatOrchestrator — good extraction |
| `server/src/services/chat/streamInterceptor.ts` | 580 | Extracted from chatOrchestrator — good extraction |
| `server/src/services/chat/orchestrationPrep.ts` | 569 | Extracted from chatOrchestrator — good extraction |
| `server/src/services/tools/cliToolLayer.ts` | 523 | CLI tool context — monitor for growth |
| `server/src/services/stores/projectStore.ts` | 508 | Project state — new store, monitor |
| `src/services/modelPortalApi.ts` | 502 | Frontend API client — new file, mirror of backend |
| `server/src/services/chat/fallbackRouter.ts` | 495 | Extracted from chatOrchestrator — good extraction |
| `server/src/services/agents/researchAgentService.ts` | 482 | Research agent — single responsibility, monitor |
| `server/src/services/ssh/sshManager.ts` | 473 | SSH management — monitor for growth |

**Watch:** `cliToolLayer.ts` (523 lines) and `projectStore.ts` (508 lines) are approaching monolith territory.

### New: `src/services/modelPortalApi.ts` (502 lines)

**Status:** 🔴 **GROWN** — +146 lines since last audit (356 → 502). Crossed the 500-line threshold.

**Problem:** This is the frontend API client that mirrors `modelPortal.ts` on the backend. It handles all HF API calls from the frontend (search, repo info, downloads, etc.). It's now a large service that should be monitored for growth.

**Current state:** It's a single file doing many API call types. If it continues growing, split by concern:
```
src/services/
├── modelPortalApi.ts         # Thin orchestrator — wires sub-API clients
├── modelSearchApi.ts         # Search-related API calls
├── modelDownloadApi.ts       # Download management API calls
└── modelUpdatesApi.ts       # Update checking API calls
```

**Note:** Pair this refactor with `modelsStore.ts` split in Phase 2 — both are the frontend mirror of the backend model portal.

---

### Benchmark Files (Monitor — Not Production Code)

The `server/src/benchmarks/` directory contains **5,195 lines** of benchmark code across 7 files:

| File | Lines | Purpose |
|------|-------|---------|
| `benchmarkRunner.ts` | 1,290 | Tool mode comparison (native vs XML) |
| `streaming-benchmark.ts` | 805 | Chat streaming E2E benchmark |
| `research-benchmark.ts` | 795 | Research delegation benchmark |
| `lfm-benchmark.ts` | 786 | LFM model benchmark |
| `security-benchmark.ts` | 572 | Security benchmark |
| `benchmarkStreamClient.ts` | 346 | Shared SSE streaming client |
| `toolmode-benchmark.ts` | 285 | Tool mode benchmark |

**Assessment:** These are **standalone executable scripts** (run via `bun run src/benchmarks/...`), not imported modules. They're development/testing tools with intentional self-contained designs. SRP doesn't apply the same way — each benchmark is a different scenario.

**Risk:** If shared SSE/streaming patterns emerge across them, there's code duplication. Extract a `benchmarkStreamClient.ts` for the common streaming client (already exists at 346 lines — good sign).

**Action:** Add to roadmap only if they start being imported as libraries. For now, monitor for benchmark-specific business logic creeping into production services.

---

## Recommended Refactor Order

```
Phase 1: Critical — modelPortal.ts
  └─ Extract migrationService.ts (remove B-2 migration block)
  └─ Extract bundleManager.ts + verification.ts
  └─ Extract remaining: hfClient, ggufMetadata, presetStore, updateChecker, orphanDetector, vramClassifier, errors

Phase 2: High — Frontend + ltxService
  └─ modelsStore.ts → 3-store split (pair with modelPortalApi.ts split)
  └─ modelPortalApi.ts → searchApi, downloadApi, updatesApi (pair with modelsStore split)
  └─ ltxService.ts → containerLifecycle, resourceManager, healthPoller, failureTracker
  └─ downloadManager.ts → persistence, validator, chunkManager

Phase 3: Medium — remaining files
  └─ knowledgeService.ts → ingestionPipeline, chunker, vectorStore, indexStore
  └─ ChatInput.tsx → sub-components
  └─ useChatActions.ts → useScreenshot, useDebugDump, useSlashCommands
  └─ llamaManager.ts → swapCoordinator, configBuilder

Phase 4: Post-extraction
  └─ chatOrchestrator.ts → extract handlePostRoundOutcome + isContentTruncated to outcomeAnalyzer.ts
```

---

## Principles to Follow

1. **Extract, don't rewrite** — Move code, don't rewrite behavior
2. **One concern per file** — If a module has >3 reasons to change, split it
3. **Backward compatibility** — Use `index.ts` re-exports to avoid breaking consumers
4. **Test after each extraction** — Verify existing tests pass after each step
5. **No new monoliths** — New code should follow SRP strictly
6. **Don't oversplit** — 3-4 focused stores often enough; don't create a file-per-function
7. **Monitor new large files** — `cliToolLayer.ts` and `projectStore.ts` are approaching 500+ lines

---

## Not Listed (Reviewed and Dismissed)

| File | Lines | Decision |
|------|-------|----------|
| `server/src/benchmarks/*.ts` | 346–1,290 | Standalone scripts — not production code |
| `server/src/routes/models.ts` | 503 | Thick HTTP handler (routes → modelPortal) but routes are inherently wiring layers |
| `server/src/services/agents/researchAgentService.ts` | 482 | Single responsibility (research agent) |
| `server/src/services/mcp/mcpConnectionManager.ts` | 298 | Manageable complexity |
| `server/src/services/tools/toolRouter.ts` | 241 | Single responsibility (tool routing) |
| `server/src/services/systemPrompt.ts` | 183 | Reasonable size |
| `server/src/services/chat/roundExecutor.ts` | 656 | Good extraction — single responsibility |
| `server/src/services/chat/streamInterceptor.ts` | 580 | Good extraction — single responsibility |
| `server/src/services/chat/orchestrationPrep.ts` | 569 | Good extraction — single responsibility |
| `server/src/services/chat/fallbackRouter.ts` | 495 | Good extraction — single responsibility |
| `server/src/services/chat/contextManager.ts` | 420 | Good extraction — single responsibility |
