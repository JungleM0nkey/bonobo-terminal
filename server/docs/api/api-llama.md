# Llama Server & Updates

Base paths: `/api/llama`, `/api/llama/updates`

Controls the `ik_llama.cpp` server process: lifecycle management, presets, overrides, speed testing, auto-tuning, and binary updates.

---

## Server Lifecycle

### GET /api/llama/status

Snapshot of current llama-server state: running/stopped, loaded model, active configuration.

**Response** `200 OK`

---

### GET /api/llama/status/stream

Subscribe to real-time server state changes. → SSE stream  
Events fire on: start, stop, model load/unload, config changes.

---

### GET /api/llama/config

Get server configuration including the development auth token. No authentication required.

**Response** `200 OK`

---

### POST /api/llama/start

Start the llama-server with the active or specified preset.

**Response** `200 OK`

---

### POST /api/llama/stop

Gracefully stop the running llama-server.

**Response** `200 OK`

---

### POST /api/llama/restart

Restart the llama-server. Optionally switch preset on restart.

**Response** `200 OK`

---

## Presets

### GET /api/llama/presets

List all available model presets (configuration, startup flags, overrides).

**Response** `200 OK`

---

### POST /api/llama/select

Set the active preset without restarting the server.

**Request Body**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `presetId` | string | ✓ | Preset ID to activate |

**Response** `200 OK`

---

### POST /api/llama/swap

Swap to a different preset. Stops current server if running, starts with new preset.

**Request Body**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `presetId` | string | ✓ | Target preset ID |

**Response** `200 OK`

---

## Overrides

Overrides allow temporary or permanent modification of preset parameters (e.g. `temperature`, `context_size`, `gpu_layers`) without editing the preset itself.

### GET /api/llama/overrides

Get override settings. Optionally filter to a specific preset.

**Query Params**

| Param | Description |
|-------|-------------|
| `presetId` | Filter to a specific preset |

**Response** `200 OK`

---

### PUT /api/llama/overrides/:presetId

Replace all overrides for a preset.

**URL Params:** `presetId`  
**Request Body:** Partial `OverridableFields` object

**Response** `200 OK`

---

### PATCH /api/llama/overrides/:presetId

Merge new override fields with existing ones. Only specified fields are updated.

**URL Params:** `presetId`  
**Request Body:** Partial `OverridableFields` object

**Response** `200 OK`

---

### DELETE /api/llama/overrides/:presetId

Clear all overrides for a preset, restoring preset defaults.

**URL Params:** `presetId`

**Response** `204 No Content`

---

### GET /api/llama/overrides/:presetId/rollback

Check if a rollback snapshot exists for a preset.

**URL Params:** `presetId`

**Response** `200 OK` — snapshot data or `null`

---

### POST /api/llama/overrides/:presetId/rollback

Restore the pre-tuning configuration from a rollback snapshot.

**URL Params:** `presetId`

**Response** `200 OK`

---

### DELETE /api/llama/overrides/:presetId/rollback

Delete the rollback snapshot for a preset.

**URL Params:** `presetId`

**Response** `204 No Content`

---

## Speed Testing

### POST /api/llama/speed-test

Run an inference speed test (tokens/sec) for a preset.

**Request Body**

| Field | Type | Description |
|-------|------|-------------|
| `presetId` | string | Preset to test (defaults to active) |

**Response** `200 OK`

---

### GET /api/llama/speed-tests/latest

Get the most recent speed test result for each preset.

**Response** `200 OK`

---

### GET /api/llama/speed-tests/:presetId

Get full speed test history for a preset.

**URL Params:** `presetId`

**Response** `200 OK`

---

### DELETE /api/llama/speed-tests/:id

Delete a specific speed test record.

**URL Params:** `id`

**Response** `204 No Content`

---

## Auto-Tune

### POST /api/llama/auto-tune

LLM-guided parameter optimization. Runs multiple tests and adjusts parameters to maximize tokens/sec while maintaining quality.

**Request Body**

| Field | Type | Description |
|-------|------|-------------|
| `presetId` | string | Preset to optimize (defaults to active) |
| `remotePresetId` | string | Use a remote/community preset as starting point |

**Response** `200 OK`

---

### GET /api/llama/auto-tune/:presetId

Get auto-tune session history for a preset.

**URL Params:** `presetId`

**Response** `200 OK`

---

## Binary Updates

### GET /api/llama/updates/info

Static information about the installed `ik_llama.cpp` build: repo URL, variant, binary path, build-from-source flag.

**Response** `200 OK`

---

### GET /api/llama/updates/status

Metadata about the installed version: version string, build date, update status.

**Response** `200 OK`

---

### GET /api/llama/updates/check

Check the remote repository for available `ik_llama.cpp` updates. Returns latest version and changelog.

**Response** `200 OK`

---

### POST /api/llama/updates/install

Start installing a new version. → SSE stream with progress.

**Request Body**

| Field | Type | Description |
|-------|------|-------------|
| `tag` | string | Git tag/branch to install (defaults to latest) |

**Response** → SSE stream

---

### GET /api/llama/updates/install/progress

Subscribe to real-time install progress: download %, extraction status, verification. → SSE stream

---

### GET /api/llama/updates/install/status

Poll install progress without SSE. Returns current status, percentage, error info.

**Response** `200 OK`

---

### POST /api/llama/updates/rollback

Roll back to the previously installed `ik_llama.cpp` version.

**Response** `200 OK`

---

### GET /api/llama/updates/builds

List all `ik_llama.cpp` builds on disk including the active one.

**Response** `200 OK`

---

### POST /api/llama/updates/switch

Switch to a different installed build.

**Request Body**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `build` | string | ✓ | Build identifier/version |

**Response** `200 OK`

---

### DELETE /api/llama/updates/builds/:build

Delete a specific build from disk. Cannot delete the currently active build.

**URL Params:** `build`

**Response** `204 No Content`
