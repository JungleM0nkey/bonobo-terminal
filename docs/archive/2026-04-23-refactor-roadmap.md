# Code Refactor Roadmap

Generated: 2026-04-23
Last Updated: 2026-04-23

## Overview

Audit of `bonobo-terminal` codebase identified **10 major monoliths** violating Single Responsibility Principle. This roadmap prioritizes refactoring by severity and dependency order.

**Corrections from initial audit:**
- `llamaManager.ts` is **partially already split** — `HealthMonitor`, `CrashTracker`, and `llamaProcessRunner` are already separate files. The remaining issue is `LlamaManagerImpl` itself (851 lines) handling swap logic, config building, and Ollama coordination.
- `modelsStore.ts` split into 8 stores is **over-engineered** — 3-4 focused stores is more practical.
- Phase ordering adjusted to respect dependencies.

---

## Priority 1: Critical — God Objects

### 1. `server/src/services/modelPortal.ts` (1,736 lines)

**Current Problem:** 12+ distinct responsibilities jammed into one file.

| Concern | Description |
|---------|-------------|
| HF API Client | Search, repo info, tree, resolve, token validation |
| GGUF Metadata | Local + remote parsing |
| Download Coordination | Start, pause, resume, cancel, finalize |
| Verification | SHA-256 + file movement |
| Preset Management | Upsert, delete, migration |
| Update Checking | Single-flight caching/fencing |
| Legacy Migration | Bare-path → namespaced subdirs |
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
├── migrationService.ts      # Legacy migration logic
├── orphanDetector.ts        # Orphan file scanning
├── vramClassifier.ts        # VRAM fitting classification
└── errors.ts               # HF error classification + throttling
```

**Migration Path:**
1. Create `services/modelPortal/` directory
2. Extract one concern at a time into new files
3. Re-export from `index.ts` with backward-compatible alias
4. Delete original after all consumers migrated

**Note:** `bundles` (in-memory Map) and `modelPortalEvents` (EventEmitter) should live in `bundleManager.ts` since they're tied to download lifecycle.

---

### 2. `server/src/benchmarks/benchmarkRunner.ts` (1,290 lines)

**Current Problem:** SSE/XML streaming parser mixed with benchmark orchestration and test definitions.

**Proposed Split:**

```
server/src/benchmarks/
├── index.ts                 # Backward-compatible re-exports
├── streamingParser.ts       # streamChat() + SSE parsing + XML tool state machine
├── benchmarkOrchestrator.ts # runToolModeBenchmark() — warmup, modes, cases, retries, stats
├── testCases.ts             # TOOL_MODE_CASES + TOOL_DEFS definitions
└── reportGenerator.ts       # saveReport() + combinedSignal()
```

**Key Extraction:** `streamChat()` (lines 172–400) is a complex SSE parser with XML tool-call state machine — extract to `streamingParser.ts` with a clean `StreamResult` interface.

---

### 3. `server/src/services/llama/llamaManager.ts` (851 lines)

**Current Problem:** `LlamaManagerImpl` handles subprocess lifecycle, health monitoring, crash recovery, swap logic, and Ollama coordination. Note: `HealthMonitor`, `CrashTracker`, and `llamaProcessRunner` are **already extracted** to separate files.

**Proposed Split:**

```
server/src/services/llama/
├── llamaManager.ts          # Thin orchestrator — wires existing sub-modules
├── swapCoordinator.ts       # Router mode vs single-mode swap logic
├── configBuilder.ts         # Binary path + CLI arg building
└── ollamaSummarizer.ts      # Ollama unload/reload coordination (if needed)
```

**Keep in existing files (already extracted):**
- `llamaHealthMonitor.ts` — Health polling, crash-loop detection
- `llamaCrashTracker.ts` — Crash ring buffer
- `llamaProcessRunner.ts` — Process spawning, stdout/stderr piping, adoption polling

**Note:** The remaining 851 lines in `llamaManager.ts` is large but is genuinely an orchestrator that wires together the already-extracted sub-modules.

---

## Priority 2: High — Feature Monoliths

### 4. `server/src/services/chat/chatOrchestrator.ts` (761 lines)

**Current Problem:** `orchestrateChat()` mixes streaming loop, context compression, and post-round outcome analysis.

**Proposed Split:**

```
server/src/services/chat/
├── index.ts                 # Re-exports for backward compat
├── chatOrchestrator.ts      # orchestrateChat() — thin orchestration
├── contextCompression.ts    # compressAndTrimContext(), ageToolResults, compactIfNeeded
└── outcomeAnalyzer.ts       # handlePostRoundOutcome() + isContentTruncated()
```

**Note:** `handlePostRoundOutcome` (lines 241–410) is the primary extraction target — it handles truncation detection, abandoned intent nudging, empty response rescue, and thinking rescue. Extract with `isContentTruncated` helper since both live in the same logical unit.

**Already extracted (do not move):**
- `roundExecutor.ts` — Round execution
- `fallbackRouter.ts` — LLM fallback + retry
- `orchestrationPrep.ts` — Context assembly
- `stuckDetector.ts` — Stuck detection

---

### 5. `server/src/services/ltxService.ts` (521 lines)

**Current Problem:** LTX container lifecycle, RAM management, VRAM pre-flight, health polling all in one class.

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

**Note:** `ensureRunning()` (lines 282–401) is deeply nested and handles multiple concerns — extract `resourceManager.ts` for the RAM/VRAM logic and `healthPoller.ts` for the polling loop.

---

### 6. `src/stores/modelsStore.ts` (420 lines)

**Current Problem:** 9 unrelated Zustand slices crammed into one store.

**Proposed Split (pragmatic 3-store approach):**

```
src/stores/models/
├── index.ts                 # Combined exports for backward compat
├── modelsStore.ts           # Installed models + updates
├── searchStore.ts           # Search query, sort, results
└── downloadStore.ts         # Download management, SSE streaming, orphan scan, mmproj prompt
```

**Rationale:** 8 separate stores creates Zustand `combine` overhead. 3 stores by functional area (installed+updates, search, downloads) is more practical. The "9 concerns" in the audit share enough lifecycle that splitting further is diminishing returns.

**Already extracted:**
- `tokenPromptStore` — This is a UI concern (modal state), not a data concern — belongs in `uiStore` or local component state.

---

## Priority 3: Medium — Component/Hook Splitting

### 7. `src/components/chat/ChatInput.tsx` (423 lines)

**Proposed Split:**

```
src/components/chat/
├── ChatInput.tsx            # Thin container — wires sub-components
├── ChatInputField.tsx       # Text input + state + input history
├── SlashCommandMenu.tsx     # Slash command autocomplete
├── FileAttachmentPanel.tsx # File attachment + preview
├── ModelPickerOverlay.tsx   # Model picker modal
├── InputToolbar.tsx         # Send/stop buttons, copy/export, quota
└── CharacterStatus.tsx      # Character/speed status display
```

**Note:** `ModelStatusBanner` could be a separate component or folded into `InputToolbar` depending on usage frequency.

---

### 8. `src/hooks/useChatActions.ts` (276 lines)

**Current Problem:** Single hook handles screenshot, debug dump, slash commands, and message sending.

**Proposed Split:**

```
src/hooks/
├── useChatActions.ts        # Thin orchestrator — wires sub-hooks
├── useScreenshot.ts         # Tab screenshot capture
├── useDebugDump.ts          # Debug dump export
└── useSlashCommands.ts      # Slash command parsing + execution
```

**Rationale:** `useConversation.ts` and `useMessageSender.ts` are not clean extractions — the message sending logic is too intertwined with slash command handling and the `useChat` hook. Keep it in `useChatActions` or `useChat`.

**Already separate:**
- `slashCommands.ts` — Slash command parsing + execution (imported, not in the hook)

---

### 9. `server/src/services/downloadManager.ts` (421 lines)

**Proposed Split:**

```
server/src/services/
├── downloadManager.ts       # Orchestration + concurrency limiting
├── downloadPersistence.ts   # JSON persistence
├── downloadValidator.ts     # URL validation (private network blocking)
└── chunkManager.ts          # Chunk cleanup
```

---

### 10. `server/src/services/knowledge/knowledgeService.ts` (~400 lines)

**Proposed Split:**

```
server/src/services/knowledge/
├── knowledgeService.ts      # Thin orchestrator
├── ingestionPipeline.ts     # Document ingestion + dedup
├── chunker.ts               # Document chunking logic
├── vectorStore.ts           # Qdrant batch saving
└── indexStore.ts            # SQLite indexing
```

**Note:** `summaryGenerator.ts` and `deletionCascade.ts` are small enough to keep in `knowledgeService.ts` or `ingestionPipeline.ts`.

---

## Recommended Refactor Order

```
Phase 1: Foundation (no dependencies on other splits)
  └─ modelPortal.ts → hfClient, ggufMetadata, verification, vramClassifier, errors

