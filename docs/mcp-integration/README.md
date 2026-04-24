# MCP Integration Documentation

Bonobo Terminal's MCP (Model Context Protocol) integration in two modes:

| Document | Description |
|----------|-------------|
| **[Client Guide](./client/README.md)** | Bonobo as MCP **client** — connecting to external MCP servers |
| **[Server Guide](./server/README.md)** | Bonobo as MCP **server** — exposing tools to Claude Desktop/Code |

---

## Quick Reference

### Client (Current Production)

```
Bonobo → connects to → Airis MCP Gateway (192.168.30.50:9400)
                          → Crawl4AI MCP (192.168.30.50:11235)
```

- Bonobo's LLM gets tools from external MCP servers
- `mcpClient.ts` manages connections
- Tools gated by keywords (web search) or always-on (Airis meta-tools)

### Server (Planned)

```
Claude Desktop/Code → connects to → Bonobo Terminal (localhost:3000/mcp)
                                       ↓
                               Exposes exec_command, read_file, etc.
```

- Bonobo exposes its internal tools via MCP protocol
- Enables Claude Code to use bonobo as a tool backend
- See `server/README.md` for full architecture

---

## Key Source Files

| File | Purpose |
|------|---------|
| `server/src/services/mcp/mcpClient.ts` | MCP client — connects to servers, discovers/executes tools |
| `server/src/services/mcp/mcpToolAdapter.ts` | Converts MCP tool schemas to internal ToolDefinition format |
| `server/src/services/mcp/mcpToolDispatch.ts` | Routes MCP tool calls to servers |
| `server/src/services/tools/toolRouter.ts` | Tool selection including MCP tool injection |
| `server/src/services/tools/commandRisk.ts` | Risk tiers and approval flow |
| `server/src/tools/index.ts` | Tool registration (side-effect barrel import) |
