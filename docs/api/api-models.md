# Models

Base path: `/api/models`

Manages available models, HuggingFace discovery, downloads, installed model inventory, and HF token configuration.

---

## Model Discovery

### GET /api/models

Proxy to `ik_llama.cpp /v1/models`. Returns models currently loaded/available in the running LLM server.

**Response** `200 OK`

---

### GET /api/models/search

Search HuggingFace for models.

**Query Params**

| Param | Description |
|-------|-------------|
| `q` | Search query string |
| `sort` | Sort field: `downloads`, `likes`, `created` |
| `limit` | Number of results |
| `cursor` | Pagination cursor for next page |

**Response** `200 OK` — array of model metadata objects.

---

### GET /api/models/repo/:owner/:repo

Get information about a HuggingFace repository.

**URL Params**

| Param | Description |
|-------|-------------|
| `owner` | Repository owner username |
| `repo` | Repository name |

**Response** `200 OK`

---

### GET /api/models/repo/:owner/:repo/tree

Get the file tree of a HuggingFace repository.

**URL Params:** `owner`, `repo`

**Query Params**

| Param | Description |
|-------|-------------|
| `rev` | Git revision (branch, tag, or commit SHA) |

**Response** `200 OK`

---

### GET /api/models/inspect

Inspect metadata from a GGUF file (quantization, context length, architecture).

**Query Params**

| Param | Description |
|-------|-------------|
| `repoId` | HuggingFace repository ID, e.g. `lmstudio-community/Meta-Llama-3-8B-Instruct-GGUF` |
| `filename` | GGUF filename to inspect |

**Response** `200 OK`

---

## Downloads

### POST /api/models/download

Start downloading a model from HuggingFace.

**Request Body**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `repoId` | string | ✓ | HuggingFace repository ID |
| `filename` | string | ✓ | File to download |
| `commitSha` | string | | Specific git commit SHA |
| `includeMmproj` | boolean | | Include multimodal projection file if available |

**Response** `200 OK` — `{ bundleId: string }`

---

### GET /api/models/download/:bundleId/progress

Real-time download progress. → SSE stream with bytes downloaded, speed, and ETA.

**URL Params:** `bundleId`

---

### POST /api/models/download/:bundleId/pause

Pause an active model download.

**URL Params:** `bundleId`

**Response** `200 OK`

---

### POST /api/models/download/:bundleId/resume

Resume a paused model download.

**URL Params:** `bundleId`

**Response** `200 OK`

---

### DELETE /api/models/download/:bundleId

Cancel and delete an incomplete download.

**URL Params:** `bundleId`

**Response** `204 No Content`

---

## Installed Models

### GET /api/models/installed

List all locally installed models. Returns metadata: size, quantization, file paths.

**Response** `200 OK`

---

### DELETE /api/models/installed/:owner/:repo/:filename

Delete an installed model from disk.

**URL Params**

| Param | Description |
|-------|-------------|
| `owner` | Model repo owner |
| `repo` | Model repo name |
| `filename` | Model filename |

**Response** `204 No Content`

---

### POST /api/models/scan

Scan the models directory for newly added files. Updates the internal models index.

**Response** `200 OK`

---

## Updates

### GET /api/models/updates

Get cached information about available model updates from HuggingFace.

**Response** `200 OK`

---

### POST /api/models/updates/check

Check for available updates for installed models.

**Query Params**

| Param | Description |
|-------|-------------|
| `force` | Set to `1` to bypass cache |

**Response** `200 OK`

---

## HuggingFace Token

### GET /api/models/hf-token/status

Check if an HF token is configured and valid.

**Response** `200 OK` — `{ configured: boolean, valid: boolean }`

---

### PUT /api/models/hf-token

Set the HuggingFace API token for accessing gated models.

**Request Body**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `token` | string | ✓ | HuggingFace API token |

**Response** `200 OK`

---

### DELETE /api/models/hf-token

Remove the configured HuggingFace API token.

**Response** `204 No Content`
