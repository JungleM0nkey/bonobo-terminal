# MCP Integration Guide

How Bonobo Terminal connects to external MCP (Model Context Protocol) servers to extend the LLM's tool capabilities.

---

## Architecture Overview

```
┌─────────────────────────┐
│   Frontend (React)      │
│   ChatPanel → useChat   │
└──────────┬──────────────┘
           │ SSE /api/chat
           ▼
┌─────────────────────────┐       ┌──────────────────────────────┐
│   Backend (Hono/Bun)    │       │  Airis MCP Gateway           │
│                         │  SSE  │  (Docker, port 9400)         │
│   toolRouter.ts         │◄─────►│  Meta-tools:                 │
│     getToolsForMessage()│       │    airis-find                │
│     tryMcpTool()        │       │    airis-exec                │
│                         │       │    airis-schema              │
│   mcpClient.ts          │       │  Proxies 25+ MCP servers:    │
│     McpClientService    │       │    context7, tavily, github, │
│     SSE + stdio support │       │    serena, playwright, ...   │
│                         │       └──────────────────────────────┘
│                         │
│                         │  SSE  ┌──────────────────────────────┐
│                         │◄─────►│  Crawl4AI MCP                │
│                         │       │  (port 11235)                │
└─────────────────────────┘       └──────────────────────────────┘
```

### Key files

| File | Purpose |
|------|---------|
| `server/src/services/mcpClient.ts` | MCP client service — connects to servers, discovers tools, executes calls |
| `server/src/services/toolRouter.ts` | Tool routing — decides which tools to inject per message, including MCP tools |
| `server/src/index.ts` | Server startup — connects to all `DEFAULT_MCP_SERVERS` on boot |
| `server/.env.example` | Environment variables for MCP server URLs |

---

## Connection Lifecycle

1. **Server startup** (`index.ts`): iterates `DEFAULT_MCP_SERVERS` and calls `mcpClient.connect()` for each enabled config (fire-and-forget with error logging).

2. **Tool discovery**: on successful connect, `McpClientService` calls `listTools()` on the MCP server and caches the results as `McpToolInfo[]` with qualified names (`serverName.toolName`).

3. **Per-message injection** (`toolRouter.ts → getToolsForMessage()`): when processing a chat message, `getMcpTools(message)` checks the cached tool list and injects matching tools into the LLM context. Tools are prefixed with `mcp_` and dots are replaced with underscores (e.g., `mcp_airis_airis_find`).

4. **Tool execution** (`toolRouter.ts → tryMcpTool()`): if the LLM calls an `mcp_*` tool, the router parses the server name and tool name from the qualified name and delegates to `mcpClient.callTool()`.

5. **Disconnect**: on server shutdown (`SIGINT`/`SIGTERM`), `mcpClient.disconnectAll()` cleanly closes all transports.

---

## Configured Servers

### Airis MCP Gateway

The primary MCP server. Runs as a Docker Compose stack on melmbox (`192.168.30.50:9400`) and aggregates 25+ MCP servers behind a single SSE endpoint.

**Mode:** Dynamic MCP — exposes only 3 meta-tools instead of all underlying tools, reducing context token usage by ~98%.

| Meta-tool | Purpose | Risk tier |
|-----------|---------|-----------|
| `airis-find` | Search for available tools by keyword | read |
| `airis-schema` | Get a tool's input schema before execution | read |
| `airis-exec` | Execute any discovered tool by name | execute (requires approval) |

**Config:**
```typescript
{
  name: "airis",
  transport: "sse",
  url: process.env.AIRIS_MCP_URL ?? "http://192.168.30.50:9400/sse",
  enabled: true,
  autoReconnect: true,
  maxReconnectAttempts: 5,
}
```

**Environment variable:** `AIRIS_MCP_URL`

