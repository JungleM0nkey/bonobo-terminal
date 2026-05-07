# MCP Server Project Structure

## Recommended Structure

```
server/src/
├── index.ts                    # Modify: add /mcp route before Hono fetch
├── mcp/
│   ├── server.ts               # McpServer init + tool registration
│   ├── auth.ts                # MCP auth middleware (reuse validateToken)
│   ├── transport.ts            # WebStandardStreamableHTTPServerTransport setup
│   ├── tools/
│   │   ├── index.ts           # Barrel: register all bonobo MCP tools
│   │   ├── bash.ts            # exec_command → mcp_bash_execute
│   │   ├── files.ts           # read_file, write_file → mcp_file_*
│   │   ├── projects.ts        # list_projects, get_project → mcp_project_*
│   │   ├── knowledge.ts       # search_knowledge, ingest_document
│   │   └── models.ts         # list_models, download_model
│   ├── resources/
│   │   ├── index.ts
│   │   ├── config.ts          # bonobo://config resource
│   │   └── projects.ts        # bonobo://project/{id} resource templates
│   └── prompts/
│       ├── index.ts
│       └── workflows.ts        # analyze-project, run-benchmark
```

## Key Source Files to Reference

| File | Purpose |
|------|---------|
| `server/src/index.ts` | Add MCP endpoint before Hono fetch |
| `server/src/services/tools/toolExecutor.ts` | Existing tool execution engine |
| `server/src/services/tools/toolRouter.ts` | Tool selection/triggers |
| `server/src/services/tools/commandRisk.ts` | Risk tiers and approval flow |
| `server/src/types/index.ts` | `ToolDefinition` interface |
| `server/src/data/tool-definitions.json` | All tool definitions |
| `server/src/services/auth.ts` | `validateToken()` for auth |
| `server/src/services/mcp/mcpClient.ts` | Existing MCP client (for reference on SDK usage) |

## What NOT to Change

- `server/src/tools/index.ts` — existing tool registration (not MCP-specific)
- `server/src/services/tools/toolExecutor.ts` — existing execution engine
- `server/src/services/mcp/mcpClient.ts` — existing MCP client (separate from server)
