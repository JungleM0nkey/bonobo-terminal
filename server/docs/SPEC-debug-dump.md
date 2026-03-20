# Spec: `/dump` Debug Dump Command

## Problem

When debugging chat issues (wrong tool selection, bad context trimming, slow responses, model misbehavior) or benchmarking performance, there's no way to inspect what actually happened during a conversation. Key data like per-round token counts, tool selection reasoning, context trimming decisions, TTFT, and the full system prompt are computed but never surfaced or persisted.

## Solution

A `/dump` slash command that exports a structured JSON debug log for the active conversation. The dump captures both client-side state (messages, tool calls, token stats) and server-side telemetry (orchestration details, context decisions, timing) into a single downloadable file.

---

## Scope

### In Scope
- `/dump` slash command (client-side, like `/screenshot`)
- Backend `GET /api/chat/:convId/debug-dump` endpoint
- Server-side telemetry collection during chat orchestration
- JSON export file download
- Quick-view summary toast or system message

### Out of Scope
- Persistent telemetry storage (telemetry lives in-process memory, lost on restart)
- UI viewer for dumps (JSON file is the interface)
- Automatic dump on errors (manual trigger only)
- Remote/distributed tracing

---

## Architecture

### 1. Server-Side Telemetry Collector

**New file: `server/src/services/telemetryCollector.ts`**

A per-conversation ring buffer that accumulates debug data during `orchestrateChat()`. Stored in a `Map<conversationId, ConversationTelemetry>`. Retains data for the last N requests per conversation (default: 10). Process-memory only.

```typescript
interface RequestTelemetry {
  requestId: string;
  timestamp: number;

  // Timing
  requestStartMs: number;
  ttftMs: number | null;           // time-to-first-token
  totalDurationMs: number;

  // Model
  presetId: string;
  presetLabel: string;
  remote: boolean;
  nativeToolCalling: boolean;
  modelId: string;                 // actual model string sent to API

  // System prompt
  systemPromptTokens: number;      // estimated
  systemPromptLength: number;      // char count

  // Tool selection
  toolsSelected: string[];         // tool names included in this request
  toolTriggersFired: string[];     // which keyword categories matched
  toolCap: number;                 // max tools allowed (16)
  mcpToolsCount: number;           // how many came from MCP

  // Context trimming
  contextBudget: number;           // max tokens for messages
  contextUsedBefore: number;       // tokens before trimming
  contextUsedAfter: number;        // tokens after trimming
  messagesTotal: number;           // total message count
  messagesKept: number;            // after trimming
  messagesDropped: number;         // count dropped
  trimmingMethod: "smart" | "basic" | "none";
  relevanceScores?: Array<{        // only for smart trimming
    groupIndex: number;
    score: number;
    kept: boolean;
    tokenCount: number;
  }>;
  summarizationUsed: boolean;

  // Per-round stats (multi-round tool calling)
  rounds: RoundTelemetry[];

  // Totals
  totalPromptTokens: number;
  totalCompletionTokens: number;
  totalTokens: number;
  averageSpeed: number;            // tokens/sec across all rounds
}

interface RoundTelemetry {
  roundNumber: number;
  startMs: number;
  durationMs: number;
  ttftMs: number | null;
  promptTokens: number;
  completionTokens: number;
  toolCallsMade: ToolCallTelemetry[];
  thinkingTokens: number;          // reasoning content length
  contentTokens: number;           // output content length
  finishReason: string;
}

interface ToolCallTelemetry {
  id: string;
  name: string;
  riskTier: string;
  approved: boolean;
  durationMs: number;
  resultStatus: "success" | "error" | "denied";
  resultLength: number;            // chars of result content
  truncated: boolean;              // whether result was truncated for LLM
}

interface ConversationTelemetry {
  conversationId: string;
  requests: RequestTelemetry[];    // ring buffer, max 10
}
```

### 2. Instrumentation Points

Add timing and data capture at these locations (minimal overhead — just `Date.now()` calls and object pushes):

