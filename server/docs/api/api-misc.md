# SSH, Downloads, Screenshots, Benchmarks, VPN Gateway, Bonobo UI & Media

Miscellaneous service endpoints.

---

## SSH

Base path: `/api/ssh`

### GET /api/ssh/connections

List all active SSH connections with metadata: peer info, duration.

**Response** `200 OK`

---

### DELETE /api/ssh/connections/:id

Disconnect an active SSH connection.

**URL Params:** `id`

**Response** `204 No Content`

---

### GET /api/ssh/tunnels

List all active SSH tunnel forwarding sessions.

**Response** `200 OK`

---

### DELETE /api/ssh/tunnels/:id

Close an active SSH tunnel.

**URL Params:** `id`

**Response** `204 No Content`

---

### GET /api/ssh/hosts

List all SSH config hosts parsed from `~/.ssh/config`. Returns aliases, hostnames, ports, users.

**Response** `200 OK`

---

### GET /api/ssh/environment

List SSH hosts with resolved config and reachability status. Tests connectivity to each host.

**Response** `200 OK`

---

### POST /api/ssh/environment/probe

Check if a specific host and port is reachable.

**Request Body**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `host` | string | ✓ | Hostname or IP |
| `port` | number | ✓ | Port to probe |

**Response** `200 OK` — `{ reachable: boolean, latencyMs?: number }`

---

## Downloads

Base path: `/api/downloads`

### POST /api/downloads

Start a new file download from a URL.

**Request Body**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `url` | string | ✓ | URL to download |
| `filename` | string | | Override filename |

**Response** `201 Created` — `{ id: string }`

---

### GET /api/downloads

List all downloads (active and completed) with status, progress, metadata.

**Response** `200 OK`

---

### GET /api/downloads/:id/progress

Real-time download progress. → SSE stream

**URL Params:** `id`

---

### POST /api/downloads/:id/pause

Pause an active download.

**URL Params:** `id`

**Response** `200 OK`

---

### POST /api/downloads/:id/resume

Resume a paused download.

**URL Params:** `id`

**Response** `200 OK`

---

### DELETE /api/downloads/:id

Cancel and delete a specific download.

**URL Params:** `id`

**Response** `204 No Content`

---

### DELETE /api/downloads

Cancel and clear **all** downloads including completed ones.

**Response** `204 No Content`

---

### GET /api/downloads/:id/content

Read the content of a completed download.

**URL Params:** `id`

**Response** `200 OK` — file content

---

## Screenshots

Base path: `/api/screenshots`

### POST /api/screenshots

Save a screenshot as a PNG file. Multipart form upload.

**Request** `multipart/form-data` — `file` (PNG image data)

**Response** `201 Created`

---

### GET /api/screenshots

List all saved screenshots with metadata: timestamp, dimensions, file size.

**Response** `200 OK`

---

### GET /api/screenshots/:id/thumb

Serve a thumbnail-sized version of a screenshot.

**URL Params:** `id`

**Response** `200 OK` — PNG image

---

### GET /api/screenshots/:id/download

Download the full-resolution screenshot PNG.

**URL Params:** `id`

**Response** `200 OK` — PNG binary

---

### DELETE /api/screenshots/:id

Delete a specific screenshot.

**URL Params:** `id`

**Response** `204 No Content`

---

### DELETE /api/screenshots

Delete **all** screenshots from storage.

**Response** `204 No Content`

---

## Benchmarks

Base path: `/api/benchmarks`

### POST /api/benchmarks/run

Run a benchmark test. → SSE stream with results.

**Response** → SSE stream

---

### GET /api/benchmarks/results

List all benchmark result files stored on disk.

**Response** `200 OK`

---

### GET /api/benchmarks/results/:filename

Get a benchmark result as JSON.

**URL Params:** `filename`

**Response** `200 OK`

---

### DELETE /api/benchmarks/results/:filename

Delete a benchmark result file.

**URL Params:** `filename`

**Response** `204 No Content`

---

## VPN Gateway

Base path: `/api/vpn-gateway`

### GET /api/vpn-gateway/proxy

Get current VPN gateway proxy configuration.

**Response** `200 OK`

---

### PUT /api/vpn-gateway/proxy

Update the VPN gateway proxy URL.

**Request Body:** `{ url: string }`

**Response** `200 OK`

---

### POST /api/vpn-gateway/proxy/test

Test connectivity through a proxy URL.

**Request Body:** `{ url: string }`

**Response** `200 OK` — `{ reachable: boolean, latencyMs?: number }`

---

## Bonobo UI

Base path: `/api/bonobo-ui`

### GET /api/bonobo-ui/releases

List recent releases of `bonobo-ui` from the Gitea instance.

**Response** `200 OK`

---

### GET /api/bonobo-ui/releases/:tag

Get metadata for a specific release or `latest`.

**URL Params:** `tag`

**Response** `200 OK`

---

### GET /api/bonobo-ui/asset/:tag/*

Stream a release asset through the server (proxied download).

**URL Params:** `tag`, `*` (asset path)

**Response** `200 OK` — binary stream

---

## Media

Base path: `/api/media`

### GET /api/media/:filename

Serve a file from the user's `~/Downloads` directory. Supports HTTP `Range` requests for video playback.

**URL Params:** `filename`

**Response** `200 OK` — file bytes (partial content `206` for range requests)
