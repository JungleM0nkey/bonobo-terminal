# Adaptive Context Compaction

**Date:** 2026-03-18
**Status:** Approved
**Author:** Claude + ishevchenko

## Problem

The current context management system drops old messages when the token budget is exceeded, optionally summarizing them. This has three issues:

1. **Tool results are never compressed** — a 6K-char `exec_command` output from round 1 stays at full size through all subsequent rounds, even after the model has already used it. At ~1,714 tokens per truncated tool result (6,000 chars / 3.5), three tool calls per round burn ~5,142 tokens of stale context.
2. **Context drops are sudden** — no compression happens until the budget is exceeded, then entire message groups are deleted.
3. **Melmbox dependency** — when the remote summarizer is offline, the system degrades to dumb oldest-first dropping with no summarization.

With a 65K context window and tool-heavy sessions (6+ rounds), a single conversation can burn 30K+ tokens on stale tool results alone.

## Solution

Three-layer progressive compression that runs before every LLM round:

```
currentMessages
  → Layer 1: toolResultAger.age(messages, roundStartIndex)  [compress stale tool results]
  → Layer 2: compactor.compactIfNeeded(messages, softBudget) [merge old turns into rolling summary]
  → Layer 3: smartTrimMessages(messages, budget)             [existing drop logic, last resort]
  → send to LLM
```

## Design Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Summarizer fallback | Local 9B model | Self-sufficient — no external dependency for critical path |
| Tool result compression | ~250-token summary preserving key data | Balanced: retains file paths, errors, numbers |
| Compaction trigger | 60% of soft budget | Adaptive — only kicks in when needed |
| Context size | Keep 65K hard, add 32K soft budget | Best of both — compaction fires early, full context as headroom |
| Local fallback guard | `_compactionInFlight` flag on orchestrator | Avoids race with `activeRequests` counter |
| Rolling summary role | `role: "user"` with sentinel prefix | Prevents Layer 3 from dropping it (only `groups[0]` is protected as system) |

## Layer 1: Tool Result Aging

### Purpose

Compress tool results that the model has already consumed (an assistant message follows them).

### Staleness Boundary

A tool result is "stale" when:
1. At least one subsequent `role: "assistant"` message exists after it in the array, AND
2. Its index is **before** `roundStartIndex` — the message array length at the start of the current round

The `roundStartIndex` parameter is passed by the orchestrator. It equals `currentMessages.length` before appending any new tool results in the current round. This prevents compressing results the LLM hasn't seen yet.

### Behavior

1. Accept `roundStartIndex` parameter from the orchestrator
2. Scan `currentMessages[0..roundStartIndex-1]` for `role: "tool"` messages
3. Skip results already compressed (content starts with `[Compressed]`) or shorter than 1,750 chars (~500 tokens)
4. For each stale result, generate a summary:
   - Prompt: "Summarize this tool output in under 100 words. Preserve file paths, error messages, numbers, and key findings."
   - `max_tokens: 256`, `temperature: 0.1`
5. Replace the original content with the summary, prefixed with `[Compressed]`
6. If summarization fails → fall back to `truncateContent(result, 1750)`

### Summarizer Selection

```
melmbox Qwen3 8B (preferred, ~1-2s)
  → local 9B model (fallback, ~3-5s, only when slot is free)
  → truncateContent(1750) (last resort, 0ms)
```

Local 9B fallback constraints — see "Local 9B Slot Safety" section below.

### Token Savings (Corrected Against Already-Truncated Baseline)

Tool results are already truncated to 6,000 chars (~1,714 tokens) by `chatOrchestrator.ts`. After aging to ~250 tokens:

| Scenario | Before aging | After aging | Savings |
|----------|-------------|-------------|---------|
| 3-tool round | ~5,142 tokens | ~750 tokens | ~4,392 tokens |
| 6 rounds (3 tools each) | ~30,852 tokens | ~4,500 tokens | ~26,352 tokens |

## Layer 2: Rolling Conversation Compaction

### Purpose

Merge old conversation turns into a single running summary before they need to be dropped.

### Trigger

When estimated history tokens exceed 60% of the soft context budget.

**History tokens** = `estimateMessagesTokens(messages.filter(m => m.role !== "system" || m.content.startsWith("[Conversation summary")))` — excludes the system prompt but includes the running summary (which will be absorbed).

Default soft budget: `contextSize / 2` (32,768 for the Q8 65K preset). Configurable per preset via `softContextBudget` field.

**Remote presets:** Layer 2 compaction is disabled for remote presets (`preset.remote === true`). Remote APIs manage their own context limits. If `softContextBudget` is not set and preset is remote, compaction is skipped.

### Behavior

