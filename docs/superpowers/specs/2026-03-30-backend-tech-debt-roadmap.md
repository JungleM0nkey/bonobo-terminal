# Backend Technical Debt Remediation Roadmap

**Date**: 2026-03-30
**Prior Art**: `2026-03-16-backend-refactoring-roadmap.md` (Phase 1-3 largely completed; Phase 4 partially done)
**Scope**: Remaining monolith decomposition, tool safety hardening, test coverage, config consolidation, code duplication cleanup
**Approach**: 6 phases, each independently deployable. Ordered by risk reduction — safety and correctness first, then structure.

---

## What Was Already Done (March 16 Roadmap)

The following extractions and fixes from the March 16 roadmap are **complete** and should not be revisited:

- `orchestrationPrep.ts` extracted from chatOrchestrator (488 lines — still large, see Phase 3)
- `stuckDetector.ts` extracted (~80 lines, clean)
- `portGuard.ts` extracted (~100 lines, clean)
- `llamaHealthMonitor.ts` extracted (~200 lines, clean)
- `fallbackRouter.ts` extracted (~437 lines)
- `roundExecutor.ts` extracted (~563 lines — still large, see Phase 3)
- `utils/logger.ts` — structured logging with levels (replaces raw console.*)
- `utils/ansi.ts` — shared ANSI constants
- `utils/findBinary.ts` — shared binary path lookup
- `utils/mcpHelpers.ts` — shared MCP text extraction
- Bug fixes: timer leaks, curl safe pattern, tool definition sync, archiver await, drain timer

---

## Rollback Strategy

Each phase committed as a single commit group. `git revert <phase-commit>` to roll back any phase. Phases are independently revertible.

---

## Phase 1: Tool Safety Hardening

**Goal**: Prevent resource exhaustion, disk-filling, and unbounded operations. Highest-impact safety improvements.

**Estimated effort: 3-4 hours**

### 1.1 Download size limits

Add configurable `MAX_DOWNLOAD_SIZE_BYTES` (default 2 GB) to `config/limits.ts`. Enforce in:

- **`tools/downloadFile.ts`** — Check `Content-Length` header before streaming. If header missing, count bytes during streaming and abort at limit. Return clear error: `"File exceeds 2 GB limit. Use exec_command with wget/curl for larger files."`
- **`tools/downloadYoutube.ts`** — Add `--max-filesize 2G` flag to yt-dlp invocation. For playlists, track cumulative size.
- **`tools/downloadDeviantart.ts`** — Add per-file size check during gallery iteration.

### 1.2 Parameter bounds on read operations

Add max-value clamping to prevent context explosion:

- **`tools/readFile.ts`** — Clamp `maxLines` to 2000 (currently unbounded)
- **`tools/readTerminal.ts`** — Clamp `lines` to 500 (currently unbounded)
- **`tools/searchCode.ts`** — Clamp `maxResults` to 200 (currently unbounded default 50)
- **`tools/findFiles.ts`** — Clamp `maxResults` to 500

### 1.3 WebSocket cleanup in generateVideo.ts

Wrap the ComfyUI WebSocket connection in try/finally:

```typescript
const ws = new WebSocket(wsUrl);
try {
  // ... existing message handling, polling, timeout logic
} finally {
  if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
    ws.close();
  }
}
```

Remove the 5 scattered `ws.close()` calls and consolidate to the finally block.

### 1.4 Sudo password cache timeout

In `tools/execCommand.ts`, add a 10-minute TTL to the sudo password cache:

```typescript
interface CachedPassword { value: string; expiresAt: number; }
const sudoPasswords = new Map<string, CachedPassword>();

function getCachedPassword(convId: string): string | null {
  const entry = sudoPasswords.get(convId);
  if (!entry || Date.now() > entry.expiresAt) {
    sudoPasswords.delete(convId);
    return null;
  }
  return entry.value;
}
```

### 1.5 Path traversal guard on screenshots route

