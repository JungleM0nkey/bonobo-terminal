# Bonobo Terminal API

**Base URL:** `http://localhost:3000`  
**Source of truth:** [Postman Collection — Bonobo Terminal API](https://www.postman.com) (ID: `53081379-dba51419-a4c7-4f76-9b8b-5e5849789d9e`)  
**Last validated:** 2026-04-26

---

## Authentication

Most endpoints are **unauthenticated**. The only routes that require a Bearer token are under `/api/profiles/*`.

```
Authorization: Bearer <token>
```

The token is configured server-side. For local development it can be retrieved from `GET /api/llama/config`.

---

## Content Type

All request bodies use `application/json` unless noted (multipart for file uploads).

---

## Streaming (SSE)

Several endpoints return **Server-Sent Events** instead of a single JSON response. These are noted with `→ SSE` in the docs and should be consumed with an `EventSource` or equivalent streaming client.

---

## API Groups

| File | Groups covered | Endpoints |
|------|----------------|-----------|
| [api-health.md](api-health.md) | Health | 1 |
| [api-chat.md](api-chat.md) | Chat, Conversations | 6 |
| [api-models.md](api-models.md) | Models | 18 |
| [api-llama.md](api-llama.md) | Llama, Llama Updates | 32 |
| [api-mcp-toolbox.md](api-mcp-toolbox.md) | MCP, Toolbox | 10 |
| [api-system.md](api-system.md) | System, CLI Tools | 20 |
| [api-projects.md](api-projects.md) | Projects | 20 |
| [api-knowledge.md](api-knowledge.md) | Knowledge | 8 |
| [api-profiles.md](api-profiles.md) | Profiles, Agents | 12 |
| [api-synthetic.md](api-synthetic.md) | Synthetic | 6 |
| [api-misc.md](api-misc.md) | SSH, Downloads, Screenshots, Benchmarks, VPN Gateway, Bonobo UI, Media | 33 |
| [api-deprecated.md](api-deprecated.md) | Deprecated | 3 |

---

## Naming Convention

All doc files in `docs/api/` follow: `api-<group>.md` in lowercase kebab-case.
