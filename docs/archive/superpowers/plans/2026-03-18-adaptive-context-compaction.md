# Adaptive Context Compaction — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add progressive context compression (tool result aging + rolling conversation compaction) so tool-heavy sessions stay under budget without losing context.

**Architecture:** Three-layer pipeline inserted before the existing `smartTrimMessages` call in the per-round orchestrator loop. Layer 1 compresses stale tool results. Layer 2 merges old turns into a rolling summary. Layer 3 (existing) drops least-relevant groups as a last resort. The melmbox summarizer is preferred; the local 9B model is the fallback; `truncateContent()` is the final fallback.

**Tech Stack:** Bun + TypeScript, `bun:test`, existing `summarizerService.ts` / `contextManager.ts` / `chatOrchestrator.ts`.

**Spec:** `docs/superpowers/specs/2026-03-18-adaptive-context-compaction-design.md`

---

## Task 1: Add `softContextBudget` to ModelPreset

**Files:**
- Modify: `server/src/config/modelPresets.ts`
- Modify: `server/src/config/modelPresets.test.ts`

- [ ] **Step 1: Add field to interface**

In `server/src/config/modelPresets.ts`, add to the `ModelPreset` interface after `nativeToolCalling`:

```typescript
/** Soft context budget for compaction. Compaction triggers at 60% of this.
 *  Default: contextSize / 2. Omit for remote presets to disable compaction. */
softContextBudget?: number;
```

- [ ] **Step 2: Set value on local Q8 presets**

Add `softContextBudget: 32768` to all local presets with `contextSize: 65536` (qwen3.5-9b-q8, qwen3.5-9b-uncensored-q8, omnicoder-9b-q8). Add `softContextBudget: 20480` to Q4_K_M (contextSize 40960) and `softContextBudget: 16384` to Q6_K (contextSize 32768).

- [ ] **Step 3: Add test**

In `modelPresets.test.ts`, add a test:

```typescript
test("local presets have softContextBudget set to half context size", () => {
  for (const p of MODEL_PRESETS.filter(p => !p.remote)) {
    expect(p.softContextBudget).toBeDefined();
    expect(p.softContextBudget).toBeLessThanOrEqual(p.contextSize);
  }
});
```

- [ ] **Step 4: Run tests**

Run: `cd server && bun test src/config/modelPresets.test.ts`
Expected: All pass

- [ ] **Step 5: Commit**

```bash
git add server/src/config/modelPresets.ts server/src/config/modelPresets.test.ts
git commit -m "feat(presets): add softContextBudget field for compaction threshold"
```

---

## Task 2: Add compaction mode flag to LlamaManager

**Files:**
- Modify: `server/src/services/llamaManager.ts`

- [ ] **Step 1: Add private field and public accessors**

After `_adoptedPollTimer` in `LlamaManagerImpl`, add:

```typescript
/** True when the orchestrator is running compaction (Layers 1+2).
 *  During this window the LLM slot is free for a short summarization call. */
private _compactionMode = false;

setCompactionMode(active: boolean): void {
  this._compactionMode = active;
}

get isCompactionMode(): boolean {
  return this._compactionMode;
}
```

- [ ] **Step 2: Run tests**

Run: `cd server && bun test`
Expected: All pass (no behavior change)

- [ ] **Step 3: Commit**

```bash
git add server/src/services/llamaManager.ts
git commit -m "feat(llamaManager): add compaction mode flag for local summarizer safety"
```

---

## Task 3: Add `summarizeText` and `summarizeLocal` to SummarizerService

**Files:**
- Modify: `server/src/services/summarizerService.ts`
- Modify (or create): `server/src/services/summarizerService.test.ts` (if not exists, check existing tests)

- [ ] **Step 1: Write failing tests**

Create tests in `server/src/services/summarizerService.test.ts` (or add to existing):