In `routes/screenshots.ts`, validate the `id` parameter:

```typescript
const id = decodeURIComponent(c.req.param("id"));
if (id.includes("..") || id.includes("/") || id.includes("\\")) {
  return c.json({ error: "Invalid screenshot ID" }, 400);
}
```

### 1.6 SSRF guard on benchmarks route

In `routes/benchmarks.ts`, validate `baseUrl` is localhost or known LAN:

```typescript
const url = new URL(baseUrl);
const allowed = ["localhost", "127.0.0.1", "192.168.20.2", "192.168.30.50"];
if (!allowed.includes(url.hostname)) {
  return c.json({ error: "baseUrl must be a local address" }, 400);
}
```

**Verification**: `cd server && bun test` — all pass. Manual test: attempt large download, verify abort at limit.

---

## Phase 2: Empty Catch Blocks & Error Handling

**Goal**: Replace ~25 empty catch blocks with appropriate handling. Distinguish "expected and safe to ignore" from "silently losing errors".

**Estimated effort: 2-3 hours**

### 2.1 Audit and classify each empty catch

For each `catch {}` found in the codebase, apply one of three treatments:

**A) Add `/* expected: <reason> */` comment** (already safe, just undocumented):
- `config/presetOverrides.ts:97` — backup copy, non-fatal
- `tools/runCode.ts:313` — best-effort temp file cleanup
- `tools/downloadDeviantart.ts:63` — empty directory check
- `tools/downloadYoutube.ts:182` — best-effort file size stat
- `tools/generateVideo.ts:413` — best-effort temp file cleanup
- `config/sandboxPolicy.ts:72,134,188` — binary/interpreter probe, expected to fail

**B) Add `log.warn()` for unexpected failures**:
- `ws/approvalHandler.ts:81,154,204,246` — WebSocket send failures should be logged
- `ws/terminalHandler.ts:38,110,187` — Terminal write failures should be logged
- `tools/generateVideo.ts:306` — ComfyUI interrupt failure (resource leak risk)
- `tools/runCode.ts:110,132,136,260,325,371` — Sandbox/process cleanup failures
- `tools/findFiles.ts:69,131` — File stat failures during listing
- `config/taskPatterns.ts:88` — Pattern parse failure

**C) Add proper error propagation** (silently losing real errors):
- `services/ltxService.ts:498` — Container restoration failure on startup. Log at warn level and note potential for containers staying stopped.

### 2.2 Fire-and-forget pattern standardization

Currently some fire-and-forget calls use `.catch(() => {})` and others use `.catch((err) => log.warn(...))`. Standardize: all fire-and-forget async calls should log at debug or warn level. Create a utility:

```typescript
// utils/fireAndForget.ts
export function fireAndForget(p: Promise<unknown>, label: string): void {
  p.catch((err) => log.debug(`[fire-forget] ${label}: ${getErrorMessage(err)}`));
}
```

Replace ~10 `.catch(() => {})` calls across `conversations.ts`, `resourceCollector.ts`, `roundExecutor.ts`, `llama.ts`.

**Verification**: `cd server && bun test` — all pass. `grep -rn "catch {}" --include="*.ts" --exclude="*.test.ts"` returns only the commented cases.

---

## Phase 3: Monolith Decomposition (Remaining)

**Goal**: Break files over 500 lines into focused modules. Target: no file over 400 lines (excluding test files and pure data files).

**Estimated effort: 6-8 hours**

### 3.1 llamaManager.ts (834 -> ~450)

Already extracted: HealthMonitor, PortGuard, CrashTracker. Still too large. Extract:

**`services/llamaProcessRunner.ts`** (~200 lines):
- `_startInner()` process spawning logic (binary validation, arg building, Bun.spawn)
- `_pipeOutput()` rate-limited output handling
- `_adoptProcess()` and `_startAdoptedPollLoop()` / `_stopAdoptedPollLoop()`
- Exports: `spawnLlamaProcess(preset, port)`, `adoptProcess(pid, port)`, `pipeProcessOutput(proc, onLine)`

