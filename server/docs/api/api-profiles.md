# Profiles & Agents

Base paths: `/api/profiles`, `/api/agents`

> **Authentication required** — all `/api/profiles/*` endpoints require `Authorization: Bearer <token>`.

---

## Profiles

Profiles store a named configuration snapshot of the terminal environment (model selection, toolbox state, preferences, etc.).

### GET /api/profiles

List all profiles.

**Auth:** Bearer token required  
**Response** `200 OK`

---

### POST /api/profiles

Create a new profile.

**Auth:** Bearer token required

**Request Body**

| Field | Type | Description |
|-------|------|-------------|
| `name` | string | Profile name |
| `description` | string | Description |
| `config` | object | Configuration snapshot |

**Response** `201 Created`

---

### GET /api/profiles/current

Get the currently active profile.

**Auth:** Bearer token required  
**Response** `200 OK`

---

### PUT /api/profiles/current

Set the active profile.

**Auth:** Bearer token required  
**Request Body:** `{ id: string }`

**Response** `200 OK`

---

### GET /api/profiles/:id

Get a specific profile by ID.

**Auth:** Bearer token required  
**URL Params:** `id`

**Response** `200 OK`

---

### PUT /api/profiles/:id

Update a profile.

**Auth:** Bearer token required  
**URL Params:** `id`  
**Request Body:** Partial profile fields

**Response** `200 OK`

---

### DELETE /api/profiles/:id

Delete a profile.

**Auth:** Bearer token required  
**URL Params:** `id`

**Response** `204 No Content`

---

### POST /api/profiles/:id/restore

Restore and apply a profile's configuration as the active state.

**Auth:** Bearer token required  
**URL Params:** `id`

**Response** `200 OK`

---

## Agents

Agents are secondary model endpoints (e.g. Ollama instances) used alongside the primary llama-server.

### GET /api/agents

List all configured agents with current status: model, connection state, availability.

**Response** `200 OK`

---

### GET /api/agents/ollama-models

List available models from an Ollama server.

**Query Params**

| Param | Description |
|-------|-------------|
| `host` | Ollama server host URL |

**Response** `200 OK`

---

### PUT /api/agents/:id

Update an agent's model configuration.

**URL Params:** `id`  
**Request Body:** `{ model: string }`

**Response** `200 OK`

---

### DELETE /api/agents/:id

Reset an agent to its default model configuration.

**URL Params:** `id`

**Response** `200 OK`