Phase 2: High-priority services
  └─ benchmarkRunner.ts → streamingParser (clean extraction, no shared state)
  └─ llamaManager.ts → swapCoordinator, configBuilder (uses existing sub-modules)

Phase 3: Chat pipeline (depends on llamaManager)
  └─ chatOrchestrator.ts → contextCompression, outcomeAnalyzer
  └─ ltxService.ts → containerLifecycle, resourceManager, healthPoller

Phase 4: Frontend stores & components
  └─ modelsStore.ts → 3-store split (models, search, download)
  └─ ChatInput.tsx → sub-components
  └─ useChatActions.ts → useScreenshot, useDebugDump, useSlashCommands

Phase 5: Remaining services
  └─ downloadManager.ts
  └─ knowledgeService.ts
```

**Dependency notes:**
- `chatOrchestrator.ts` imports `llamaManager.ts` — refactor them in any order since the public API doesn't change
- `ltxService.ts` is a leaf service (SSH to melmbox) — can be refactored independently

---

## Principles to Follow

1. **Extract, don't rewrite** — Move code, don't rewrite behavior
2. **One concern per file** — If a module has >3 reasons to change, split it
3. **Backward compatibility** — Use `index.ts` re-exports to avoid breaking consumers
4. **Test after each extraction** — Verify existing tests pass after each step
5. **No new monoliths** — New code should follow SRP strictly
6. **Don't oversplit** — 8 Zustand stores adds `combine` overhead; 3-4 focused stores often enough

---

## Not Listed (Reviewed and Dismissed)

| File | Lines | Decision |
|------|-------|----------|
| `server/src/services/agents/researchAgentService.ts` | 482 | Large but single responsibility (research agent) |
| `server/src/services/mcp/mcpConnectionManager.ts` | 298 | Manageable complexity, already well-structured |
| `server/src/services/tools/toolRouter.ts` | 241 | Single responsibility (tool routing) |
| `server/src/services/systemPrompt.ts` | 183 | Reasonable size for a complex service |