1. After Layer 1 aging, compute history tokens
2. If history tokens < `softBudget * 0.6` → skip
3. Build message groups (using existing `buildGroups()` from contextManager)
4. Identify the recency window: last 4 groups before the current turn
5. Select the oldest N groups outside the recency window until removing them would bring history under `softBudget * 0.5`
6. Find any existing running summary (detected by sentinel: content starts with `[Conversation summary`)
7. Include the existing summary text in the input to the summarizer
8. Summarize all selected content + old summary into a single message (max 512 tokens)
9. Inject the summary as `role: "user"`, content: `[Conversation summary (turns 1-N)]\n\n{summary text}`
10. Place it at index 1 (after the system prompt), replacing any previous summary at that position
11. Remove the compacted groups from the message array

### Summary Detection

The running summary message is identified by:
- `role: "user"` AND
- `content.startsWith("[Conversation summary")`

This sentinel prefix is never generated by actual user input. The compactor searches for this message by prefix, not by index, making it position-resilient.

### Why `role: "user"` Instead of `role: "system"`

`smartTrimMessages` (Layer 3) protects only `groups[0]` (the system prompt) from dropping. A `role: "system"` summary at position 1 would be a separate group that Layer 3 could drop. Using `role: "user"` with a sentinel prefix ensures it's treated as part of the conversation history and only dropped when the recency window + relevance scoring explicitly deprioritizes it — which is the correct behavior for a summary (it should be droppable if truly irrelevant).

### Compaction Prompt

```
Compress this conversation history into a dense summary (max 150 words).
Preserve: decisions made, file paths mentioned, errors encountered,
tool results referenced, environment facts, and action items.
Discard: greetings, thinking-out-loud, verbose tool output details.
```

`max_tokens: 512` for the LLM call. The 150-word instruction keeps output concise; the 512-token limit is the hard cap.

### Key Invariant

The running summary is always a single message. It grows denser, not longer. Each compaction cycle absorbs the previous summary + newly compacted turns into one fresh summary capped at 512 tokens.

### Summarizer Selection

Same fallback chain as Layer 1.

### Latency

Compaction fires 2-3 times per typical session, not every round. Each call adds ~3-8s depending on summarizer.

## Layer 3: Smart Trim (Existing — Unchanged)

The current `smartTrimMessages` in `contextManager.ts` remains as the last-resort safety net. With Layers 1 and 2 doing proactive compression, Layer 3 should rarely activate. No code changes.

## Local 9B Slot Safety

### Problem

The orchestrator calls `llamaManager.markRequestStart()` at the beginning of the chat request. Inside the per-round loop, Layers 1 and 2 run. At that point, `_activeRequests === 1` (the current chat request). Checking `activeRequests === 0` would always be false — the local fallback would never fire.

### Solution

The orchestrator sets a `_compactionInFlight` boolean flag before calling the aging/compaction functions, and clears it after. The `summarizeLocal()` method checks this flag instead of `activeRequests`:

```typescript
// In chatOrchestrator.ts, per-round loop:
llamaManager.setCompactionMode(true);
currentMessages = await ageToolResults(currentMessages, roundStartIndex);
currentMessages = await compactIfNeeded(currentMessages, softBudget);
llamaManager.setCompactionMode(false);
```

```typescript
// In summarizerService.ts, summarizeLocal():
if (llamaManager.status !== "running") return null;
if (!llamaManager.isCompactionMode) return null;  // not called from compaction path
// Safe: the slot is free because the LLM call hasn't started yet for this round
```

During compaction mode, the orchestrator has NOT yet sent the LLM request for the current round — the slot is genuinely free. The local 9B call uses a short `max_tokens: 256` completion that finishes in ~3-5s, after which the main inference proceeds normally.

### Guard Against Concurrent Requests

If two chat requests arrive simultaneously (different conversations), both would enter compaction mode. The second request's local summarization call would compete with the first's. Since `parallelSlots: 1`, one would queue behind the other.

Mitigation: The local fallback has a 10-second timeout. If the slot is occupied by another compaction call, the timeout fires and falls back to `truncateContent()`. This is an acceptable degradation for the rare concurrent case.

## Error Handling

### Fallback Chain

```
melmbox Qwen3 8B (preferred, ~1-2s, no local GPU cost)
  → local 9B model (fallback, ~3-5s, only during compaction mode)
  → truncateContent() (last resort, 0ms, no LLM, just head/tail split)
```

### Failure Modes