**Underlying servers proxied by the gateway:** context7, fetch, memory, sequential-thinking, serena, tavily, morphllm, github, playwright, magic, chrome-devtools, supabase, and more (see `mcp-config.json` in the [airis-mcp-gateway repo](https://github.com/agiletec-inc/airis-mcp-gateway)).

**Health check:**
```bash
curl http://192.168.30.50:9400/health   # {"status":"healthy"}
curl http://192.168.30.50:9400/ready    # {"ready":true,"gateway":"ok"}
```

### Crawl4AI

Web scraping server running on melmbox.

**Config:**
```typescript
{
  name: "crawl4ai",
  transport: "sse",
  url: process.env.CRAWL4AI_MCP_URL ?? "http://192.168.30.50:11235/mcp/sse",
  enabled: true,
  autoReconnect: true,
  maxReconnectAttempts: 3,
}
```

**Environment variable:** `CRAWL4AI_MCP_URL`

---

## Tool Injection Strategy

MCP tools are **not always** included in the LLM context. This prevents token waste on irrelevant tools.

### Always-on tools (Airis meta-tools)

Airis `airis-find`, `airis-exec`, `airis-schema`, and `airis-commands` are **always injected** when the gateway is connected. This allows the LLM to discover and execute any available tool on demand, regardless of what the user's message says.

Matched by regex:
```
/^mcp_airis_(airis_find|airis_exec|airis_schema|airis_commands)/
```

### Keyword-gated tools (Crawl4AI, etc.)

Other MCP tools are only injected when the user's message matches web/tool-discovery patterns:

```
MCP_WEB_PATTERN:  /https?:\/\/|browse|scrape|web|search online|look up|url|website|page|crawl/i
MCP_TOOL_PATTERN: /find.*tool|discover|what can you|is there a way|available tools|mcp/i
```

---

## Adding a New MCP Server

1. **Add config** to `DEFAULT_MCP_SERVERS` in `server/src/services/mcpClient.ts`:

```typescript
{
  name: "my-server",
  transport: "sse",          // or "stdio"
  url: process.env.MY_SERVER_MCP_URL ?? "http://localhost:PORT/sse",
  // For stdio: command: "npx", args: ["-y", "@scope/package"],
  enabled: true,
  autoReconnect: true,
  maxReconnectAttempts: 3,
}
```

2. **Add env var** to `server/.env.example`.

3. **(Optional) Add risk tiers** for specific tools in `RISK_TIERS` in `toolRouter.ts` if they need non-default classification (default is `"read"`).

4. **(Optional) Adjust injection strategy** — if the new server's tools should always be injected (like Airis), add a pattern to the `getMcpTools()` filter. Otherwise they'll be keyword-gated.

---

## Transport Support

| Transport | Protocol | Use case |
|-----------|----------|----------|
| `sse` | SSE (Server-Sent Events) | Remote servers (Airis gateway, Crawl4AI) |
| `stdio` | stdin/stdout | Local subprocess servers (npx/uvx packages) |

Both are implemented in `mcpClient.ts` using the official `@modelcontextprotocol/sdk`:
- `SSEClientTransport` for SSE
- `StdioClientTransport` for stdio (with `stderr: "pipe"`)

---

## Troubleshooting

**Server fails to connect on startup:**
Check the logs for `[mcp] failed to connect "airis"`. Verify the server is reachable:
```bash
curl http://192.168.30.50:9400/health
```

**Tools not appearing in LLM context:**
1. Verify the server is connected: check startup logs for `[mcp] connected to "airis" — N tool(s) discovered`
2. For non-Airis tools: check that the user's message matches the keyword patterns
3. Check `mcpClient.getCachedTools()` returns tools

**`airis-exec` requires approval:**
This is intentional — `airis-exec` has risk tier `"execute"` because it can run arbitrary tools. The frontend tool approval UI will prompt the user.

**Auto-reconnect:**
SSE servers automatically reconnect on disconnect with exponential backoff (up to 30s between attempts). Airis is configured for 5 attempts, Crawl4AI for 3.