```typescript
import { describe, test, expect, mock, beforeEach } from "bun:test";

describe("summarizeText", () => {
  test("returns summary string on success", async () => {
    // Mock fetch to return a valid completion
    // Test that summarizeText("long content", 256) returns a string
  });

  test("accepts optional maxTokens override", async () => {
    // Verify the request body uses the provided maxTokens, not hardcoded 768
  });

  test("returns null on timeout", async () => {
    // Mock fetch to hang → expect null
  });

  test("returns null when finish_reason is length", async () => {
    // Mock response with finish_reason: "length" → expect null
  });
});

describe("summarizeLocal", () => {
  test("returns null when llamaManager is not running", async () => {
    // Mock llamaManager.status = "stopped" → expect null
  });

  test("returns null when not in compaction mode", async () => {
    // Mock llamaManager.isCompactionMode = false → expect null
  });

  test("calls local LLM endpoint with short max_tokens", async () => {
    // Mock llamaManager.status = "running", isCompactionMode = true
    // Verify fetch to localhost:8080/v1/chat/completions with max_tokens: 256
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd server && bun test src/services/summarizerService.test.ts`
Expected: FAIL (functions don't exist yet)

- [ ] **Step 3: Implement `summarizeText`**

Add a new method to `SummarizerServiceClient` and a new exported function. This is a simpler version of `summarize()` that takes raw text instead of `ChatMessage[]`:

```typescript
/**
 * Summarize raw text content (e.g., a tool result or conversation transcript).
 * Uses melmbox Qwen3 8B. Returns null on failure.
 */
async summarizeText(
  text: string,
  prompt: string,
  maxTokens: number = 768,
): Promise<string | null> {
  try {
    const res = await this.fetch("/v1/chat/completions", {
      method: "POST",
      body: JSON.stringify({
        model: SUMMARIZER_MODEL,
        messages: [
          { role: "system", content: prompt + " /no_think" },
          { role: "user", content: text },
        ],
        stream: false,
        temperature: 0.1,
        max_tokens: maxTokens,
      }),
    });
    if (!res.ok) { log.warn(`summarizeText: server error ${res.status}`); return null; }
    const data = await res.json() as { choices?: Array<{ message?: { content?: string }; finish_reason?: string }> };
    if (data.choices?.[0]?.finish_reason === "length") { log.warn("summarizeText: truncated"); return null; }
    const raw = data.choices?.[0]?.message?.content?.trim() ?? "";
    const summary = stripThinkingBlock(raw);
    return summary || null;
  } catch (err) {
    log.warn(`summarizeText failed: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}
```

Export as:

```typescript
export async function summarizeText(
  text: string,
  prompt: string,
  maxTokens?: number,
): Promise<string | null> {
  return client.summarizeText(text, prompt, maxTokens);
}
```

- [ ] **Step 4: Implement `summarizeLocal`**

Add a standalone exported function (not on the class — it talks to the local LLM, not melmbox):

```typescript
import { LLM_BASE_URL } from "./llmService.js";
import { llamaManager } from "./llamaManager.js";

const LOCAL_SUMMARIZE_TIMEOUT_MS = 10_000;

/**
 * Summarize text using the local 9B model. Only works during compaction mode
 * (when the LLM slot is free). Returns null if unavailable.
 */
