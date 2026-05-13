# MCP Tool Design

## Tool Registration

Tools are registered via `server.registerTool()` from `@modelcontextprotocol/sdk`:

```typescript
server.registerTool(
  "tool_name",
  {
    description: "What the tool does",
    inputSchema: z.object({
      param1: z.string().describe("Parameter description"),
    }),
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
    }
  },
  async ({ param1 }) => ({
    content: [{ type: "text", text: `Result: ${param1}` }],
  })
);
```

## Tool Annotations

The MCP protocol supports annotations that provide hints to clients:

```typescript
annotations: {
  title?: string;                    // Display name for UI
  readOnlyHint?: boolean;            // Tool doesn't modify its environment
  destructiveHint?: boolean;          // Performs destructive updates
  idempotentHint?: boolean;            // Same arguments = no additional effect
  openWorldHint?: boolean;            // Domain is open/closed
}
```

### Annotation Mapping from Bonobo Risk Tiers

| Bonobo RiskTier | MCP Annotation | Notes |
|---|---|---|
| `read` | `readOnlyHint: true` | Safe, no side effects |
| `write` | `readOnlyHint: false, destructiveHint: false` | Modifies data |
| `execute` | `readOnlyHint: false, idempotentHint: false` | Runs code/commands |
| `destructive` | `destructiveHint: true` | Potentially destructive |

---

## Resources (Beyond Tools)

MCP supports three capability types beyond tools:

### Resources
Expose read-only data as context (config, schemas, cached data):

```typescript
server.registerResource(
  "bonobo-config",
  "bonobo://config",
  { title: "Bonobo Terminal Config", mimeType: "application/json" },
  async (uri) => ({
    contents: [{ uri: uri.href, text: JSON.stringify(getConfig()) }]
  })
);
```

### Resource Templates
Parameterized resources using RFC 6570 URI templates:

```typescript
server.registerResource(
  "project-file",
  new ResourceTemplate("bonobo://project/{projectId}/file/{path}", {
    list: async () => ({
      resources: getProjectPaths().map(p => ({
        uri: `bonobo://project/${p.id}/file/`,
        name: p.name,
        mimeType: "application/json"
      }))
    })
  }),
  { title: "Project File" },
  async (uri, { projectId, path }) => ({
    contents: [{ uri: uri.href, text: await readProjectFile(projectId, path) }]
  })
);
```

### Prompts
Canned workflows (user-invoked):

```typescript
server.registerPrompt(
  "analyze-project",
  {
    description: "Run a full analysis of a bonobo project",
    argsSchema: z.object({
      projectId: z.string().describe("Project ID to analyze")
    })
  },
  ({ projectId }) => ({
    messages: [{
      role: "user",
      content: {
        type: "text",
        text: `Analyze project ${projectId}: run diagnostics, check memory graph, summarize status.`
      }
    }]
  })
);
```

---

## Output Schema

Tools can define structured output schemas:

```typescript
server.registerTool(
  "list_models",
  {
    description: "List available models",
    inputSchema: z.object({}),
    outputSchema: z.object({
      models: z.array(z.object({
        id: z.string(),
        name: z.string(),
        size: z.number()
      }))
    })
  },
  async () => ({
    content: [{ type: "text", text: JSON.stringify(models) }],
    structuredContent: { models }
  })
);
```

---

## Error Handling

Return errors as tool results with `isError: true`:

```typescript
async ({ path }) => {
  if (!fs.existsSync(path)) {
    return {
      content: [{ type: "text", text: `File not found: ${path}` }],
      isError: true
    };
  }
  // ...
}
```

For displayable user errors, use `UserError` from the SDK:

```typescript
import { UserError } from "@modelcontextprotocol/sdk/server/mcp.js";

throw new UserError("Invalid path: directory expected");
```
