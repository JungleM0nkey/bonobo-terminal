# MCP Server Implementation

## Integration into Existing Server

### Option A: Add MCP Server Endpoint to Existing Server (Recommended)

Add to `server/src/index.ts` before Hono's fetch:

```typescript
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

const mcpTransports = new Map<string, WebStandardStreamableHTTPServerTransport>();
const mcpServer = new McpServer({
  name: "bonobo-terminal",
  version: "1.0.0",
});

// In fetch handler, before Hono:
if (url.pathname === "/mcp") {
  const sessionId = req.headers.get("mcp-session-id");
  let transport = sessionId ? mcpTransports.get(sessionId) : undefined;

  if (!transport) {
    transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: () => crypto.randomUUID(),
      onsessioninitialized: (sid) => mcpTransports.set(sid, transport!),
    });
    transport.onclose = () => {
      if (transport.sessionId) mcpTransports.delete(transport.sessionId);
    };
    await mcpServer.connect(transport);
  }

  return transport.handleRequest(req);
}
return app.fetch(req);
```

---

## Tool Registration Pattern

```typescript
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

server.registerTool(
  "bash_execute",
  {
    description: "Execute a bash command in the terminal",
    inputSchema: z.object({
      command: z.string().describe("The bash command to execute"),
      cwd: z.string().optional().describe("Working directory")
    }),
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false
    }
  },
  async ({ command, cwd }) => {
    const result = await executeTool("exec_command", { command, cwd });
    return { content: [{ type: "text", text: result }] };
  }
);
```

---

## Mapping Existing ToolDefinition → MCP

Bonobo's existing `ToolDefinition` format is already JSON Schema-compatible:

```typescript
// server/src/types/index.ts
interface ToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;  // JSON Schema object
  required?: string[];
  riskTier: "read" | "write" | "execute" | "destructive";
}

// Convert to MCP registerTool() call:
// - name: same
// - description: same
// - inputSchema: use z.object() from parameters
// - riskTier → annotations (readOnlyHint, destructiveHint, etc.)
```

### Annotation Mapping

| Bonobo RiskTier | MCP Annotation | Notes |
|---|---|---|
| `read` | `readOnlyHint: true` | Safe, no side effects |
| `write` | `readOnlyHint: false, destructiveHint: false` | Modifies data |
| `execute` | `readOnlyHint: false, idempotentHint: false` | Runs code/commands |
| `destructive` | `destructiveHint: true` | Potentially destructive |

---

## Progress Reporting

For long-running tools (model downloads, file processing, benchmarks), use MCP's `notifications/progress`:

```typescript
server.registerTool(
  "download_model",
  { inputSchema: z.object({ repoId: z.string() }) },
  async ({ repoId }, ctx) => {
    const progressToken = ctx.mcpReq._meta?.progressToken;

    for (let i = 0; i < chunks.length; i++) {
      // ...download chunk...
      if (progressToken !== undefined) {
        await ctx.mcpReq.notify({
          method: "notifications/progress",
          params: {
            progressToken,
            progress: i + 1,
            total: chunks.length,
            message: `Downloaded ${chunks[i].filename}`
          }
        });
      }
    }

    return { content: [{ type: "text", text: "Download complete" }] };
  }
);
```

---

## Implementation Plan

### Phase 1: Scaffold
1. Add `@modelcontextprotocol/hono` to server deps
2. Create `server/src/mcp/server.ts` with basic McpServer init
3. Add `/mcp` endpoint to `index.ts` before Hono fetch
4. Wire up session management with `WebStandardStreamableHTTPServerTransport`
5. Add auth middleware
6. Verify basic connectivity from Claude Desktop

### Phase 2: Core Tools
Register key tools by adapting existing `ToolDefinition[]`:

| MCP Tool Name | Source | Description |
|---|---|---|
| `mcp_bash_execute` | `exec_command` | Execute bash commands |
| `mcp_file_read` | `read_file` | Read file contents |
| `mcp_file_write` | `write_file` | Write file contents |
| `mcp_project_list` | `list_projects` | List bonobo projects |
| `mcp_knowledge_search` | `search_knowledge` | Search knowledge base |
| `mcp_model_list` | `list_models` | List available models |

### Phase 3: Progress & Resources
1. Add progress reporting to long-running tools (download_model, scan_models)
2. Add resources for bonobo config, project files
3. Add prompts for common workflows

### Phase 4: Refinement
1. Add tool annotations (readOnlyHint, destructiveHint) matching risk tiers
2. Implement approval flow for high-risk tools
3. Add comprehensive error handling
4. Write 10 test QA pairs for evaluation