| Failure | Behavior |
|---------|----------|
| Melmbox offline | Use local 9B (during compaction mode) |
| Local 9B not running | Use truncateContent() |
| Not in compaction mode | Use truncateContent() (don't use local model outside compaction) |
| Summary too long (finish_reason=length) | Discard, use truncateContent() |
| Summary empty after cleaning | Discard, use truncateContent() |
| Timeout (10s) | Discard, use truncateContent() |
| All summarization fails | Layer 1: truncate to 1,750 chars. Layer 2: skip compaction, let Layer 3 handle it |

## File Changes

| File | Change | Description |
|------|--------|-------------|
| `server/src/services/toolResultAger.ts` | **New** | `ageToolResults(messages, roundStartIndex): Promise<ChatMessage[]>` |
| `server/src/services/conversationCompactor.ts` | **New** | `compactIfNeeded(messages, softBudget): Promise<ChatMessage[]>` |
| `server/src/services/summarizerService.ts` | **Modify** | Add `summarizeLocal(text, maxTokens)` method; add `maxTokens` parameter to existing `summarize()` |
| `server/src/services/chatOrchestrator.ts` | **Modify** | Track `roundStartIndex`, call `setCompactionMode`, insert Layer 1 + 2 before `smartTrimMessages` |
| `server/src/services/llamaManager.ts` | **Modify** | Add `_compactionMode` flag + `setCompactionMode()` / `isCompactionMode` getter |
| `server/src/config/modelPresets.ts` | **Modify** | Add `softContextBudget?: number` to `ModelPreset` interface, set to 32768 for local Q8 presets |
| `server/src/services/contextManager.ts` | **No changes** | Existing smart trim stays as-is |

## Integration Point

In `chatOrchestrator.ts`, the per-round loop. Before the LLM call, after tool results from the previous round have been appended:

```typescript
// Track where current-round messages start (for staleness boundary)
const roundStartIndex = currentMessages.length;

// --- Layers 1 + 2: compress before trimming ---
llamaManager.setCompactionMode(true);
try {
  currentMessages = await ageToolResults(currentMessages, roundStartIndex);
  if (softBudget > 0) {
    currentMessages = await compactIfNeeded(currentMessages, softBudget);
  }
} finally {
  llamaManager.setCompactionMode(false);
}

// --- Layer 3: existing smart trim (last resort) ---
currentMessages = await smartTrimMessages(currentMessages, budget, userMessage);
```

Note: `roundStartIndex` is captured BEFORE aging/compaction modify the array. The ager only processes messages before this index.

## Telemetry

Extend the existing `recordTrim()` call to include compaction metrics:

```typescript
recordTrim(reqTelemetry, {
  // ... existing fields ...
  toolResultsAged: number;       // count of tool results compressed by Layer 1
  compactionFired: boolean;      // whether Layer 2 activated
  compactionSummaryTokens: number; // size of the rolling summary
  summarizerUsed: "melmbox" | "local" | "truncate" | "none";
});
```

## Preset Configuration

```typescript
// ModelPreset interface addition
softContextBudget?: number;  // Compaction triggers at 60% of this. Default: contextSize / 2

// Local preset example
{
  id: "qwen3.5-9b-q8",
  contextSize: 65536,
  softContextBudget: 32768,  // compaction at ~19K history tokens
}

// Remote presets: softContextBudget omitted → compaction disabled
```

## Testing Strategy

### Unit Tests

- **toolResultAger.test.ts**:
  - Stale detection: tool result before `roundStartIndex` with following assistant → compressed
  - Fresh detection: tool result at/after `roundStartIndex` → untouched regardless of following messages
  - Already compressed: content starting with `[Compressed]` → skipped
  - Short results: content < 1,750 chars → skipped
  - Fallback: summarizer failure → truncateContent(1750) applied
  - Message ordering and indices preserved after aging

- **conversationCompactor.test.ts**:
  - Below threshold: history < 60% soft budget → no compaction
  - Above threshold: oldest groups compacted, summary injected at index 1
  - Summary absorption: existing `[Conversation summary` message + new turns → single merged summary
  - Recency window: last 4 groups never compacted
  - System prompt: never included in compaction
  - Summary detection: correctly finds summary by `[Conversation summary` prefix
  - Remote preset: compaction skipped when `softBudget` is 0 or undefined
  - Fallback: summarizer failure → skip compaction, no data loss

- **summarizerService.test.ts** (additions):
  - `summarize()` accepts optional `maxTokens` override
  - `summarizeLocal()`: melmbox offline → local 9B called with correct `max_tokens`
  - `summarizeLocal()`: not in compaction mode → returns null
  - `summarizeLocal()`: llamaManager not running → returns null
  - `summarizeLocal()`: timeout after 10s → returns null

### Integration Tests

- **Happy path**: 20-turn conversation with 3 tool calls per turn. Verify context stays under soft budget, rolling summary contains key facts, Layer 3 does not activate.
- **Degraded service**: melmbox offline, local 9B handles summarization. Verify compaction still works with higher latency.
- **Full degradation**: melmbox offline + local 9B slot busy. Verify truncateContent fallback works, Layer 3 activates as safety net, no crash.

## Performance Expectations

| Metric | Before | After |
|--------|--------|-------|
| Context usage at 6 rounds (3 tools each) | ~30K tokens | ~10K tokens |
| Context usage at 20 turns (mixed) | ~55K tokens (trimming starts) | ~18K tokens (no trimming) |
| Latency per round (no compaction needed) | 0ms overhead | ~5ms (estimation check) |
| Latency per round (Layer 1 aging, 3 results) | N/A | ~2-5s (melmbox) or ~5-8s (local) |
| Latency per round (Layer 2 compaction) | N/A | ~3-8s (one-time summarization) |
| Melmbox offline degradation | Drops messages silently | Compresses via local 9B model |