**Remaining llamaManager.ts** (~450 lines):
- Lifecycle orchestration: start/stop/swap/destroy
- Auto-restart coordination
- Status/event emission
- Uses ProcessRunner, HealthMonitor, PortGuard, CrashTracker

### 3.2 roundExecutor.ts (563 -> ~350)

Extract:

**`services/streamReader.ts`** (~150 lines):
- The SSE read loop (lines ~160-350): chunk-by-chunk reading, content accumulation, thinking content handling
- Exports: `readStream(reader, interceptor, callbacks)` returning `StreamReadResult`

**Remaining roundExecutor.ts** (~350 lines):
- Round orchestration: call LLM, read stream, execute tools, check stuck
- Tool result processing and approval flow
- Round telemetry

### 3.3 orchestrationPrep.ts (488 -> ~300)

Extract:

**`services/contextBuilders.ts`** (~150 lines):
- `buildSSHContext(history)` — SSH detection and context assembly
- `buildTerminalContext(convId)` — PTY state assembly
- `buildCliContext(message)` — CLI tool layer context
- `buildMemoryContext(message, convId)` — Memory search and injection
- Each returns a string or null; orchestrationPrep concatenates them

**Remaining orchestrationPrep.ts** (~300 lines):
- `prepareOrchestration()` calling context builders
- Image resizing, preset resolution, tool selection
- `waitForModelReady()`, `isConnectionError()`, `finalizeStream()`

### 3.4 cliToolLayer.ts (664 -> ~450)

Extract:

**`services/cliPromptBuilder.ts`** (~120 lines):
- System prompt building logic (currently lines ~542-647)
- Template-driven string building instead of concatenation
- Exports: `buildCliSystemPromptSection(profiles, activeProfile, context)`

**Remaining cliToolLayer.ts** (~450 lines):
- Profile detection, source loading, TTL caching
- Keyword gating, context injection decisions

### 3.5 streamInterceptor.ts (532 -> ~350)

Extract:

**`services/toolCallParser.ts`** (~150 lines):
- XML tool call parsing (`parseToolCallContent()`)
- Tool call argument extraction and sanitization
- Exports: `parseToolCalls(content)`, `sanitizeParamValue(val)`

**Remaining streamInterceptor.ts** (~350 lines):
- SSE chunk processing, thinking extraction
- State management for incremental parsing

### 3.6 mcpClient.ts (507 -> ~350)

Extract:

**`services/mcpConnectionManager.ts`** (~120 lines):
- Connection/reconnection logic, timer management
- Server entry lifecycle (connect, disconnect, reconnect scheduling)
- Exports: class `McpConnectionManager`

**Remaining mcpClient.ts** (~350 lines):
- Tool/resource discovery, request routing
- Cached tool list management

### 3.7 generateVideo.ts (445 -> ~250)

Extract:

**`tools/comfyuiWorkflow.ts`** (~120 lines):
- Workflow JSON building (image-to-video parameters)
- Prompt upload and queue submission
- Exports: `buildWorkflow(imagePath, opts)`, `submitWorkflow(baseUrl, workflow)`

**`tools/comfyuiProgress.ts`** (~80 lines):
- WebSocket progress monitoring
- Progress message parsing
- Exports: `monitorProgress(wsUrl, promptId, onProgress)` returning Promise

**Remaining generateVideo.ts** (~250 lines):
- High-level orchestration: validate input, submit workflow, monitor, download result
- LTX service coordination

### 3.8 benchmarkRunner.ts (1282 -> ~400 + modules)

Extract:

**`benchmarks/benchmarkCases.ts`** (~300 lines):
- Test case definitions (hardcoded prompts, tool schemas, expected patterns)
- Import tool definitions from `config/toolDefs/` instead of duplicating

**`benchmarks/benchmarkMetrics.ts`** (~150 lines):
- Metric calculation, statistical aggregation
- Report formatting

