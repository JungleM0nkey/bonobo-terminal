# MCP Client Guide

How Bonobo Terminal connects to external MCP servers to extend the LLM's tool capabilities.

---

## Architecture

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
│   toolRouter.ts         │◄─────│  Meta-tools:                  │
│     getToolsForMessage()│       │    airis-find                 │
│     tryMcpTool()        │       │    airis-exec                 │
│                         │       │    airis-schema               │
│   mcpClient.ts          │       │  Proxies 25+ MCP servers:    │
│     McpClientService    │       │    context7, tavily, github,  │
│     SSE + stdio support │       │    serena, playwright, ...   │
│                         │       └──────────────────────────────┘
│                         │
│                         │  SSE  ┌──────────────────────────────┐
│                         │◄─────│  Crawl4AI MCP               │
│                         │       │  (port 11235)               │
└─────────────────────────┘       └──────────────────────────────┘
```

### Connection Lifecycle

1. **Server startup** (`index.ts`): iterates `DEFAULT_MCP_SERVERS` and calls `mcpClient.connect()` for each enabled config (fire-and-forget with error logging).

2. **Tool discovery**: on successful connect, `McpClientService` calls `listTools()` on the MCP server and caches results as `McpToolInfo[]` with qualified names (`serverName.toolName`).

3. **Per-message injection** (`toolRouter.ts → getToolsForMessage()`): when processing a chat message, `getMcpTools(message)` checks the cached tool list and injects matching tools into the LLM context. Tools are prefixed with `mcp_` and dots replaced with underscores (e.g., `mcp_airis_airis_find`).

4. **Tool execution** (`toolRouter.ts → tryMcpTool()`): if the LLM calls an `mcp_*` tool, the router parses the server name and tool name from the qualified name and delegates to `mcpClient.callTool()`.

5. **Disconnect**: on server shutdown (`SIGINT`/`SIGTERM`), `mcpClient.disconnectAll()` cleanly closes all transports.

### Key Files

| File | Purpose |
|------|---------|
| `server/src/services/mcp/mcpClient.ts` | MCP client service — connects to servers, discovers tools, executes calls |
| `server/src/services/mcp/mcpConnectionManager.ts` | Transport lifecycle, reconnection logic |
| `server/src/services/mcp/mcpToolAdapter.ts` | Converts MCP tool schemas to internal ToolDefinition format |
| `server/src/services/mcp/mcpToolDispatch.ts` | Routes tool calls to MCP servers, handles fallback (yt-dlp) |
| `server/src/services/tools/toolRouter.ts` | Tool routing — decides which tools to inject per message, including MCP tools |
| `server/src/index.ts` | Server startup — connects to all `DEFAULT_MCP_SERVERS` on boot |
| `server/.env.example` | Environment variables for MCP server URLs |
