# Local Model Tool Usage Failure: Root Cause Analysis & Roadmap

**Date:** 2026-03-11
**Status:** Diagnosed, fix planned
**Severity:** Medium — degrades research capability for local models

---

## The Problem

When asked "what's taking up the most space", the local Qwen 3.5 9B model:

1. Ran `du -xhd1 /* 2>/dev/null | sort -hr | head -20` (correct tool use)
2. The command hung scanning the entire root filesystem
3. Frontend stats (context, speed, tokens) froze and never updated
4. When asked to "research online", the model responded:

> "No, I don't have direct internet browsing capabilities. My toolset includes:
> Code search (ripgrep, AST patterns), File operations (read, write, find),
> Terminal commands (exec_command)..."

This is wrong. The model **does** have web tools available via the Airis MCP gateway and built-in web scraping tools. It failed to use them.

---

## Root Causes

### 1. Keyword-gated tool injection missed the intent

**File:** `server/src/services/toolRouter.ts` (lines 663-698)

Tool groups are injected based on regex pattern matching against the user's message:

```typescript
const TOOL_TRIGGERS = [
  { pattern: /https?:\/\/|browse|scrape|web|search online|look up|url|website|page/i, tools: WEB_TOOLS },
  { pattern: /browse|click|fill.*form|interact.*page|button|submit|navigate.*page/i, tools: BROWSER_TOOLS },
  // ...
];
```

The message "what's taking up the most space" matches **none** of these patterns. Web tools (`web_scrape`, `web_search`, `web_crawl`, `browse_web`) were never injected into the prompt.

When later asked to "research online", the keyword "search online" **would** match, but by then the model had already committed to its "I can't do that" response in the conversation context.

### 2. Airis meta-tools are too abstract for a 9B model

The Airis gateway meta-tools (`mcp_airis_airis_find`, `mcp_airis_airis_exec`, `mcp_airis_airis_schema`) **are** always injected when the gateway is connected (line 745):

```typescript
const AIRIS_META_TOOLS = /^mcp_airis_(airis_find|airis_exec|airis_schema|airis_commands)/;
// Always included when connected:
if (AIRIS_META_TOOLS.test(t.name)) return true;
```

However, a 9B parameter model lacks the reasoning capacity to:
- Understand that `airis_find` is a meta-tool that discovers other tools
- Chain `airis_find` -> `airis_schema` -> `airis_exec` for multi-step tool discovery
- Recognize that these abstract wrappers give it web browsing, search, and research capabilities

This multi-hop reasoning pattern works well with 70B+ models but is unreliable at 9B scale.

### 3. The `du` command hung, freezing the UI

**File:** `server/src/routes/chat.ts` (lines 371-428)

Tool execution happens synchronously inside the streaming loop:

```
Timeline:
T0: User sends message
T1-T5: LLM streams tokens + tool call for `du`
T6: finish_reason = "tool_calls" — LLM stops generating
T7-T???: Tool execution (du command) — BLOCKS THE LOOP
        No SSE events sent to frontend
        Stats frozen: speed=0, tokens=stale, context=stale
T???: Tool eventually returns (or times out at 30s)
```

The `du -xhd1 /* 2>/dev/null | sort -hr | head -20` command scans the entire root filesystem. On a system with large directories or many mount points, this can take 30+ seconds.

**File:** `server/src/routes/chat.ts` (lines 430-445)

Usage stats are only sent when `isDone && !hasToolCalls`:

```typescript
if (result.isDone && !hasToolCalls) {
  await writeSSE(JSON.stringify({ type: "usage", usage: accumulatedUsage }));
}
```