**`benchmarks/sseStreamClient.ts`** (~150 lines):
- SSE stream reading client used by benchmark runner
- Could potentially share with production SSE reading

**Remaining benchmarkRunner.ts** (~400 lines):
- Benchmark orchestration, case selection, result collection

**Verification**: `cd server && bun test` — all pass. No non-test, non-data file exceeds ~450 lines. Manual smoke test: chat request with tool calling works end-to-end.

---

## Phase 4: Config Consolidation

**Goal**: Centralize scattered constants. Make timeouts and limits tunable without code changes.

**Estimated effort: 2-3 hours**

### 4.1 Create `config/limits.ts`

Centralize all timeout, size, and threshold constants currently scattered across services:

```typescript
// config/limits.ts
export const LIMITS = {
  // Stall/round timeouts
  localStallTimeoutMs:   env("LOCAL_STALL_TIMEOUT_MS", 60_000),
  remoteStallTimeoutMs:  env("REMOTE_STALL_TIMEOUT_MS", 120_000),
  localRoundTimeoutMs:   env("LOCAL_ROUND_TIMEOUT_MS", 120_000),
  remoteRoundTimeoutMs:  env("REMOTE_ROUND_TIMEOUT_MS", 300_000),

  // Tool result limits
  maxToolResultChars:    env("MAX_TOOL_RESULT_CHARS", 6000),
  maxDiscoveryResultChars: env("MAX_DISCOVERY_RESULT_CHARS", 16000),
  wrapUpNudgeRound:      6,

  // Download limits
  maxDownloadSizeBytes:  env("MAX_DOWNLOAD_SIZE_BYTES", 2 * 1024 * 1024 * 1024),

  // Process management
  stopTimeoutMs:         5000,
  swapTimeoutMs:         90_000,
  gpuCooldownMs:         5000,
  autoRestartCooldownMs: 8000,
  autoRestartMinUptimeMs: 10_000,
  crashLoopThreshold:    3,
  crashLoopWindowMs:     60_000,

  // File upload limits
  maxUploadSizeBytes:    10 * 1024 * 1024,
  maxKnowledgeFileSizeBytes: 512 * 1024,

  // Read operation bounds
  maxReadFileLines:      2000,
  maxReadTerminalLines:  500,
  maxSearchResults:      200,
  maxFindResults:        500,

  // LTX/ComfyUI
  ltxIdleTimeoutMs:      5 * 60 * 1000,
  ltxHealthPollMs:       3000,
  ltxHealthTimeoutMs:    120_000,
  ltxVramThresholdMb:    4096,
  ltxVramMaxAfterUnloadMb: 6144,
  ltxRamMinAvailableMb:  8192,

  // Completion
  maxCompletionTokens:   2048,

  // Sudo
  sudoPasswordTtlMs:     10 * 60 * 1000,
} as const;

function env(key: string, fallback: number): number {
  const v = process.env[key];
  return v ? parseInt(v, 10) : fallback;
}
```

### 4.2 Migrate services to use `LIMITS`

Update imports in:
- `fallbackRouter.ts` — remove local timeout constants
- `roundExecutor.ts` — remove local result-size constants
- `llamaManager.ts` — remove local process-management constants
- `ltxService.ts` — remove local LTX constants
- `tools/downloadFile.ts`, `downloadYoutube.ts`, `downloadDeviantart.ts` — use download limit
- `tools/readFile.ts`, `readTerminal.ts`, `searchCode.ts`, `findFiles.ts` — use read bounds
- `services/fileUploadService.ts`, `knowledgeService.ts` — use upload limits

### 4.3 Narrow tool router regex patterns

The "search" trigger is too broad — it fires on nearly every message. Tighten:

```typescript
// Before (fires on "where", "find", "type", "const", etc.):
/find|search|grep|where|locate|definition|function|class|import|struct|method|symbol|pattern|codebase|reference|usage|variable|type|interface|enum|const|export/i

// After (require code-search intent):
/\b(grep|search\s*(code|files?|for)|find\s*(definition|function|class|import|usage|reference|symbol)|locate\s+\w+|codebase|code\s*search)\b/i
```

