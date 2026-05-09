# MCP & Toolbox

Base paths: `/api/mcp`, `/api/toolbox`, `/api/infrastructure`

Manages Model Context Protocol servers and the Toolbox UI configuration.

---

## MCP Servers

### GET /api/mcp/servers

List all configured MCP servers with status, transport type, and available tools.

**Response** `200 OK`

---

### POST /api/mcp/servers

Connect a new MCP server.

**Request Body**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `name` | string | ✓ | Server identifier |
| `transport` | string | ✓ | `sse` \| `streamable-http` \| `stdio` |
| `url` | string | | Server URL (sse/streamable-http) |
| `command` | string | | Executable command (stdio) |
| `args` | string[] | | Command arguments |
| `env` | object | | Environment variables |
| `cwd` | string | | Working directory |

**Response** `201 Created`

---

### DELETE /api/mcp/servers/:name

Disconnect and remove an MCP server.

**URL Params:** `name`

**Response** `204 No Content`

---

### POST /api/mcp/servers/:name/test

Test connectivity to an MCP server and retrieve its tool list.

**URL Params:** `name`

**Response** `200 OK`

---

## MCP Sources

### GET /api/mcp/sources

Get external MCP sources configuration.

**Response** `200 OK`

---

### PUT /api/mcp/sources

Update external MCP sources configuration.

**Request Body:** MCP sources config object

**Response** `200 OK`

---

## Toolbox Built-in Tools

### GET /api/toolbox/builtin-tools

List all built-in toolbox tools available in the Toolbox UI.

**Response** `200 OK`

---

### PUT /api/toolbox/builtin-tools

Set the list of enabled built-in tools.

**Request Body:** Array of tool identifiers

**Response** `200 OK`

---

## Infrastructure

### GET /api/infrastructure

Get infrastructure server configurations for toolbox integration.

**Response** `200 OK`

---

### PUT /api/infrastructure

Set infrastructure server configurations.

**Request Body:** Infrastructure config object

**Response** `200 OK`
