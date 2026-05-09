# MCP Server Guide

Expose bonobo-terminal's internal tools to Claude Desktop and Claude Code via MCP protocol.

**Status:** Planned — this document describes the target architecture.

---

## Architecture Overview

```
Claude Desktop / Claude Code
    ↓ HTTP + Bearer token
localhost:3000/mcp          ← MCP endpoint on existing Hono/Bun server
    ↓
McpServer (SDK)
    ↓ registers
Bonobo Terminal tools       ← exec_command, read_file, list_projects, etc.
    ↓ executes via
ToolExecutor               ← Existing execution engine with risk tiers
```

**Key insight:** The existing `toolExecutor.ts` and `registerTool()` system become the execution engine for MCP-exposed tools.

---

## Why This Matters

Currently bonobo acts as an MCP **client** (consuming tools from external servers). The server effort exposes bonobo's **own** tools to AI assistants:

| Mode | Direction | Purpose |
|------|-----------|---------|
| **Client** (current) | Bonobo → external MCP servers | Get tools FROM others (crawl4ai, airis) |
| **Server** (planned) | Claude → Bonobo | Let Claude use bonobo's tools |

This enables Claude Code to use bonobo-terminal as a backend for file operations, command execution, project management, etc.

---

## Technology Stack

### Required Packages

```bash
cd server
bun add @modelcontextprotocol/sdk    # Already present
bun add @modelcontextprotocol/hono   # Hono integration with DNS rebinding protection
```

### Package Versions (as of research date)

| Package | Version | Status |
|---------|---------|--------|
| `@modelcontextprotocol/sdk` | 1.29.0 | **Recommended** (v1.x stable) |
| `@modelcontextprotocol/hono` | part of SDK | Official Hono adapter |
| MCP Server v2 | Pre-alpha | Expected Q1 2026 — **avoid for production** |

### What NOT To Use

- **Do NOT use `@hono/openapi`** — generates OpenAPI specs from HTTP routes, irrelevant for internal tools
- **Do NOT use `mcp-openapi` or `openapi-mcp-generator`** — converts OpenAPI specs INTO MCP tools; bonobo's tools bypass HTTP
- **Do NOT use FastMCP** — Python-only, not available for TypeScript/Bun

---

## Quick Links

| Document | Content |
|----------|---------|
| [Architecture](./architecture.md) | Transport choice, auth, CORS |
| [Implementation](./implementation.md) | Integration into existing server, code patterns |
| [Tool Design](./tool-design.md) | Tool registration, resources, prompts, progress reporting |
| [Project Structure](./project-structure.md) | File layout |
| [Claude Configuration](./claude-config.md) | Desktop/Code setup |
