# Stability Audit — 2026-03-19

## Context
App hangs/crashes after 1-3 prompts, requiring manual restart. Three parallel code-explorer agents audited the backend orchestrator, frontend SSE/WS handling, and IndexedDB/conversation lifecycle.

## Findings (Consolidated, Priority Order)

### CRITICAL — Immediate Fix Required

#### 1. `conversationLocks` permanent deadlock
**File:** `server/src/routes/chat.ts:24-37`
**Symptom:** After ANY orchestrator error, all subsequent requests for that conversation hang forever.
**Root Cause:** If `streamSSE` throws before the callback is entered, the `release` function is never assigned, so `next` in `conversationLocks` never resolves. Every subsequent request `await prev` forever.
**Fix:** Wrap lock acquisition so `release` is always called, even if `streamSSE` throws.
**Status:** NOT FIXED

#### 2. Frontend `pendingApprovals` never cleared on conversation switch/delete
**File:** `src/hooks/useToolApproval.ts:91-97`
**Symptom:** Orphaned approvals accumulate, backend stays blocked waiting for response on dead WS.
**Root Cause:** Cleanup function closes the WS but doesn't drain `pendingApprovals` Map entries for the old conversation.
**Fix:** In cleanup, call `removePendingApproval` for all entries, and auto-deny them on the backend.
**Status:** FIXED — cleanup now auto-denies all pending approvals and closes WS unconditionally

#### 3. Page freeze on load — bulk conversation rendering
**File:** `src/hooks/useConversations.ts:17-64`, `appStore.ts:152-159`
**Symptom:** Page freezes on initial load with multiple conversations containing tool results.
**Root Cause:** `bulkAddConversations` triggers a single React render that mounts ALL messages for ALL conversations synchronously. Each message with tool calls runs `preprocessMermaid` via `useMemo`, blocking the main thread.
**Fix:** Only load messages for the active conversation; lazy-load others on tab switch. Or skip `preprocessMermaid` for collapsed tool results.
**Status:** PARTIALLY FIXED — truncated tool results in IndexedDB (Fix 4), skipped preprocessMermaid during streaming (Fix 11)

#### 4. `inlineToolCalls` stored unbounded in IndexedDB
**File:** `src/services/storageService.ts:100-115`
**Symptom:** Multi-MB JSON blobs per message, all deserialized on page load.
**Root Cause:** `saveMessage` serializes full `inlineToolCalls` including 19KB+ tool results. No truncation or eviction.
**Fix:** Truncate `result` fields in `inlineToolCalls` before saving (keep first 500 chars for display). Full results are ephemeral — already consumed by the LLM.
**Status:** FIXED — results truncated to 500 chars before saving

### HIGH — Reliability Improvements

#### 5. `requestApproval` 5-minute timeout blocks conversation lock
**File:** `server/src/ws/approvalHandler.ts:166`
**Symptom:** Ignored approval prompt blocks the conversation for up to 5 minutes.
**Fix:** Reduce timeout to 60s. Auto-deny when the WS reconnects with a different socket.
**Status:** NOT FIXED

#### 6. `compactIfNeeded` still calls melmbox summarizer (15-25s blocking)
**File:** `server/src/services/conversationCompactor.ts:149-163`
**Symptom:** Silent 15-25s freeze between rounds when melmbox is cold.
**Root Cause:** Tool result ager was fixed to use truncation, but conversation compactor still uses the full summarizer fallback chain.
**Fix:** Add a fast-path: if melmbox responds within 2s, use summary; else fall through to truncation immediately.
**Status:** FIXED — 3s fast-fail timeout with truncation fallback

#### 7. `smartTrimMessages` embedding batch timeout up to 30s
**File:** `server/src/services/embeddingService.ts:127-132`
**Symptom:** 30s blocking per round when melmbox embedding service is slow.
**Fix:** Reduce `MAX_BATCH_TIMEOUT_MS` to 10s. Fall back to oldest-first trim on timeout.
**Status:** FIXED — reduced MAX_BATCH_TIMEOUT_MS from 30s to 10s

#### 8. Stream retry after auto-restart has no AbortSignal
**File:** `server/src/services/chatOrchestrator.ts:421-431`
**Symptom:** Retry fetch can't be aborted; runs indefinitely for remote presets.
**Fix:** Pass `roundAbortCtrl.signal` to retry `streamChatCompletion` call.
**Status:** NOT FIXED

#### 9. Remote `reader.read()` has no timeout
**File:** `server/src/services/chatOrchestrator.ts:508-509`
**Symptom:** Remote API connection drop → infinite hang.
**Fix:** Apply the same stall timeout used for local models to remote models (or a configurable value).
**Status:** NOT FIXED

#### 10. Delete conversation doesn't abort in-flight stream
**File:** `src/hooks/useChat.ts:11`, `src/stores/appStore.ts:160`
**Symptom:** Deleted conversation's stream continues, burning tokens and holding connections.
**Fix:** `removeConversation` should abort the conversation's `AbortController` from the module-scope map.
**Status:** NOT FIXED

### MEDIUM — Performance & Correctness

#### 11. `preprocessMermaid` runs on every streaming RAF tick
**File:** `src/components/chat/StreamingMarkdown.tsx:131`
**Fix:** Skip `preprocessMermaid` when `isStreaming=true` (mermaid plugin is already disabled during streaming).
**Status:** FIXED — skipped when isStreaming=true

#### 12. `repomapService.generate` has no subprocess timeout
**File:** `server/src/services/repomapService.ts:78-85`
**Fix:** Add `AbortSignal.timeout(10_000)` or `setTimeout` + process kill.

#### 13. `mcpClient.fetchTools` / `listTools` has no timeout
**File:** `server/src/services/mcpClient.ts:391-395`
**Fix:** Apply same `Promise.race` timeout pattern as `callTool`.

#### 14. `endRequest` not called on all error return paths
**File:** `server/src/services/chatOrchestrator.ts:407,439,445`
**Fix:** Move `endRequest` call to the `finally` block alongside `markRequestEnd`.

#### 15. `useLlamaStatus` leaks timer handles from `readWithTimeout`
**File:** `src/hooks/useLlamaStatus.ts`
**Fix:** Clear timeout when `reader.read()` resolves first.

#### 16. Orphaned messages from `saveMessage` race with `deleteConversation`
**File:** `src/hooks/useConversations.ts:99-100`, `src/hooks/useChat.ts:41`
**Fix:** Await `saveMessage` or add periodic orphan cleanup.

#### 17. WebSocket not closed when `readyState === CONNECTING`
**File:** `src/hooks/useToolApproval.ts:93`
**Fix:** Close unconditionally in cleanup.