| Location | Data Captured |
|----------|--------------|
| `chatOrchestrator.ts` — before `streamChatCompletion()` | `requestStartMs`, preset info, `nativeToolCalling` |
| `chatOrchestrator.ts` — first SSE content event | `ttftMs` (per round) |
| `chatOrchestrator.ts` — after each round | `roundDuration`, `roundUsage`, `finishReason` |
| `chatOrchestrator.ts` — `orchestrateChat()` end | `totalDurationMs`, accumulated usage |
| `toolRouter.ts` — `selectTools()` | `toolTriggersFired`, `toolsSelected`, `mcpToolsCount` |
| `contextManager.ts` — `smartTrimMessages()` | `relevanceScores`, `messagesDropped`, `trimmingMethod` |
| `toolExecutor.ts` — before/after `handler()` | `toolDurationMs`, `resultStatus`, `resultLength` |
| `toolExecutor.ts` — approval result | `riskTier`, `approved` |

### 3. Backend Endpoint

**`GET /api/chat/:convId/debug-dump`**

Added to `server/src/routes/chat.ts`.

Returns a JSON object combining:

```typescript
interface DebugDump {
  version: 1;
  exportedAt: string;              // ISO timestamp

  // Conversation
  conversation: {
    id: string;
    messageCount: number;
    firstMessageAt: string | null;
    lastMessageAt: string | null;
  };

  // Session state
  sessionState: SessionState | null;

  // Server telemetry (last N requests)
  requests: RequestTelemetry[];

  // Current system config
  config: {
    presetId: string;
    presetLabel: string;
    remote: boolean;
    nativeToolCalling: boolean;
    contextSize: number;
    llamaStatus: string;
    llamaPid: number | null;
    melmboxOnline: boolean;
    mcpServersConnected: string[];
  };

  // Messages (full, from client-side)
  messages?: ConversationMessage[];  // included if sent by client
}
```

### 4. Frontend: Dump Assembly & Export

**In `ChatPanel.tsx` (slash command intercept, like `/screenshot`):**

1. Intercept `/dump` before `executeSlashCommand`
2. Collect client-side data:
   - Full message array from Zustand (includes `thinking`, `inlineToolCalls`, `tokenStats`)
   - Current `activeTools`, `streamingTokens`, `contextUsed`/`contextMax`
3. `POST /api/chat/:convId/debug-dump` with client messages in body
4. Server merges client data with server telemetry, returns the full dump JSON
5. Trigger browser download of the JSON file (named `dump-{convId}-{timestamp}.json`)
6. Show toast: "Debug dump saved (X requests, Y messages)"

**Alternative: `GET` + client merge** — The endpoint returns server-only data, the client merges its messages locally before saving. This avoids sending all messages back to the server. Simpler, preferred.

### 5. Slash Command Registration

```typescript
// slashCommands.ts
{ name: "/dump", description: "Export debug dump for current conversation", usage: "/dump" }
```

### 6. Output Format

The dump JSON is designed to be:
- **Human-readable** when pretty-printed (`JSON.stringify(dump, null, 2)`)
- **Machine-parseable** for scripted benchmark analysis
- **Self-contained** — includes all context needed to understand what happened