export async function summarizeLocal(
  text: string,
  prompt: string,
  maxTokens: number = 256,
): Promise<string | null> {
  if (llamaManager.status !== "running") return null;
  if (!llamaManager.isCompactionMode) return null;

  try {
    const res = await fetch(`${LLM_BASE_URL}/v1/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "local",
        messages: [
          { role: "system", content: prompt + " /no_think" },
          { role: "user", content: text },
        ],
        stream: false,
        temperature: 0.1,
        max_tokens: maxTokens,
      }),
      signal: AbortSignal.timeout(LOCAL_SUMMARIZE_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const data = await res.json() as { choices?: Array<{ message?: { content?: string }; finish_reason?: string }> };
    if (data.choices?.[0]?.finish_reason === "length") return null;
    const raw = data.choices?.[0]?.message?.content?.trim() ?? "";
    const summary = stripThinkingBlock(raw);
    return summary || null;
  } catch {
    return null;
  }
}
```

- [ ] **Step 5: Run tests**

Run: `cd server && bun test src/services/summarizerService.test.ts`
Expected: All pass

- [ ] **Step 6: Commit**

```bash
git add server/src/services/summarizerService.ts server/src/services/summarizerService.test.ts
git commit -m "feat(summarizer): add summarizeText and summarizeLocal for compaction"
```

---

## Task 4: Create Tool Result Ager (Layer 1)

**Files:**
- Create: `server/src/services/toolResultAger.ts`
- Create: `server/src/services/toolResultAger.test.ts`

- [ ] **Step 1: Write failing tests**

```typescript
import { describe, test, expect } from "bun:test";
import { ageToolResults } from "./toolResultAger.js";

const sys = { role: "system" as const, content: "system prompt" };
const user = (text: string) => ({ role: "user" as const, content: text });
const assistant = (text: string) => ({ role: "assistant" as const, content: text });
const tool = (content: string, id = "tc1") => ({ role: "tool" as const, content, tool_call_id: id });
const longContent = "x".repeat(2000); // > 1750 chars threshold

describe("ageToolResults", () => {
  test("compresses stale tool result before roundStartIndex", async () => {
    const msgs = [sys, user("hi"), assistant("calling tool"), tool(longContent), assistant("got it"), user("next")];
    const result = await ageToolResults(msgs, msgs.length);
    expect(result[3].content).toStartWith("[Compressed]");
  });

  test("does NOT compress tool result at/after roundStartIndex", async () => {
    const msgs = [sys, user("hi"), assistant("calling tool"), tool(longContent), assistant("got it")];
    // roundStartIndex = 3 means tool at index 3 is current-round
    const result = await ageToolResults(msgs, 3);
    expect(result[3].content).toBe(longContent);
  });

  test("skips already compressed results", async () => {
    const msgs = [sys, user("hi"), assistant("call"), tool("[Compressed] summary"), assistant("ok")];
    const result = await ageToolResults(msgs, msgs.length);
    expect(result[3].content).toBe("[Compressed] summary");
  });

  test("skips short results under 1750 chars", async () => {
    const shortContent = "short output";
    const msgs = [sys, user("hi"), assistant("call"), tool(shortContent), assistant("ok")];
    const result = await ageToolResults(msgs, msgs.length);
    expect(result[3].content).toBe(shortContent);
  });

  test("preserves message count and order", async () => {
    const msgs = [sys, user("hi"), assistant("call"), tool(longContent), assistant("ok")];
    const result = await ageToolResults(msgs, msgs.length);
    expect(result.length).toBe(msgs.length);
    expect(result[0].role).toBe("system");
    expect(result[4].role).toBe("assistant");
  });

  test("falls back to truncation when summarizer fails", async () => {
    // This tests the fallback path — mock summarizers to return null
    const msgs = [sys, user("hi"), assistant("call"), tool(longContent), assistant("ok")];
    const result = await ageToolResults(msgs, msgs.length);
    // Even on failure, content should be shortened (either summarized or truncated)
    expect(result[3].content.length).toBeLessThan(longContent.length);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd server && bun test src/services/toolResultAger.test.ts`
Expected: FAIL (module doesn't exist)

- [ ] **Step 3: Implement `toolResultAger.ts`**

```typescript
/**
 * Tool Result Ager (Layer 1) — compresses stale tool results after the model
 * has consumed them. Stale = before roundStartIndex + followed by assistant msg.
 */

import type { ChatMessage } from "../types/index.js";
import { truncateContent } from "./contextManager.js";
import { summarizeText, summarizeLocal } from "./summarizerService.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("tool-ager");

const STALE_THRESHOLD_CHARS = 1750;
const TRUNCATE_FALLBACK_CHARS = 1750;

const TOOL_SUMMARY_PROMPT =
  "Summarize this tool output in under 100 words. Preserve file paths, error messages, numbers, and key findings.";

/**
 * Compress stale tool results in the message array.
 * A tool result is stale when it's before roundStartIndex AND
 * has a subsequent assistant message after it.
 *
 * @param messages — the full message array (mutated in place for efficiency)
 * @param roundStartIndex — messages before this index are eligible for aging
 * @returns the same array with stale tool results compressed
 */
export async function ageToolResults(
  messages: ChatMessage[],
  roundStartIndex: number,
): Promise<ChatMessage[]> {
  // Find the last assistant message index (for staleness check)
  let lastAssistantIdx = -1;
  for (let i = roundStartIndex - 1; i >= 0; i--) {
    if (messages[i].role === "assistant") { lastAssistantIdx = i; break; }
  }
  if (lastAssistantIdx < 0) return messages; // no assistant messages → nothing is stale

  const toAge: number[] = [];
  for (let i = 0; i < roundStartIndex; i++) {
    const m = messages[i];
    if (m.role !== "tool") continue;
    if (typeof m.content !== "string") continue;
    if (m.content.startsWith("[Compressed]")) continue;
    if (m.content.length < STALE_THRESHOLD_CHARS) continue;
    // Must have a subsequent assistant message (i.e., model has seen it)
    if (i < lastAssistantIdx) {
      toAge.push(i);
    }
  }

  if (toAge.length === 0) return messages;
  log.info(`aging ${toAge.length} stale tool result(s)`);

  // Summarize each (sequentially to avoid overwhelming the summarizer)
  for (const idx of toAge) {
    const original = messages[idx].content as string;
    let summary = await summarizeText(original, TOOL_SUMMARY_PROMPT, 256);
    if (!summary) {
      summary = await summarizeLocal(original, TOOL_SUMMARY_PROMPT, 256);
    }
    if (summary) {
      messages[idx] = { ...messages[idx], content: `[Compressed] ${summary}` };
    } else {
      // Last resort: truncate
      messages[idx] = { ...messages[idx], content: `[Compressed] ${truncateContent(original, TRUNCATE_FALLBACK_CHARS)}` };
    }
  }

  return messages;
}
```

- [ ] **Step 4: Run tests**

Run: `cd server && bun test src/services/toolResultAger.test.ts`
Expected: All pass (some tests will use the truncation fallback since melmbox may not be available in test env)

- [ ] **Step 5: Run full test suite**

Run: `cd server && bun test`
Expected: All pass

- [ ] **Step 6: Commit**

```bash
git add server/src/services/toolResultAger.ts server/src/services/toolResultAger.test.ts
git commit -m "feat: add tool result ager (Layer 1) — compress stale tool outputs"
```

---

## Task 5: Create Conversation Compactor (Layer 2)

**Files:**
- Create: `server/src/services/conversationCompactor.ts`
- Create: `server/src/services/conversationCompactor.test.ts`

- [ ] **Step 1: Write failing tests**

```typescript
import { describe, test, expect } from "bun:test";
import { compactIfNeeded, SUMMARY_SENTINEL } from "./conversationCompactor.js";

const sys = { role: "system" as const, content: "system prompt" };
const user = (text: string) => ({ role: "user" as const, content: text });
const assistant = (text: string) => ({ role: "assistant" as const, content: text });
const filler = (n: number) => {
  // Generate n user/assistant pairs with ~500 chars each (~143 tokens)
  const msgs: Array<{ role: "user" | "assistant"; content: string }> = [];
  for (let i = 0; i < n; i++) {
    msgs.push(user("q".repeat(250)));
    msgs.push(assistant("a".repeat(250)));
  }
  return msgs;
};

describe("compactIfNeeded", () => {
  test("skips when history is under 60% threshold", async () => {
    const msgs = [sys, user("hi"), assistant("hello")];
    const result = await compactIfNeeded(msgs, 32768);
    expect(result.length).toBe(msgs.length);
  });

  test("compacts when history exceeds 60% threshold", async () => {
    // ~70 pairs = ~20K tokens of history, which exceeds 60% of 32K = 19.2K
    const msgs = [sys, ...filler(70), user("latest question")];
    const result = await compactIfNeeded(msgs, 32768);
    // Should be shorter — some groups replaced by summary
    expect(result.length).toBeLessThan(msgs.length);
    // Summary should exist at index 1
    const summaryMsg = result.find(m => typeof m.content === "string" && m.content.startsWith(SUMMARY_SENTINEL));
    expect(summaryMsg).toBeDefined();
  });

  test("absorbs existing summary into new summary", async () => {
    const oldSummary = { role: "user" as const, content: `${SUMMARY_SENTINEL} (turns 1-10)]\n\nOld summary text` };
    const msgs = [sys, oldSummary, ...filler(70), user("latest")];
    const result = await compactIfNeeded(msgs, 32768);
    // Should still have exactly one summary
    const summaries = result.filter(m => typeof m.content === "string" && m.content.startsWith(SUMMARY_SENTINEL));
    expect(summaries.length).toBe(1);
  });

  test("never compacts recency window (last 4 groups)", async () => {
    const msgs = [sys, ...filler(70), user("q1"), assistant("a1"), user("q2"), assistant("a2"), user("latest")];
    const before = msgs.length;
    const result = await compactIfNeeded(msgs, 32768);
    // The last 4 groups + current turn should survive
    const lastUser = result[result.length - 1];
    expect(lastUser.content).toBe("latest");
  });

  test("skips compaction when softBudget is 0", async () => {
    const msgs = [sys, ...filler(70), user("latest")];
    const result = await compactIfNeeded(msgs, 0);
    expect(result.length).toBe(msgs.length);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd server && bun test src/services/conversationCompactor.test.ts`
Expected: FAIL (module doesn't exist)

- [ ] **Step 3: Implement `conversationCompactor.ts`**

```typescript
/**
 * Conversation Compactor (Layer 2) — merges old conversation turns into a
 * rolling summary when history exceeds 60% of the soft context budget.
 */

import type { ChatMessage } from "../types/index.js";
import { estimateMessagesTokens, truncateContent } from "./contextManager.js";
import { summarizeText, summarizeLocal } from "./summarizerService.js";
import { createLogger } from "../utils/logger.js";

const log = createLogger("compactor");

export const SUMMARY_SENTINEL = "[Conversation summary";
const COMPACTION_TRIGGER_RATIO = 0.6;
const COMPACTION_TARGET_RATIO = 0.5;
const SUMMARY_MAX_TOKENS = 512;

const COMPACTION_PROMPT =
  "Compress this conversation history into a dense summary (max 150 words). " +
  "Preserve: decisions made, file paths mentioned, errors encountered, " +
  "tool results referenced, environment facts, and action items. " +
  "Discard: greetings, thinking-out-loud, verbose tool output details.";

/** Build message groups — keeps tool results with their assistant parent. */
function buildGroups(messages: ChatMessage[]): { messages: ChatMessage[]; tokens: number }[] {
  const groups: { messages: ChatMessage[]; tokens: number }[] = [];
  let current: ChatMessage[] = [];

  for (const msg of messages) {
    if (msg.role === "tool") {
      // Tool results attach to the current group (assistant + tool_calls)
      current.push(msg);
    } else {
      if (current.length > 0) {
        groups.push({ messages: current, tokens: estimateMessagesTokens(current) });
      }
      current = [msg];
    }
  }
  if (current.length > 0) {
    groups.push({ messages: current, tokens: estimateMessagesTokens(current) });
  }

  return groups;
}

/** Format messages for summarization input. */
function formatTranscript(messages: ChatMessage[]): string {
  return messages
    .map((m) => {
      const content = typeof m.content === "string" ? m.content : JSON.stringify(m.content ?? "");
      const truncated = content.length > 2000 ? content.slice(0, 2000) + "..." : content;
      return `[${m.role}]: ${truncated}`;
    })
    .join("\n");
}

/**
 * Compact old conversation turns into a rolling summary if history
 * exceeds the soft budget threshold.
 *
 * @param messages — full message array
 * @param softBudget — soft context budget (compaction triggers at 60% of this)
 * @returns possibly-compacted message array
 */
export async function compactIfNeeded(
  messages: ChatMessage[],
  softBudget: number,
): Promise<ChatMessage[]> {
  if (softBudget <= 0) return messages;

  // Compute history tokens (everything except the system prompt)
  const historyMessages = messages.filter(
    (m) => m.role !== "system" || (typeof m.content === "string" && m.content.startsWith(SUMMARY_SENTINEL)),
  );
  const historyTokens = estimateMessagesTokens(historyMessages);
  const threshold = softBudget * COMPACTION_TRIGGER_RATIO;

  if (historyTokens < threshold) return messages;

  log.info(`history ${historyTokens} tokens exceeds threshold ${Math.round(threshold)} — compacting`);

  // Build groups
  const groups = buildGroups(messages);
  if (groups.length < 3) return messages; // system + at least 2 groups needed

  // Find recency window: last 4 groups before the final user message
  let currentTurnStart = groups.length;
  for (let i = groups.length - 1; i >= 0; i--) {
    if (groups[i].messages[0].role === "user" && !groups[i].messages[0].content?.toString().startsWith(SUMMARY_SENTINEL)) {
      currentTurnStart = i;
      break;
    }
  }
  const recencyStart = Math.max(1, currentTurnStart - 4);

  // Droppable groups: between system prompt (index 0) and recency window
  const droppableGroups = groups.slice(1, recencyStart);
  if (droppableGroups.length === 0) return messages;

  // Select groups to compact until we'd be under target
  const target = softBudget * COMPACTION_TARGET_RATIO;
  let tokensToRemove = historyTokens - target;
  const toCompact: typeof droppableGroups = [];
  for (const g of droppableGroups) {
    if (tokensToRemove <= 0) break;
    toCompact.push(g);
    tokensToRemove -= g.tokens;
  }

  if (toCompact.length === 0) return messages;

  // Collect messages to summarize
  const compactMessages = toCompact.flatMap((g) => g.messages);

  // Find and absorb existing summary
  let existingSummary = "";
  const existingSummaryIdx = messages.findIndex(
    (m) => m.role === "user" && typeof m.content === "string" && m.content.startsWith(SUMMARY_SENTINEL),
  );
  if (existingSummaryIdx >= 0) {
    existingSummary = (messages[existingSummaryIdx].content as string) + "\n\n";
  }

  // Build transcript for summarizer
  const transcript = existingSummary + formatTranscript(compactMessages);

  // Summarize with fallback chain
  let summary = await summarizeText(transcript, COMPACTION_PROMPT, SUMMARY_MAX_TOKENS);
  if (!summary) {
    summary = await summarizeLocal(transcript, COMPACTION_PROMPT, SUMMARY_MAX_TOKENS);
  }
  if (!summary) {
    log.warn("compaction summarization failed — skipping compaction");
    return messages;
  }

  // Build the compacted message set
  const compactedSet = new Set(compactMessages);
  const result: ChatMessage[] = [];
  let summaryInjected = false;

  for (const m of messages) {
    // Skip the old summary (it's been absorbed)
    if (m.role === "user" && typeof m.content === "string" && m.content.startsWith(SUMMARY_SENTINEL)) {
      continue;
    }
    // Skip compacted messages
    if (compactedSet.has(m)) continue;

    // Inject new summary after system prompt
    if (!summaryInjected && m.role !== "system") {
      const turnCount = toCompact.length;
      result.push({
        role: "user",
        content: `${SUMMARY_SENTINEL} (${turnCount} turns compacted)]\n\n${summary}`,
      } as ChatMessage);
      summaryInjected = true;
    }

    result.push(m);
  }

  log.info(`compacted ${compactMessages.length} messages into summary (${estimateMessagesTokens([result[1]])} tokens)`);
  return result;
}
```

- [ ] **Step 4: Run tests**

Run: `cd server && bun test src/services/conversationCompactor.test.ts`
Expected: All pass

- [ ] **Step 5: Run full test suite**

Run: `cd server && bun test`
Expected: All pass

- [ ] **Step 6: Commit**

```bash
git add server/src/services/conversationCompactor.ts server/src/services/conversationCompactor.test.ts
git commit -m "feat: add conversation compactor (Layer 2) — rolling summary for old turns"
```

---

## Task 6: Integrate Layers 1+2 into ChatOrchestrator

**Files:**
- Modify: `server/src/services/chatOrchestrator.ts`

- [ ] **Step 1: Add imports at top of file**

```typescript
import { ageToolResults } from "./toolResultAger.js";
import { compactIfNeeded } from "./conversationCompactor.js";
```

- [ ] **Step 2: Resolve soft budget from preset**

In `orchestrateChat()`, near the top where `preset` is available, compute:

```typescript
const softBudget = (preset && !preset.remote)
  ? (preset.softContextBudget ?? Math.floor(preset.contextSize / 2))
  : 0;
```

- [ ] **Step 3: Insert compaction before smartTrimMessages**

In the `while (maxRounds--)` loop, find the existing `smartTrimMessages` block (around line 231). Insert BEFORE it:

```typescript
    // --- Layers 1 + 2: progressive compression before trim ---
    const roundStartIndex = currentMessages.length;
    if (isLocalRequest) {
      llamaManager.setCompactionMode(true);
      try {
        currentMessages = await ageToolResults(currentMessages, roundStartIndex);
        if (softBudget > 0) {
          currentMessages = await compactIfNeeded(currentMessages, softBudget);
        }
      } catch (compactErr) {
        log.warn(`compaction failed, proceeding without: ${getErrorMessage(compactErr)}`, conversationId);
      } finally {
        llamaManager.setCompactionMode(false);
      }
    }
```

Note: `roundStartIndex` must be captured BEFORE the compaction modifies the array.

- [ ] **Step 4: Run tests**

Run: `cd server && bun test`
Expected: All pass

- [ ] **Step 5: Commit**

```bash
git add server/src/services/chatOrchestrator.ts
git commit -m "feat: integrate tool result aging + conversation compaction into orchestrator loop"
```

---

## Task 7: Add Telemetry for Compaction

**Files:**
- Modify: `server/src/services/chatOrchestrator.ts`

- [ ] **Step 1: Extend the recordTrim call**

In the existing `recordTrim()` call (around the `if (roundNumber === 1)` block), add compaction telemetry fields. This requires tracking counts from Layers 1+2:

```typescript
// Before the compaction block, add counters:
let toolResultsAged = 0;
let compactionFired = false;

// After ageToolResults, count compressed results:
toolResultsAged = currentMessages.filter(m =>
  m.role === "tool" && typeof m.content === "string" && m.content.startsWith("[Compressed]")
).length;

// After compactIfNeeded, check if summary exists:
compactionFired = currentMessages.some(m =>
  m.role === "user" && typeof m.content === "string" && m.content.startsWith("[Conversation summary")
);
```

Add to the `recordTrim` call:

```typescript
toolResultsAged,
compactionFired,
```

- [ ] **Step 2: Run tests**

Run: `cd server && bun test`
Expected: All pass

- [ ] **Step 3: Commit**

```bash
git add server/src/services/chatOrchestrator.ts
git commit -m "feat: add compaction telemetry to recordTrim"
```

---

## Task 8: Integration Test

**Files:**
- Create: `server/src/services/compaction.integration.test.ts`

- [ ] **Step 1: Write integration test**

Test the full pipeline: many messages → aging → compaction → verify context stays under budget.

```typescript
import { describe, test, expect } from "bun:test";
import { ageToolResults } from "./toolResultAger.js";
import { compactIfNeeded, SUMMARY_SENTINEL } from "./conversationCompactor.js";
import { estimateMessagesTokens } from "./contextManager.js";
import type { ChatMessage } from "../types/index.js";

describe("compaction integration", () => {
  test("20-turn tool-heavy conversation stays under soft budget", async () => {
    const messages: ChatMessage[] = [
      { role: "system", content: "You are a helpful assistant." } as ChatMessage,
    ];

    // Simulate 20 rounds of user → assistant(tool_calls) → tool_result → assistant
    for (let i = 0; i < 20; i++) {
      messages.push({ role: "user", content: `Question ${i}: ${"detail ".repeat(30)}` } as ChatMessage);
      messages.push({
        role: "assistant",
        content: `Analyzing question ${i}...`,
        tool_calls: [{ id: `tc_${i}`, type: "function", function: { name: "exec_command", arguments: "{}" } }],
      } as ChatMessage);
      messages.push({
        role: "tool",
        content: "x".repeat(4000), // ~1,143 tokens each
        tool_call_id: `tc_${i}`,
      } as ChatMessage);
      messages.push({ role: "assistant", content: `Result for question ${i}: ${"answer ".repeat(20)}` } as ChatMessage);
    }
    messages.push({ role: "user", content: "Final question" } as ChatMessage);

    const softBudget = 32768;
    const initialTokens = estimateMessagesTokens(messages);

    // Layer 1: age tool results
    const aged = await ageToolResults([...messages], messages.length);
    const afterAging = estimateMessagesTokens(aged);

    // Layer 2: compact
    const compacted = await compactIfNeeded(aged, softBudget);
    const afterCompaction = estimateMessagesTokens(compacted);

    console.log(`Tokens: ${initialTokens} → ${afterAging} (aged) → ${afterCompaction} (compacted)`);

    // Should be significantly smaller
    expect(afterCompaction).toBeLessThan(initialTokens * 0.5);
    // Should be under soft budget
    expect(afterCompaction).toBeLessThan(softBudget);
    // Summary should exist
    const hasSummary = compacted.some(m =>
      m.role === "user" && typeof m.content === "string" && m.content.startsWith(SUMMARY_SENTINEL)
    );
    expect(hasSummary).toBe(true);
    // Final user message should survive
    expect(compacted[compacted.length - 1].content).toBe("Final question");
  });

  test("full degradation: no summarizer → truncation + Layer 3 safety net", async () => {
    // With no melmbox and no local model, everything falls back to truncation
    const messages: ChatMessage[] = [
      { role: "system", content: "System prompt" } as ChatMessage,
    ];
    for (let i = 0; i < 10; i++) {
      messages.push({ role: "user", content: `Q${i}` } as ChatMessage);
      messages.push({ role: "assistant", content: "A".repeat(500) } as ChatMessage);
    }
    messages.push({ role: "user", content: "latest" } as ChatMessage);

    // Even with compaction failure, the function should not throw
    const result = await compactIfNeeded(messages, 4096);
    expect(result.length).toBeGreaterThan(0);
    expect(result[result.length - 1].content).toBe("latest");
  });
});
```

- [ ] **Step 2: Run integration test**

Run: `cd server && bun test src/services/compaction.integration.test.ts`
Expected: All pass

- [ ] **Step 3: Run full test suite**

Run: `cd server && bun test`
Expected: All pass

- [ ] **Step 4: Commit**

```bash
git add server/src/services/compaction.integration.test.ts
git commit -m "test: add integration tests for compaction pipeline"
```

---

## Task Summary

| Task | Component | Files | Estimated Time |
|------|-----------|-------|---------------|
| 1 | softContextBudget preset field | 2 modify | 5 min |
| 2 | Compaction mode flag on LlamaManager | 1 modify | 3 min |
| 3 | summarizeText + summarizeLocal | 1 modify, 1 create/modify | 15 min |
| 4 | Tool Result Ager (Layer 1) | 2 create | 15 min |
| 5 | Conversation Compactor (Layer 2) | 2 create | 20 min |
| 6 | Orchestrator integration | 1 modify | 10 min |
| 7 | Telemetry | 1 modify | 5 min |
| 8 | Integration tests | 1 create | 10 min |

**Total: 8 tasks, ~83 minutes**
