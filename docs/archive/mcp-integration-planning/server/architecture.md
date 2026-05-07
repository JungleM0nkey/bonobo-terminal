# MCP Server Architecture

## Transport: Streamable HTTP

**Choice:** `WebStandardStreamableHTTPServerTransport`

### Why Streamable HTTP?

| Transport | Pros | Cons |
|-----------|------|------|
| **Stdio** | Zero network overhead, simple | Process lifecycle management, separate entry point |
| **Streamable HTTP** | Coexists on same port as Hono, session support, SSE for notifications | Network overhead (negligible on localhost) |
| **SSE** | Legacy, broad support | Deprecated in MCP v2 |

**For bonobo's localhost architecture:** Streamable HTTP on the same port (3000) is the right choice.

### Key Features
- Single `/mcp` endpoint handles both POST (messages) and GET (SSE streams)
- Session management via `Mcp-Session-Id` header
- SSE for server-to-client notifications (e.g., progress reporting)
- No separate process needed — runs in same event loop as Hono

### Integration with Hono/Bun

The MCP endpoint must intercept requests before Hono handles them:

```typescript
// In server/index.ts fetch handler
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
return app.fetch(req);  // All other requests go to Hono
```

---

## Authentication

**Reuse existing Bearer token auth** from `auth.ts`:

```typescript
const mcpAuthMiddleware = async (req: Request): Promise<Response | null> => {
  const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!validateToken(token)) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json" }
    });
  }
  return null; // Continue to MCP handler
};
```

Clients configure the token:
```json
// Claude Desktop / Claude Code config
{
  "mcpServers": {
    "bonobo": {
      "url": "http://localhost:3000/mcp",
      "headers": {
        "Authorization": "Bearer <token>"
      }
    }
  }
}
```

---

## CORS Requirements

The MCP transport requires specific headers to be exposed:

```
Access-Control-Expose-Headers: Mcp-Session-Id, Mcp-Protocol-Version
Access-Control-Allow-Headers: Content-Type, Authorization, Mcp-Session-Id, Mcp-Protocol-Version
```

---

## Session Management

```typescript
const mcpTransports = new Map<string, WebStandardStreamableHTTPServerTransport>();

// Session initialization
transport.onsessioninitialized = (sessionId) => {
  mcpTransports.set(sessionId, transport);
};

// Session cleanup
transport.onclose = () => {
  if (transport.sessionId) {
    mcpTransports.delete(transport.sessionId);
  }
};
```

---

## Port Configuration

**Same port as Hono app:** YES — MCP endpoint coexists on port 3000.

**Recommended endpoint:** `/mcp` on the same port.

Claude Desktop and Claude Code both support HTTP transport with custom headers, making this the simplest configuration.