Example snippet:
```json
{
  "version": 1,
  "exportedAt": "2026-03-12T14:30:00.000Z",
  "conversation": {
    "id": "abc-123",
    "messageCount": 12,
    "firstMessageAt": "2026-03-12T14:25:00.000Z",
    "lastMessageAt": "2026-03-12T14:29:45.000Z"
  },
  "config": {
    "presetId": "qwen3.5-9b-q8",
    "presetLabel": "Qwen3.5 9B Q8",
    "remote": false,
    "nativeToolCalling": true,
    "contextSize": 65536,
    "llamaStatus": "running",
    "llamaPid": 12345,
    "melmboxOnline": true,
    "mcpServersConnected": ["crawl4ai", "searxng"]
  },
  "requests": [
    {
      "requestId": "req-1",
      "timestamp": 1741789500000,
      "ttftMs": 108,
      "totalDurationMs": 4523,
      "presetId": "qwen3.5-9b-q8",
      "nativeToolCalling": true,
      "toolsSelected": ["exec_command", "read_file", "search_code", "find_files"],
      "toolTriggersFired": ["search"],
      "contextBudget": 55000,
      "contextUsedBefore": 12340,
      "contextUsedAfter": 12340,
      "trimmingMethod": "none",
      "rounds": [
        {
          "roundNumber": 1,
          "durationMs": 2100,
          "ttftMs": 108,
          "promptTokens": 1865,
          "completionTokens": 245,
          "toolCallsMade": [
            {
              "name": "search_code",
              "riskTier": "read",
              "approved": true,
              "durationMs": 340,
              "resultStatus": "success",
              "resultLength": 2847,
              "truncated": false
            }
          ],
          "finishReason": "tool_calls"
        },
        {
          "roundNumber": 2,
          "durationMs": 2400,
          "ttftMs": 95,
          "promptTokens": 3200,
          "completionTokens": 380,
          "toolCallsMade": [],
          "finishReason": "stop"
        }
      ],
      "totalPromptTokens": 5065,
      "totalCompletionTokens": 625,
      "totalTokens": 5690,
      "averageSpeed": 67.2
    }
  ],
  "sessionState": {
    "cwd": "/home/user/project",
    "filesModified": ["src/main.ts"],
    "recentActions": ["search_code(pattern=auth)"],
    "errorsEncountered": []
  },
  "messages": [
    {
      "id": "msg-1",
      "role": "user",
      "content": "Find all auth-related files",
      "timestamp": 1741789500000
    },
    {
      "id": "msg-2",
      "role": "assistant",
      "content": "Found 3 files matching...",
      "timestamp": 1741789504523,
      "thinking": "The user wants to find authentication...",
      "inlineToolCalls": [...],
      "tokenStats": { "totalTokens": 5690, "tokensPerSecond": 67.2 }
    }
  ]
}
```

---

## Instrumentation Overhead

All telemetry is:
- **Sync appends** to in-memory arrays (no I/O)
- **`Date.now()` calls** at entry/exit points (~nanosecond cost)
- **Ring-buffered** per conversation (max 10 requests, ~50KB per conversation worst case)
- **Zero overhead when `/dump` is not called** — data is collected always but only serialized on demand

No impact on streaming latency or token throughput.

---

## Implementation Checklist

### Backend
- [ ] Create `server/src/services/telemetryCollector.ts` — types, ring buffer, `record*()` methods
- [ ] Instrument `chatOrchestrator.ts` — timing, per-round stats, tool selection info
- [ ] Instrument `toolRouter.ts` — emit `toolTriggersFired` to telemetry
- [ ] Instrument `contextManager.ts` — emit relevance scores and trim stats
- [ ] Instrument `toolExecutor.ts` — tool call timing and approval outcome
- [ ] Add `GET /api/chat/:convId/debug-dump` to `chat.ts` routes

### Frontend
- [ ] Add `/dump` to `SLASH_COMMANDS` array
- [ ] Intercept `/dump` in `ChatPanel.handleSend`
- [ ] Collect client-side messages + ephemeral state (thinking, tokenStats)
- [ ] Merge with server dump response
- [ ] Trigger JSON file download
- [ ] Show toast with summary

### Testing
- [ ] Verify dump contains all fields after a multi-round tool-calling conversation
- [ ] Verify ring buffer correctly limits to 10 requests
- [ ] Verify dump works for conversations with no tool calls
- [ ] Verify dump works for remote preset conversations
- [ ] Benchmark: dump serialization time under 50ms for typical conversation

---

## Use Cases

1. **"Why did the model pick the wrong tool?"** — Check `toolsSelected`, `toolTriggersFired`, and the system prompt token count to see what the model was given
2. **"Why was the response slow?"** — Check `ttftMs`, per-round `durationMs`, and individual tool call `durationMs`
3. **"Why did context get truncated?"** — Check `relevanceScores`, `messagesDropped`, and `trimmingMethod`
4. **"Compare performance across presets"** — Dump conversations with different presets, compare `averageSpeed`, `ttftMs`, and `totalTokens`
5. **"What happened during multi-round tool calling?"** — Each round is a separate entry with its own timing, token counts, and tool calls
