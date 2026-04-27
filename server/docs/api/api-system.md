# System & CLI Tools

Base paths: `/api/system`, `/api/system/cli-tools`

Provides system information, resource monitoring, video model management, and the CLI tool layer.

---

## System

### GET /api/system/distro

Get local Linux distribution info: OS name, version, system details.

**Response** `200 OK`

---

### GET /api/system/whoami

Get the OS username under which the server process runs.

**Response** `200 OK` — `{ username: string }`

---

### GET /api/system/services

Check availability of system services (embedding generation, text summarization).

**Response** `200 OK`

---

### GET /api/system/knowledge-map

Aggregated view of all knowledge sources: vector DB status, ingested document counts.

**Response** `200 OK`

---

### POST /api/system/memory-graph

Build a 3D memory graph visualization from conversation history.

**Response** `200 OK` — graph data for `react-force-graph-3d`

---

### GET /api/system/vram

GPU VRAM and system RAM statistics: usage, available, utilization percentages.

**Response** `200 OK`

---

### GET /api/system/resources

Live system resource metrics: CPU usage, memory, disk I/O, network statistics.

**Response** `200 OK`

---

### GET /api/system/tool-groups

Built-in tool group definitions for the Toolbox UI.

**Response** `200 OK`

---

### GET /api/system/video-model

List available video generation models.

**Response** `200 OK`

---

### PUT /api/system/video-model

Set the active video generation model.

**Request Body:** Video model config object

**Response** `200 OK`

---

### POST /api/system/open-folder

Open a directory in the OS default file manager.

**Request Body**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `path` | string | ✓ | Directory path to open |

**Response** `200 OK`

---

## CLI Tools

The CLI tool layer (`mcp2cli`) exposes shell tools as MCP-compatible tool definitions.

### GET /api/system/cli-tools

Get current CLI tool layer status: refresh state, cache information.

**Response** `200 OK`

---

### POST /api/system/cli-tools/refresh

Force re-scan of all configured sources and update tool definitions.

**Response** `200 OK`

---

### GET /api/system/cli-tools/sources

List all configured `mcp2cli` sources.

**Response** `200 OK`

---

### POST /api/system/cli-tools/sources

Add or update an `mcp2cli` source.

**Request Body:** Source config object (`name`, `type`, `url`/`path`, etc.)

**Response** `201 Created`

---

### DELETE /api/system/cli-tools/sources/:name

Remove an `mcp2cli` source.

**URL Params:** `name`

**Response** `204 No Content`

---

### GET /api/system/cli-tools/suggestions

Get suggested CLI profiles by probing available tools and their configurations.

**Response** `200 OK`

---

### GET /api/system/cli-tools/discover-spec

Auto-discover an OpenAPI spec URL from a base URL by checking common spec locations.

**Query Params**

| Param | Description |
|-------|-------------|
| `baseUrl` | Base URL to probe |

**Response** `200 OK` — `{ specUrl: string | null }`

---

### GET /api/system/cli-tools/access-levels

List all CLI tool profiles and their access levels.

**Response** `200 OK`

---

### PUT /api/system/cli-tools/access-levels/:name

Set the access level for a CLI tool profile.

**URL Params:** `name`

**Request Body:** `{ level: string }`

**Response** `200 OK`