Similarly tighten "web" trigger — currently fires on any URL in the message even when the user isn't asking for web tools.

**Verification**: `cd server && bun test` — update `toolRouter.test.ts` to verify new patterns don't break existing matches and no longer fire on false positives like "where should I put this" or "find a good approach".

---

## Phase 5: Test Coverage for Core Services

**Goal**: Add unit/integration tests for the 7 highest-risk untested services. Target: 75% service test coverage (up from 53%).

**Estimated effort: 8-10 hours**

### 5.1 roundExecutor.test.ts

Test the per-round execution loop:
- Stream reading with mock SSE responses
- Tool call detection and dispatch
- Stuck detection integration
- Content truncation at limits
- Abort signal handling
- Error classification (connection errors, timeouts, empty responses)

### 5.2 fallbackRouter.test.ts

Test retry and fallback logic:
- Stall timeout fires correctly
- Round timeout fires correctly
- Local-to-remote fallback triggers on connection errors
- AbortSignal propagation
- Timer cleanup on success and error

### 5.3 llamaManager.test.ts

Test process lifecycle (mock Bun.spawn):
- Start with valid preset → status transitions
- Start with missing binary → clear error
- Crash detection → auto-restart with cooldown
- Crash loop detection → stops restarting
- Swap between presets
- Adopted process polling
- Port conflict handling

### 5.4 orchestrationPrep.test.ts

Test context assembly:
- Tool selection based on message keywords
- Image handling for remote vs local
- Preset resolution for remote models
- Context builder integration (SSH, terminal, CLI, memory)
- Token budget calculation

### 5.5 conversationStore.test.ts

Test conversation persistence:
- Create, read, update, delete
- Message append and retrieval
- Title generation
- Concurrent access (conversation locking)

### 5.6 ltxService.test.ts

Test LTX lifecycle (mock SSH):
- ensureRunning with health check pass
- ensureRunning with VRAM/RAM pre-flight failure
- Idle shutdown scheduling
- Error cooldown and recovery
- Container stop/start orchestration
- Adopted running container

### 5.7 sessionState.test.ts

Test session state tracking:
- Recording and retrieving tool calls per conversation
- State isolation between conversations
- Cleanup on conversation end

**Verification**: `cd server && bun test` — all tests pass. Coverage report shows >75% of services have tests.

---

## Phase 6: Code Duplication Cleanup

**Goal**: Eliminate remaining duplication patterns. Create shared utilities for repeated code.

**Estimated effort: 3-4 hours**

### 6.1 Shared tool argument validator

Replace 50+ `String(args.X ?? "")` instances:

```typescript
// utils/toolArgs.ts
export function str(args: Record<string, unknown>, key: string, fallback = ""): string {
  const v = args[key];
  return typeof v === "string" ? v : (v != null ? String(v) : fallback);
}

export function num(args: Record<string, unknown>, key: string, fallback: number): number {
  const v = Number(args[key]);
  return Number.isNaN(v) ? fallback : v;
}

export function bool(args: Record<string, unknown>, key: string, fallback = false): boolean {
  const v = args[key];
  return typeof v === "boolean" ? v : fallback;
}
```

Update all tool files to use these helpers instead of inline coercion.

### 6.2 PersistentCache utility

Replace repeated TTL-cache-with-file-persistence pattern:

```typescript
// utils/persistentCache.ts
export class PersistentCache<T> {
  private data: T | null = null;
  private expiresAt = 0;

  constructor(
    private filePath: string,
    private ttlMs: number,
    private parse: (raw: string) => T,
    private serialize: (data: T) => string,
  ) {}

  get(): T | null { /* check TTL, read file if expired */ }
  set(value: T): void { /* write to file, update TTL */ }
  invalidate(): void { /* clear cache */ }
}
```

