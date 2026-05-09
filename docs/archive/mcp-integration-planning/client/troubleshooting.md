# Troubleshooting

## Server Fails to Connect on Startup

Check the logs for `[mcp] failed to connect "airis"`. Verify the server is reachable:
```bash
curl http://192.168.30.50:9400/health
```

## Tools Not Appearing in LLM Context

1. Verify the server is connected: check startup logs for `[mcp] connected to "airis" — N tool(s) discovered`
2. For non-Airis tools: check that the user's message matches the keyword patterns
3. Check `mcpClient.getCachedTools()` returns tools

## airis-exec Requires Approval

This is intentional — `airis-exec` has risk tier `"execute"` because it can run arbitrary tools. The frontend tool approval UI will prompt the user.

## Auto-reconnect

SSE servers automatically reconnect on disconnect with exponential backoff (up to 30s between attempts). Airis is configured for 5 attempts, Crawl4AI for 3.

## MCP Tool Naming

Bonobo prefixes MCP tool names with `mcp_` and converts dots to underscores. For example:
- `crawl4ai.md` → `mcp_crawl4ai_md`
- `airis.airis_find` → `mcp_airis_airis_find`

If the LLM calls a tool by its original name, the router won't find it. Ensure the LLM uses the bonobo-prefixed names.