During tool execution, `isDone` is false (we're mid-loop), so **no stats are ever sent** until the tool completes and the next LLM round finishes.

### 4. The model hallucinated its capabilities

Instead of inspecting its available tools (e.g., calling `discover_tools`), the 9B model fabricated a generic capability list. This is a well-known limitation of smaller language models — they tend to describe assumed capabilities rather than checking actual state.

---

## Architecture Overview: How Tools Reach the Model

```
User Message
    |
    v
selectTools(message)  [toolRouter.ts:802]
    |
    +--> CORE_TOOL_DEFINITIONS (always)
    |     exec_command, read_terminal, read_file, write_file, get_working_directory
    |
    +--> TOOL_TRIGGERS (keyword match)
    |     CODE_SEARCH_TOOLS  <- "find|search|grep|code..."
    |     MEMORY_TOOLS       <- "remember|recall|history..."
    |     WEB_TOOLS          <- "browse|scrape|web|url..."
    |     BROWSER_TOOLS      <- "browse|click|form..."
    |     SSH_TOOLS          <- "ssh|remote|server..."
    |
    +--> getMcpTools(message)  [toolRouter.ts:734]
          |
          +--> Airis meta-tools (ALWAYS when connected)
          |     mcp_airis_airis_find, mcp_airis_airis_exec, mcp_airis_airis_schema
          |
          +--> Other MCP tools (keyword match only)
                crawl4ai tools, etc.
    |
    v
buildSystemPrompt({ tools, nativeToolCalling })  [systemPrompt.ts:58]
    |
    +--> XML mode: tools embedded in <tools> block in system prompt
    +--> Native mode: tools passed via API body (OpenAI tools format)
    |
    v
LLM generates response with tool calls
    |
    v
toolExecutor.executeTool()  [toolExecutor.ts]
    |
    +--> Built-in handler? -> Execute directly
    +--> Not found? -> tryMcpTool() -> mcpClient.callTool()
```

---

## Proposed Fix: Roadmap

### Phase 1: Quick wins (1-2 hours)

| Task | Description | File |
|------|-------------|------|
| 1.1 | Always inject `web_search`, `web_scrape`, `discover_tools` into core tools | `toolRouter.ts` |
| 1.2 | Add research intent trigger: `research\|investigate\|find out\|what is\|explain\|learn about` | `toolRouter.ts` |
| 1.3 | Improve tool descriptions with "when to use" guidance for small models | `toolRouter.ts` |
| 1.4 | Add system prompt instruction: "Never say you cannot access the internet" | `systemPrompt.ts` |
| 1.5 | Send `type: "tool_executing"` SSE event during tool execution | `chat.ts` |

### Phase 2: Intelligent tool routing (4-6 hours)

| Task | Description | File |
|------|-------------|------|
| 2.1 | Create composite `web_research(query)` tool that wraps search + scrape | `tools/webResearch.ts` (new) |
| 2.2 | Replace regex triggers with embedding-based intent classification | `toolRouter.ts` |
| 2.3 | Model-aware tool budgeting (simplified tools for 9B, full set for remote) | `toolRouter.ts`, `chat.ts` |
| 2.4 | Add explicit research instructions to system prompt | `systemPrompt.ts` |

### Phase 3: Robust execution pipeline (8-12 hours)

| Task | Description | File |
|------|-------------|------|
| 3.1 | Async tool execution with progress streaming | `chat.ts`, `toolExecutor.ts` |
| 3.2 | Interim usage stats during tool execution | `chat.ts` |
| 3.3 | Soft timeout with partial results (let model decide to wait or move on) | `toolExecutor.ts` |
| 3.4 | Frontend tool execution progress indicator | `src/components/chat/` |

### Phase 4: Advanced research (future)

| Task | Description |
|------|-------------|
| 4.1 | RAG-enhanced web research: search -> scrape -> chunk -> embed -> rank |
| 4.2 | Multi-source parallel research orchestration |
| 4.3 | Research session continuity with automatic memory saving |
| 4.4 | Citation tracking and source attribution |

---

## Key Files

| File | Role |
|------|------|
| `server/src/services/toolRouter.ts` | Tool definitions, keyword triggers, MCP injection |
| `server/src/services/mcpClient.ts` | MCP server connections (crawl4ai, airis gateway) |
| `server/src/services/systemPrompt.ts` | Dynamic system prompt with tool injection |
| `server/src/services/llmService.ts` | HTTP client, OpenAI tools format conversion |
| `server/src/services/toolExecutor.ts` | Tool execution + approval flow + MCP fallback |
| `server/src/routes/chat.ts` | Chat API, tool selection, SSE streaming, tool loop |
| `server/src/services/streamInterceptor.ts` | SSE parsing, tool call detection |
| `server/src/services/sandbox.ts` | Command execution sandboxing + timeout handling |

---

## Related Issues

- **Stats freeze during tool execution:** No usage events sent while tools run synchronously
- **`du` on root filesystem:** Can hang for 30+ seconds; the 30s default timeout in `execCommand.ts` eventually kills it, but stats are stale the entire time
- **Deferred from prior session:** Extract shared streaming logic between `/chat` and `/chat/upload` routes (medium severity refactor)
