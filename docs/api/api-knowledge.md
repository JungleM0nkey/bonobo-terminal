# Knowledge Base

Base path: `/api/knowledge`

Manages the vector knowledge base (Qdrant): document ingestion, retrieval, memory management, and service health.

---

## Document Ingestion

### POST /api/knowledge/ingest

Upload and ingest a file into the knowledge base. Supports documents, text, PDFs, etc.

**Request** `multipart/form-data`

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `file` | file | ✓ | Document to ingest |
| `source` | string | | Label for the source |
| `tags` | string[] | | Tags for retrieval filtering |

**Response** `200 OK` — `{ documentId: string, chunks: number }`

---

### POST /api/knowledge/ingest-chat

Export a conversation's messages to the knowledge base.

**Request Body**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `conversationId` | string | ✓ | Conversation to export |

**Response** `200 OK`

---

## Documents

### GET /api/knowledge/documents

List all ingested documents with metadata: source, size, chunk count.

**Response** `200 OK`

---

### GET /api/knowledge/documents/:documentId/content

Get the full content of an ingested document.

**URL Params:** `documentId`

**Response** `200 OK` — document text content

---

### DELETE /api/knowledge/documents/:documentId

Delete a document and all its embedded chunks from the knowledge base.

**URL Params:** `documentId`

**Response** `204 No Content`

---

## Memories

Auto-extracted memories are key facts the system extracts from conversations and stores for long-term recall.

### GET /api/knowledge/memories

List all stored memories.

**Response** `200 OK`

---

### DELETE /api/knowledge/memories/:id

Delete a specific memory.

**URL Params:** `id`

**Response** `204 No Content`

---

## Status

### GET /api/knowledge/status

Check connectivity to Qdrant vector database and embedding service.

**Response** `200 OK`

```json
{
  "qdrant": "connected",
  "embeddings": "available"
}
```
