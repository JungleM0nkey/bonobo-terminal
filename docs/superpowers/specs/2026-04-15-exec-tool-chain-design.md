# exec_tool_chain — Design Spec

**Date:** 2026-04-15  
**Status:** Approved  
**Inspired by:** Cloudflare Code Mode (blog.cloudflare.com/code-mode/)

---

## Problem

Multi-step tasks require one LLM round-trip per tool call. A 4-step research or file-processing task takes 4 full context passes through the model — compounding latency, token cost, and context compression pressure.

The existing meta-tools (`find_tool`, `call_tool`) dispatch one tool at a time and still require a round-trip between each. There is no way to express "do these 4 things, then return the combined result" as a single operation.

---

## Solution

One new always-on tool: **`exec_tool_chain`**.

The model writes a JavaScript async function body that chains any combination of built-in and MCP tool calls using named async function bindings. The server shows the generated code to the user for a single approval, then executes it in-process and returns the combined result.

A 4-step task collapses from 4 round-trips to 1-2.

---

## Tool Interface

```typescript
exec_tool_chain({
  code: string,        // JS async function body; return value becomes the tool result
  description: string  // shown in the approval prompt
})
```

### Example model-generated code

```javascript
// Sequential reads then join
const matches = await search_code({ query: "auth middleware", limit: 10 });
const contents = await Promise.all(
  matches.slice(0, 3).map(f => read_file({ path: f.path }))
);
return contents.join('\n---\n');
```

```javascript
// MCP + built-in mixed
const page = await mcp_crawl4ai_md({ url: "https://example.com/docs" });
const summary = await web_scrape({ url: "https://example.com/changelog" });
return `## Docs\n${page}\n\n## Changelog\n${summary}`;
```

### Available bindings inside `code`

Every registered built-in tool and every connected MCP tool is injected as a named async function. Names match exactly what the model already knows for regular tool calls (e.g. `exec_command`, `read_file`, `mcp_crawl4ai_md`).

A `listTools()` helper is also injected — calling it returns a compact TypeScript-style signature list of all available functions.

All bindings return `Promise<string>`.

---

## Availability

`exec_tool_chain` is added to `META_TOOLS` alongside `find_tool` and `call_tool`, which places it in `ALWAYS_ON_TOOLS`. It is injected into every request for both local and remote models.

Tool cap accounting: counts as 1 slot.

---

## Execution Flow

```
Model generates exec_tool_chain({ code, description })
  │
  ▼
chainScanner.ts — static banned-globals analysis
  │  Banned identifier patterns (checked via regex on the code string):
  │    globalThis, process, require, dynamic import, dynamic code execution,
  │    AsyncFunction constructor, Bun runtime, fetch, __proto__, prototype
  │    constructor access via bracket notation
  │
  ├─ violations found → return error string (no approval requested)
  │
  ▼
requestApproval(convId, toolCall, "execute")
  │  WebSocket approval_request — code + description visible in UI
  │
  ├─ denied → return "Tool call denied by user"
  │
  ▼
chainExecutor.ts — build bindings + run
  │
  ├─ Built-in proxy:
  │    executeTool(convId, { name, arguments }, undefined, { skipApproval: true })
  │
  ├─ MCP proxy:
  │    mcpClient.callTool(serverName, toolName, args) → extractMcpText(result)
  │
  ├─ Execution:
  │    Build AsyncFunction with all tool names as named parameters.
  │    Invoke with the proxy closures and a 5-minute timeout.
  │    Return result.toString().
  │
  ├─ Progress via context.onProgress() per proxy invocation
  │    ("Running read_file…", "Running mcp_crawl4ai_md…")
  │
  └─ Return final string result
```

**Timeout:** `CHAIN_TIMEOUT_MS` defaults to 300,000ms (5 minutes, matching `exec_command`).

---

## Approval UI

The existing `tool:request` WebSocket message type is reused — no new message type needed.

The approval card in `@bonobo/ui` detects `toolCall.name === "exec_tool_chain"` and renders:

- **Title:** the `description` argument (e.g. "Reading 3 files then summarizing")
- **Code block:** the `code` argument, syntax-highlighted as JavaScript (Shiki already in the app)
- **Buttons:** "Run chain" / "Deny" (same approve/deny flow as today)

---

## Security Model

The primary safety layer is the **upfront approval gate** — the user sees exactly what code will run before it executes.

The banned-globals scan (`chainScanner.ts`) provides a secondary defense against obvious escape hatches. This is not a hermetic sandbox. That is intentional: the code generator is the app's own trusted LLM, not arbitrary user input. The approval gate is the correct trust boundary here.

Tool bindings use `skipApproval: true` on inner calls — the user approved the chain as a whole. Repeating per-tool approvals inside a chain would defeat the purpose.

---

## File Layout

### New files

| File | Purpose |
|------|---------|
| `server/src/services/tools/chainScanner.ts` | Static banned-globals analysis; returns `{ safe: boolean, violations: string[] }` |
| `server/src/services/tools/chainExecutor.ts` | Binding builder, async runner, timeout; imports from `toolExecutor.ts` and `mcpClient.ts` |
| `server/src/tools/meta/execToolChain.ts` | Tool registration: scanner → approval → executor |

### Modified files

| File | Change |
|------|--------|
| `server/data/tool-definitions.json` | Add `exec_tool_chain` to the `meta` category |
| `server/src/config/toolDefs/index.ts` | Export `exec_tool_chain` in `META_TOOLS` |
| `server/src/config/limits.ts` | Add `CHAIN_TIMEOUT_MS` constant (default 300_000) |
| `@bonobo/ui` ToolApprovalCard | Detect `exec_tool_chain`, render code block + "Run chain" label |

---

## Tool Definition (for tool-definitions.json)

```json
{
  "name": "exec_tool_chain",
  "description": "Write a JavaScript async function body that chains multiple tool calls in one shot. Use when a task requires 3+ sequential or parallel tool calls. All tools are pre-injected as named async functions — call listTools() to see signatures. Return the final result as a string.",
  "parameters": {
    "type": "object",
    "properties": {
      "code": {
        "type": "string",
        "description": "JavaScript async function body. Available tools are injected as named async functions. Use return to provide the final result."
      },
      "description": {
        "type": "string",
        "description": "Brief description of what this chain does (shown in the approval prompt)."
      }
    },
    "required": ["code", "description"]
  }
}
```

---

## What is NOT in scope

- **bwrap sandbox:** `exec_tool_chain` does not run inside bubblewrap. It is an orchestration tool, not a computation sandbox. For data processing, chain code can call `run_code(...)` as one of its steps.
- **Separate MCP-only interface:** The unified tool handles built-ins + MCP together.
- **TypeScript type generation at connect time:** Nice-to-have for a future iteration. The `listTools()` helper covers discovery for v1.
- **Per-tool approval within chains:** Explicitly out of scope. Single upfront approval is the chosen model.

---

## Open Questions (post-implementation)

- Should `exec_tool_chain` start in `DISCOVERABLE_TOOL_NAMES` (reachable only via `call_tool`) for a safe rollout, then be promoted to always-on once stable?
- Should the tool description include a short inline example to help smaller local models write correct code?
