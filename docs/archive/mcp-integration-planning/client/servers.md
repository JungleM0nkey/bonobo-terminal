# Configured MCP Servers

## Airis MCP Gateway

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

---

## Crawl4AI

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

## Adding a New MCP Server

1. **Add config** to `DEFAULT_MCP_SERVERS` in `server/src/services/mcp/mcpClient.ts`:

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
