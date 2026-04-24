# Claude Desktop / Claude Code Configuration

## HTTP Transport (Recommended for bonobo)

### Claude Code (Linux)

```json
// ~/.claude/settings.json
{
  "mcpServers": {
    "bonobo": {
      "url": "http://localhost:3000/mcp",
      "headers": {
        "Authorization": "Bearer <token from server/.auth-token>"
      }
    }
  }
}
```

### Claude Desktop (macOS/Windows)

```json
// ~/Library/Application Support/Claude/claude_desktop_config.json (macOS)
// %APPDATA%/Claude/claude_desktop_config.json (Windows)
{
  "mcpServers": {
    "bonobo": {
      "url": "http://localhost:3000/mcp",
      "headers": {
        "Authorization": "Bearer <token from server/.auth-token>"
      }
    }
  }
}
```

---

## Stdio Transport (Alternative)

If you prefer bonobo as a standalone subprocess (requires separate MCP entry point):

```json
{
  "mcpServers": {
    "bonobo": {
      "command": "bun",
      "args": ["run", "src/mcp-entry.ts"],
      "env": {
        "BONOBO_AUTH_TOKEN": "<token>"
      }
    }
  }
}
```

---

## Getting the Auth Token

The token is stored in `server/.auth-token`. Retrieve it:

```bash
cat ~/bonobo-terminal/server/.auth-token
```

Or from the skill file:
```
Token: d5df28daa2e26848d300c84fcfe5a34ce125786f53041efdce114868b8974136
```

---

## Verifying Connectivity

After starting bonobo-terminal and configuring Claude, test the MCP endpoint:

```bash
curl -X POST http://localhost:3000/mcp \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer <token>" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```

You should receive a JSON-RPC response listing available tools.

---

## Troubleshooting

**Claude Desktop/Code can't connect:**
1. Verify bonobo-terminal is running: `curl http://localhost:3000/health`
2. Check token is correct and not expired
3. Ensure port 3000 is not blocked by firewall

**Tools not appearing:**
1. Verify the MCP endpoint returns tools (see curl test above)
2. Check Claude's logs for authentication errors
3. Ensure the Bearer token format is exactly `Bearer <token>` (space required)

**Connection refused:**
1. bonobo-terminal must be running before Claude starts
2. Restart Claude after starting bonobo-terminal
