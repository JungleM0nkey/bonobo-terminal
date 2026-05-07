# Tool Injection Strategy

MCP tools are **not always** included in the LLM context. This prevents token waste on irrelevant tools.

## Always-on Tools (Airis Meta-tools)

Airis `airis-find`, `airis-exec`, `airis-schema`, and `airis-commands` are **always injected** when the gateway is connected. This allows the LLM to discover and execute any available tool on demand, regardless of what the user's message says.

Matched by regex:
```
/^mcp_airis_(airis_find|airis_exec|airis_schema|airis_commands)/
```

## Keyword-gated Tools (Crawl4AI, etc.)

Other MCP tools are only injected when the user's message matches web/tool-discovery patterns:

```
MCP_WEB_PATTERN:  /https?:\/\/|browse|scrape|web|search online|look up|url|website|page|crawl/i
MCP_TOOL_PATTERN: /find.*tool|discover|what can you|is there a way|available tools|mcp/i
```

## Tool Schema Conversion

MCP tool schemas are converted to bonobo's internal `ToolDefinition` format in `mcpToolAdapter.ts`:

```typescript
function mcpToolToDefinition(tool: McpToolInfo): ToolDefinition {
  return {
    name: "mcp_" + tool.qualifiedName.replace(/\./g, "_"),  // "mcp_crawl4ai_md"
    description: truncateDescription(tool.description ?? `MCP tool: ${tool.qualifiedName}`),
    parameters: compactSchema(tool.inputSchema),
    riskTier: "read",  // MCP tools default to read
  };
}
```

**Key transformations:**
- Name prefix: `mcp_` + dots converted to underscores
- Description truncated to first sentence (~120 chars)
- Schema compacted: removes `description` fields from properties to reduce token overhead
- Default risk tier: `read` (unless overridden in `RISK_TIERS`)

## Risk Tier Mapping

| Bonobo RiskTier | MCP Annotation | Notes |
|---|---|---|
| `read` | `readOnlyHint: true` | Safe, no side effects |
| `write` | `readOnlyHint: false, destructiveHint: false` | Modifies data |
| `execute` | `readOnlyHint: false, idempotentHint: false` | Runs code/commands |
| `destructive` | `destructiveHint: true` | Potentially destructive |