Candidates for migration: `cliToolLayer.ts` (access levels, sources caches), `synthetic.ts` (API key caching).

### 6.3 Consistent tool return format

Currently tools return plain strings. Standardize at the executor level:

- Tools continue returning strings (no change to tool implementations)
- `toolExecutor.ts` wraps all results in a consistent format for the LLM
- Error results always prefixed with `"Error: "` (already mostly true, enforce it)

### 6.4 Remove benchmarkRunner tool definition duplicates

In `benchmarks/benchmarkRunner.ts`, replace hardcoded tool schema objects with imports from `config/toolDefs/`:

```typescript
import { CORE_TOOL_DEFINITIONS } from "../config/toolDefinitions.js";
// Use actual tool definitions instead of duplicated JSON objects
```

**Verification**: `cd server && bun test` — all pass. `grep -rn "String(args\." --include="*.ts" --exclude="*.test.ts" | wc -l` shows significant reduction.

---

## Out of Scope (Deferred)

These were identified in the audit but deliberately excluded:

- **ikLlamaUpdater.ts decomposition** (591 lines) — Well-structured state machine, safety-critical binary management. Deferred until test coverage exists (from March 16 roadmap, rationale unchanged).
- **modelPresets.ts data/logic split** (625 lines) — Preset data and `presetToArgs()` are tightly coupled by design. Splitting would create indirection without clear benefit. Pure data files are acceptable at this size.
- **Rate limiting on routes** — Single-user app behind auth token, low risk.
- **OpenAPI spec generation** — Nice-to-have, not blocking anything.
- **Type centralization** — Domain types collocated with their services is acceptable. Moving all to `types/` would create a kitchen-sink file.
- **orchestrationPrep 15-service coupling** — Reduced by context builder extraction (Phase 3.3). Remaining coupling is inherent to the orchestration role — it *must* assemble context from many sources.

---

## Dependencies Between Phases

```
Phase 1 (safety)  ──────────────────────────> can deploy independently
Phase 2 (catch blocks)  ────────────────────> can deploy independently
Phase 3 (decomposition) ───> depends on Phase 2 (catch blocks must be annotated before moving code)
Phase 4 (config)  ──────────> depends on Phase 3 (constants move to limits.ts after files are split)
Phase 5 (tests)  ───────────> depends on Phase 3 (test the final module boundaries)
Phase 6 (dedup)  ───────────> independent, can run in parallel with Phase 4-5
```

**Recommended execution order**: Phase 1 → Phase 2 → Phase 3 → (Phase 4 + Phase 6 in parallel) → Phase 5

---

## Summary

| Phase | Items | Effort | Impact |
|-------|-------|--------|--------|
| Phase 1: Tool Safety | 6 | 3-4h | Prevents resource exhaustion, SSRF, path traversal |
| Phase 2: Error Handling | 2 | 2-3h | Eliminates silent failures, standardizes fire-and-forget |
| Phase 3: Monolith Decomposition | 8 | 6-8h | No file over ~450 lines, clean module boundaries |
| Phase 4: Config Consolidation | 3 | 2-3h | All constants tunable, regex precision improved |
| Phase 5: Test Coverage | 7 | 8-10h | 75%+ service coverage, core paths tested |
| Phase 6: Duplication Cleanup | 4 | 3-4h | Shared utilities, consistent patterns |
| **Total** | **30 items** | **24-32h** | |

### Key Metrics (Before → After)

| Metric | Before | After |
|--------|--------|-------|
| Files >500 lines | 11 | 2 (modelPresets data, ikLlamaUpdater deferred) |
| Empty catch blocks (uncommented) | ~25 | 0 |
| Service test coverage | 53% | 75%+ |
| Scattered config constants | ~20 locations | 1 centralized file |
| Tool argument coercion patterns | 50+ inline | Shared utility |
| Download size limits | None | 2 GB default, configurable |
| Read operation bounds | Unbounded | Clamped with documented maximums |
