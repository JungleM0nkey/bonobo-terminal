# Backend Remediation Phase 2 — Lost Changes Recovery

**Date:** 2026-04-01
**Status:** Draft
**Scope:** Three targeted fixes that were lost from the working tree between sessions.

---

## Background

Backend remediation Phase 1 (commit `9533823`) applied centralized paths, atomic writes, test coverage, and monolith decomposition. Several working-tree changes were never committed and lost. This spec covers the three remaining items identified through investigation.

---

## 1. `chatCompletionSync()` — Non-Streaming LLM Helper

### Problem

Five call sites across three services make non-streaming `POST /v1/chat/completions` requests with duplicated:
- Request body construction
- Error handling (check `res.ok`, parse error text)
- Response content extraction (`data.choices[0]?.message?.content`)
- Thinking-block stripping (`stripThinkingBlock()`)
- Truncation detection (`finish_reason === "length"`)

**Call sites:**
| File | Method | Endpoint | Model | Temp |
|------|--------|----------|-------|------|
| `visionAgent.ts` | `tryOllama` | local Ollama | gemma3:4b | 0.3 |
| `visionAgent.ts` | `tryRemoteVision` | remote API | preset.remoteModelId | 0.3 |
| `summarizerService.ts` | `summarizeText` | local Ollama | qwen3:8b | 0.1 |
| `summarizerService.ts` | `summarize` | local Ollama | qwen3:8b | 0.3 |
| `summarizerService.ts` | `summarizeLocal` | local ik_llama | "local" | 0.1 |

`autoTuneService.ts` also makes a non-streaming call but has unique retry logic and JSON response parsing — it should NOT be unified (different error contract: throws vs returns null).

### Design

Add `chatCompletionSync()` as an export in `server/src/services/llmService.ts`, co-located with the streaming counterpart `streamChatCompletion()`.

**Interface:**

```typescript
interface ChatCompletionSyncOptions {
  messages: Array<{ role: string; content: unknown }>;
  model?: string;           // default: "default"
  temperature?: number;     // default: 0.7
  maxTokens?: number;       // default: 1024
  baseUrl?: string;         // override LLM_BASE_URL
  authHeader?: string;      // "Bearer sk-..."
  signal?: AbortSignal;     // cancellation / timeout
  timeoutMs?: number;       // creates AbortSignal.timeout() if no signal provided
  disableThinking?: boolean;
}

interface ChatCompletionSyncResult {
  content: string;          // extracted, trimmed, thinking-stripped
  finishReason: string;     // "stop", "length", etc.
  truncated: boolean;       // true if finishReason === "length"
  usage?: { promptTokens: number; completionTokens: number };
}

export async function chatCompletionSync(
  opts: ChatCompletionSyncOptions
): Promise<ChatCompletionSyncResult>
```

**Behaviour:**
- Builds request body identical to `streamChatCompletion` but with `stream: false`.
- Reuses existing endpoint URL logic (`baseUrl ? baseUrl/chat/completions : LLM_BASE_URL/v1/chat/completions`).
- On non-OK response: throws `LLMError` (same as streaming path) — callers that want null-on-failure wrap in try/catch.
- Extracts `choices[0].message.content`, applies `stripThinkingBlock()`, trims.
- Sets `truncated: true` when `finish_reason === "length"`.
- If both `signal` and `timeoutMs` are omitted, no timeout is applied (caller's responsibility).

**Callers refactored (4 sites, not autoTuneService):**

Each call site replaces ~20 lines of fetch + parse + error handling with:
```typescript
const result = await chatCompletionSync({ messages, model, temperature, maxTokens, signal });
if (result.truncated) { log.warn("truncated"); return null; }
return result.content || null;
```

The `RemoteServiceClient.fetch()` wrapper used by summarizer and vision for Ollama calls is bypassed — `chatCompletionSync` handles its own fetch. The `RemoteServiceClient` health-check (`isAvailable`) method stays on the class; only the chat completion calls move.

### Files Modified

- `server/src/services/llmService.ts` — add `chatCompletionSync()` export
- `server/src/services/visionAgent.ts` — replace `tryOllama` and `tryRemoteVision` internals
- `server/src/services/summarizerService.ts` — replace `summarizeText`, `summarize`, `summarizeLocal` internals

### Not Changed

- `server/src/services/autoTuneService.ts` — unique retry + JSON parsing contract, leave as-is.

---

## 2. `mcpClient.ts` — Promise.race Timer Leak Fix

### Problem

Two `Promise.race` timeout patterns in `mcpClient.ts` create `setTimeout` handles that are never cleared when the main promise resolves first. On every successful `callTool()` or `fetchTools()` invocation, one timer leaks.

**Location 1:** `callTool()` line 219 — 60s timeout
**Location 2:** `fetchTools()` line 325 — 30s timeout

### Design

Extract a reusable `raceWithTimeout` helper or apply inline fix. Inline is simpler for two sites:

```typescript
let timerId: ReturnType<typeof setTimeout> | undefined;
try {
  const result = await Promise.race([
    mainPromise,
    new Promise<never>((_, reject) => {
      timerId = setTimeout(() => reject(new Error("timeout")), TIMEOUT_MS);
    }),
  ]);
  return result;
} finally {
  clearTimeout(timerId);
}
```

Both `callTool()` and `fetchTools()` get this pattern.

### Files Modified

- `server/src/services/mcpClient.ts` — fix both `Promise.race` blocks (lines ~219, ~325)

---

## 3. `cliToolLayer.ts` — Atomic JSON Writes

### Problem

`saveAccessLevels()` (line 147) and `saveSources()` (line 494) use bare `writeFileSync()`. A crash mid-write corrupts the file. Every other JSON persistence file in the backend now uses the atomic write pattern (downloadManager, presetOverrides, synthetic routes, ikLlamaUpdater).

### Design

Apply the standard atomic write pattern to both functions:

```typescript
function atomicWriteJson(filePath: string, data: unknown): void {
  const tmpPath = `${filePath}.tmp`;
  const bakPath = `${filePath}.bak`;
  const content = JSON.stringify(data, null, 2);
  writeFileSync(tmpPath, content, "utf-8");
  if (existsSync(filePath)) {
    try { copyFileSync(filePath, bakPath); } catch { /* non-fatal */ }
  }
  renameSync(tmpPath, filePath);
}
```

Add `copyFileSync` and `renameSync` to the existing `fs` import. Replace both `writeFileSync` calls with `atomicWriteJson`.

### Files Modified

- `server/src/services/cliToolLayer.ts` — add atomic write helper, update `saveAccessLevels()` and `saveSources()`

---

## Testing

- **`chatCompletionSync`**: Unit test with mocked fetch verifying request body shape, error throwing, truncation detection, thinking-block stripping.
- **Timer leak fix**: No new test — the fix is a resource cleanup, not behavioural change.
- **Atomic writes**: Existing cliToolLayer tests cover read/write round-trip; no new test needed for the write mechanism change.

---

## Estimated Scope

| Item | Files | Lines changed |
|------|-------|---------------|
| chatCompletionSync | 3 | ~120 (60 new helper, 60 refactored callers) |
| Timer leak fix | 1 | ~20 |
| Atomic writes | 1 | ~15 |
| **Total** | **5** | **~155** |
