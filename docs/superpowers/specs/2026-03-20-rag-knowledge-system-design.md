# RAG Knowledge System — Design Specification

## Goal

Add a document ingestion and retrieval pipeline to bonobo-terminal, enabling users to upload files, export conversations, and have the LLM retrieve that knowledge on demand. Builds on the existing MindBase semantic memory, Ollama embeddings, and memory injection infrastructure.

## Architecture

Extend MindBase as the unified knowledge store. Uploaded documents and chat exports are chunked and stored as MindBase memory entries with structured metadata (`source`, `documentId`, `chunkIndex`, etc.). The existing proactive memory injection (top 5, >0.3 similarity) surfaces document knowledge automatically. A new `search_knowledge` tool gives the LLM explicit on-demand retrieval for deeper queries.

**Tech stack:** Bun + Hono backend, React 19 + Mantine 8 frontend, MindBase (semantic memory), existing Ollama embeddings (via MindBase internal).

**Local document index:** A lightweight SQLite table (`knowledge-index.db`) tracks `documentId → memoryId[]` mappings locally. This decouples listing and deletion from MindBase metadata query capabilities, ensuring correctness regardless of whether MindBase returns custom metadata fields. MindBase remains the vector store; SQLite is only the index.

---

## 1. Document Chunker

**File:** `server/src/services/documentChunker.ts`

### Interface

```typescript
interface DocumentChunk {
  content: string;       // Chunk text with metadata prefix
  sectionTitle: string;  // Nearest markdown header or "intro"
  chunkIndex: number;
  rawLength: number;     // Original text length before prefix
}

interface ChunkOptions {
  maxChunkChars?: number;  // Default: 1000
  overlapChars?: number;   // Default: 150
}

function chunkDocument(text: string, filename: string, options?: ChunkOptions): DocumentChunk[];
```

### Chunking Strategy

1. **Split on markdown headers** — `\n(?=#{1,3}\s)` (H1, H2, H3). Track the current section title from each header.
2. **Paragraph fallback** — Sections exceeding `maxChunkChars` are further split on `\n\n+` paragraph boundaries.
3. **Overlap** — Each chunk (except the first) begins with the last `overlapChars` characters of the previous chunk. This prevents losing context at chunk boundaries.
4. **Metadata prefix** — Each chunk's `content` field starts with `[Source: <filename> | <sectionTitle>]\n\n` so the LLM knows where the knowledge came from when it appears in search results.
5. **Minimum viable chunk** — Chunks shorter than 50 chars after trimming are merged with the next chunk rather than stored independently.
6. **Safety guard** — If `overlapChars >= maxChunkChars`, clamp overlap to `maxChunkChars / 4` to prevent infinite loops.

### Non-markdown files

For plain text (`.txt`, `.log`) and code files (`.ts`, `.py`, etc.):
- No header splitting — go straight to paragraph/line-group splitting
- Code files use `\n\n` or blocks of consecutive blank-line-separated sections
- Metadata prefix uses filename only (no section title): `[Source: <filename>]`

---

## 2. Knowledge Index (Local SQLite)

**File:** `server/src/services/knowledgeIndex.ts`

A lightweight SQLite index that maps documents to their MindBase memory IDs. This removes all dependence on MindBase returning custom metadata fields for listing/deletion operations. Follows the same pattern as `toolResultStore.ts` (bun:sqlite, WAL mode, lazy singleton).

**Database path:** `~/.bonobo-terminal/knowledge-index.db`

### Schema

```sql
CREATE TABLE documents (
  document_id TEXT PRIMARY KEY,
  document_name TEXT NOT NULL,
  source TEXT NOT NULL,           -- "document" | "chat-export"
  chunk_count INTEGER NOT NULL,
  content_hash TEXT,              -- SHA-256 of original content (dedup)
  timestamp INTEGER NOT NULL
);

CREATE TABLE document_chunks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  document_id TEXT NOT NULL REFERENCES documents(document_id),
  memory_id TEXT NOT NULL,        -- MindBase memory ID
  chunk_index INTEGER NOT NULL
);

CREATE INDEX idx_dc_doc ON document_chunks(document_id);
```

### Operations

```typescript
// Record a new document and its chunk→memoryId mappings
function indexDocument(doc: { documentId, documentName, source, chunkCount, contentHash, memoryIds: string[] }): void;

// List all documents with metadata
function listIndexedDocuments(): DocumentSummary[];

// Get all memory IDs for a document (for deletion)
function getChunkMemoryIds(documentId: string): string[];

// Remove a document from the index
function removeDocument(documentId: string): void;

// Check if content already exists (dedup by SHA-256)
function findByContentHash(hash: string): { documentId: string; documentName: string } | null;
```

---

## 3. Knowledge Service

**File:** `server/src/services/knowledgeService.ts`

### Document Ingestion

```typescript
interface IngestResult {
  documentId: string;   // nanoid, groups all chunks
  chunkCount: number;
  filename: string;
}

async function ingestDocument(
  filename: string,
  content: string,
  source: "document" | "chat-export",
  conversationId?: string,
): Promise<IngestResult>;
```

**Flow:**
1. Compute SHA-256 hash of content. Check `knowledgeIndex.findByContentHash(hash)` — if found, return early with `{ documentId: existing.documentId, chunkCount: 0, filename, duplicate: true }`.
2. Generate `documentId` via `crypto.randomUUID()`
3. Call `chunkDocument(content, filename)`
4. Reject if chunk count exceeds 200 (prevents accidental mega-ingestion from huge files)
5. Save chunks to MindBase in parallel batches of 5 (concurrent saves to avoid 5s timeout bottleneck):
   ```json
   {
     "source": "document",
     "documentId": "<uuid>",
     "documentName": "readme.md",
     "chunkIndex": 0,
     "totalChunks": 12,
     "sectionTitle": "Installation",
     "conversationId": null,
     "tags": ["document", "readme.md"],
     "timestamp": "2026-03-20T14:30:00Z"
   }
   ```
6. Collect returned memory IDs from each `memoryService.save()` call
7. Record in local SQLite index: `knowledgeIndex.indexDocument({ documentId, documentName, source, chunkCount, contentHash, memoryIds })`
8. Return `{ documentId, chunkCount, filename, partial: savedCount < totalChunks }`

**Error handling:** If MindBase fails mid-ingestion (e.g., chunk 5 of 12 fails), log the error, save whatever succeeded to the local index, and return with `partial: true`. The response includes both `chunkCount` (saved) and `totalExpected` (total) so the frontend can show a warning.

### Chat Export Ingestion

```typescript
async function ingestChatExport(
  conversationId: string,
  messages: Array<{ role: string; content: string }>,
  lastN?: number,
): Promise<IngestResult>;
```

**Flow:**
1. If `lastN` is provided, take the last N user+assistant exchange pairs
2. Format messages as markdown:
   ```markdown
   ## User
   <message content>

   ## Assistant
   <message content>
   ```
3. Generate a document name: `"Chat export — <date>"`
4. Call `ingestDocument(name, markdown, "chat-export", conversationId)`

### Document Listing

```typescript
interface DocumentSummary {
  documentId: string;
  documentName: string;
  source: "document" | "chat-export";
  chunkCount: number;
  timestamp: string;
}

async function listDocuments(): Promise<DocumentSummary[]>;
```

**Implementation:** Query the local SQLite index (`knowledgeIndex.listIndexedDocuments()`). No MindBase calls needed — the index contains all metadata (name, source, chunk count, timestamp). Fast, complete, and independent of MindBase's listing limitations.

### Memory Listing

```typescript
interface MemorySummary {
  id: string;
  content: string;
  source: string;
  tags: string[];
  timestamp: string;
}

async function listMemories(): Promise<MemorySummary[]>;
```

**Implementation:** Call `memoryService.listRecent(100)`, filter to entries where `metadata.source` is `"auto-extract"`, `"conversation"`, or `"user-request"` (i.e., not documents/chat-exports). Also exclude entries with `tags.includes("session-archive")` to avoid showing large session archive blobs alongside concise auto-extracted facts.

### Deletion

```typescript
async function deleteDocument(documentId: string): Promise<number>;  // returns chunks deleted
async function deleteMemory(id: string): Promise<void>;
```

**deleteDocument:** Look up chunk memory IDs from the local index (`knowledgeIndex.getChunkMemoryIds(documentId)`), call `memoryService.delete(id)` for each in parallel batches of 5, then remove from local index (`knowledgeIndex.removeDocument(documentId)`). Return count of deleted chunks. This is O(1) lookup + O(n) deletes where n is chunk count — no full-scan needed.

---

## 3. Knowledge Routes

**File:** `server/src/routes/knowledge.ts`

### Endpoints

| Method | Path | Purpose | Auth |
|--------|------|---------|------|
| `POST` | `/api/knowledge/ingest` | Upload and ingest a file | Bearer |
| `POST` | `/api/knowledge/ingest-chat` | Export conversation to knowledge | Bearer |
| `GET` | `/api/knowledge/documents` | List ingested documents | Bearer |
| `DELETE` | `/api/knowledge/documents/:documentId` | Delete document and all chunks | Bearer |
| `GET` | `/api/knowledge/memories` | List auto-extracted memories | Bearer |
| `DELETE` | `/api/knowledge/memories/:id` | Delete single memory | Bearer |

### POST /api/knowledge/ingest

**Request:** Multipart FormData with a `file` field.

**Validation:**
- File size: max 512KB (keeps chunk count manageable — 512KB / 1000 chars ≈ 500 chunks max, but realistically ~50-100 chunks for well-structured docs)
- File type: must be a text-based file (check first bytes for UTF-8 validity, reject binary)
- Allowed extensions: `.md`, `.txt`, `.log`, `.ts`, `.tsx`, `.js`, `.jsx`, `.py`, `.go`, `.rs`, `.c`, `.cpp`, `.h`, `.java`, `.rb`, `.sh`, `.bash`, `.zsh`, `.yaml`, `.yml`, `.toml`, `.json`, `.xml`, `.css`, `.html`, `.sql`, `.proto`, `.graphql`, `.vue`, `.svelte`, `.dockerfile`
- Chunk count guard: reject if document would produce >200 chunks (return 400 with message)

**Response:**
```json
{ "documentId": "abc123", "chunkCount": 12, "totalExpected": 12, "filename": "readme.md", "partial": false, "duplicate": false }
```

If `duplicate: true`, the document was already ingested (matched by SHA-256 hash) and `chunkCount` is 0. The frontend should show "Document already in knowledge base" instead of re-ingesting.

### POST /api/knowledge/ingest-chat

**Request:**
```json
{
  "conversationId": "conv-123",
  "messages": [
    { "role": "user", "content": "How do I..." },
    { "role": "assistant", "content": "You can..." }
  ],
  "lastN": 5
}
```

The `messages` field is **required** — the backend does not store conversation message history (only metadata lives in `conversationStore.ts`; full messages are in the frontend's IndexedDB). The frontend must serialize messages from the Zustand store before calling this endpoint.

`lastN` is optional — omit to export all provided messages.

**Response:**
```json
{ "documentId": "def456", "chunkCount": 8, "filename": "Chat export — Mar 20" }
```

### GET /api/knowledge/documents

**Response:**
```json
[
  {
    "documentId": "abc123",
    "documentName": "readme.md",
    "source": "document",
    "chunkCount": 12,
    "timestamp": "2026-03-20T14:30:00Z"
  }
]
```

### DELETE /api/knowledge/documents/:documentId

**Response:**
```json
{ "deleted": 12 }
```

### GET /api/knowledge/memories

**Response:**
```json
[
  {
    "id": "mem-789",
    "content": "[PREFERENCE] I prefer using bun over npm",
    "source": "auto-extract",
    "tags": ["preference", "auto-extracted"],
    "timestamp": "2026-03-20T12:00:00Z"
  }
]
```

### DELETE /api/knowledge/memories/:id

**Response:**
```json
{ "ok": true }
```

---

## 4. search_knowledge Tool

**File:** `server/src/tools/searchKnowledge.ts`

### Tool Definition

```typescript
{
  name: "search_knowledge",
  description: "Search the knowledge base for information from uploaded documents, saved chat exports, and extracted memories. Use when the user references previously uploaded files, asks about saved content, or needs context from past conversations that were exported.",
  parameters: {
    type: "object",
    properties: {
      query: {
        type: "string",
        description: "The search query — describe what information you're looking for"
      },
      limit: {
        type: "integer",
        description: "Maximum number of results to return (default: 10)"
      },
      source: {
        type: "string",
        enum: ["document", "chat-export", "auto-extract"],
        description: "Optional filter: only search specific knowledge sources"
      }
    },
    required: ["query"]
  },
  riskTier: "read"
}
```

### Implementation

1. If `source` filter is provided, overfetch: call `memoryService.search(query, (limit ?? 10) * 3)` then post-filter by `metadata.source` and truncate to `limit`. This compensates for mixed-source results diluting the filtered set.
2. If no filter, call `memoryService.search(query, limit ?? 10)` directly.
3. Format results with attribution:
   ```
   ## Knowledge Search Results

   1. [Source: readme.md | Installation] (relevance: 82%)
      Content of the chunk...

   2. [Source: Chat export — Mar 20] (relevance: 74%)
      Content of the chunk...

   3. [auto-extract] (relevance: 68%)
      [PREFERENCE] I prefer using bun over npm
   ```

### Tool Routing

- Add `search_knowledge` as a **keyword-gated** tool in `toolRouter.ts` (NOT always-on)
- Trigger keywords: `knowledge`, `document`, `uploaded`, `saved`, `knowledge base`, `check my files`, `my documents`, `what I uploaded`, `from the file`
- Rationale: The always-on tool set is already at 14/16 cap. Adding another always-on tool would leave only 1 slot for keyword-triggered groups, causing silent tool drops. Keyword gating is sufficient because the system prompt guidance tells the model about `search_knowledge`, and it will naturally appear in the message when users reference uploaded content.

---

## 5. System Prompt Updates

**File:** `server/src/services/systemPrompt.ts`

Update the memory management guidance section (lines ~115-139) to include:

```
## Knowledge Base

You have access to a knowledge base containing:
- Uploaded documents (markdown, text, code files)
- Saved chat exports from previous conversations
- Auto-extracted facts from conversations

Use `search_knowledge` when:
- The user references an uploaded file or document
- The user asks about content from a previous conversation that was saved
- You need context that may have been stored from earlier sessions
- The user says "check the knowledge base" or "search my documents"

The knowledge base is searched automatically for relevant context on every message,
but `search_knowledge` lets you do targeted deep searches with more results.
```

---

## 6. Frontend — Knowledge Service

**File:** `src/services/knowledgeService.ts`

```typescript
// Upload a file to the knowledge base
async function uploadDocument(file: File): Promise<IngestResult>;

// Export current conversation to knowledge base
// Messages must be provided by the caller (from Zustand store) since the backend doesn't store message history
async function exportChat(conversationId: string, messages: Array<{ role: string; content: string }>, lastN?: number): Promise<IngestResult>;

// List ingested documents
async function fetchDocuments(): Promise<DocumentSummary[]>;

// Delete a document and all its chunks
async function deleteDocument(documentId: string): Promise<void>;

// List auto-extracted memories
async function fetchMemories(): Promise<MemorySummary[]>;

// Delete a single memory
async function deleteMemory(id: string): Promise<void>;
```

All functions use `apiFetch()` for auth header injection.

---

## 7. Frontend — Knowledge Tab

**File:** `src/components/knowledge/KnowledgeView.tsx`
**CSS:** `src/components/knowledge/KnowledgeView.module.css`

### Layout

```
┌─────────────────────────────────────────┐
│ [Upload]  [search input...]   14 docs   │  ← Controls bar
├─────────────────────────────────────────┤
│ [DOCS] [MEMORIES]                       │  ← Section toggle (custom buttons)
├─────────────────────────────────────────┤
│ ● DOC  readme.md         12 chunks  [X] │  ← Document rows
│ ● CHAT Chat — Mar 20      8 chunks  [X] │
│ ● DOC  notes.txt          3 chunks  [X] │
│                                         │
│     (or memory rows when toggled)       │
│ ● [pref]  I prefer bun over npm    [X] │
│ ● [proj]  server runs on port 3000  [X] │
└─────────────────────────────────────────┘
```

### Design Language

Follow established patterns:
- JetBrains Mono monospace throughout
- 2px border-radius on buttons and controls
- `border-bottom: 1px solid var(--mantine-color-default-border)` row dividers
- Custom buttons (not Mantine defaults) matching `.modeBtn` pattern from BenchmarkView
- Status dots (5px circles) for document type indicators
- Delete buttons: `opacity: 0` → `0.6` on row hover → `1` + red on button hover
- 40ms transitions
- Empty state: centered icon + dimmed text

### Lazy Loading

Follows `RightPanel.tsx` pattern:
```typescript
const KnowledgeView = lazy(() =>
  import("../knowledge/KnowledgeView").then((m) => ({ default: m.KnowledgeView }))
);
```

### Tab Registration

Add to `RightPanel.tsx`:
- Import `IconDatabase` from `@tabler/icons-react`
- Add `<Tabs.Tab value="kb">` with label "KB" and `IconDatabase` icon
- The existing "knowledge" tab (Knowledge Map / Memory Graph) keeps its `value="knowledge"` — "KB" is visually distinct in both name and icon (`IconDatabase` vs `IconTopologyStar3`)
- Add `<Tabs.Panel value="kb">` with lazy-loaded `KnowledgeView`
- Add Upload button in the tab-bar action area (visible when `activeTab === "kb"`)

---

## 8. /save-knowledge Slash Command

**File:** `src/services/slashCommands.ts`

### Definition

```typescript
{
  name: "/save-knowledge",
  description: "Save conversation to knowledge base",
  usage: "/save-knowledge [last N]",
}
```

### Execution

```typescript
case "/save-knowledge":
  return handleSaveKnowledgeCommand(args, conversationId);
```

**Handler:**
1. If no active conversation, return error message
2. Parse `args` — if `"last N"`, extract N as integer
3. Extract messages from Zustand store: `useAppStore.getState().conversations.get(conversationId)?.messages`
4. Serialize messages to `{ role, content }` array (strip tool calls, images, etc. — text content only)
5. Call `exportChat(conversationId, messages, lastN?)` via the knowledge service
6. Return `{ systemMessage: "Saved to knowledge base: <name> (N chunks)", toast: true }`

---

## 9. Chat Attachment Integration

**File:** `src/hooks/useFileAttachment.ts`, `src/components/chat/FileAttachmentChip.tsx`

### Behavior Change

When a text file is attached (not an image):
- The `FileAttachmentChip` shows a small toggle: **LLM** | **KB** (Knowledge Base)
- Default: LLM (current behavior — inline as code block)
- KB mode: on send, calls `uploadDocument(file)` instead of inlining
- Shows toast: "Saved <filename> to knowledge base (N chunks)"
- The message is still sent to the LLM but without the file content — instead includes a note: "I just uploaded <filename> to the knowledge base."

### State

Add `knowledgeMode: boolean` to the file attachment state (default: `false`). Toggle resets when file is cleared.

---

## 10. MindBase Metadata Schema

All knowledge entries in MindBase use this metadata structure:

```typescript
interface KnowledgeMetadata {
  // Required for all entries
  source: "document" | "chat-export" | "auto-extract" | "conversation" | "user-request";
  timestamp: string;  // ISO8601
  tags: string[];

  // Document/chat-export specific
  documentId?: string;      // Groups chunks from same document
  documentName?: string;    // Original filename or generated name
  chunkIndex?: number;      // 0-based position within document
  totalChunks?: number;     // Total chunks in the document
  sectionTitle?: string;    // Extracted from nearest markdown header

  // Conversation context
  conversationId?: string;
}
```

**Grouping:** Documents are identified by `documentId`. All chunks from one upload share the same `documentId`. Listing groups by `documentId` and counts chunks per group.

**Backward compatibility:** Existing memories (from `save_memory` tool and auto-extraction) already have `source` and `tags` in their metadata. No migration needed — the new metadata fields are additive.

---

## What Stays Unchanged

- `memoryService.ts` — No changes to the MindBase client
- `memoryExtractor.ts` — Auto-extraction continues as-is
- `orchestrationPrep.ts` — Proactive memory injection (top 5, >0.3) unchanged; document chunks will surface automatically
- `embeddingService.ts` — MindBase handles its own embeddings internally
- `contextManager.ts` — Smart trim unchanged
- `toolResultStore.ts` — FTS5 store unchanged
- `save_memory` / `search_memory` tools — Unchanged

---

## Implementation Order

1. Document chunker (pure function, no dependencies)
2. Knowledge index — SQLite (depends on nothing, follows toolResultStore.ts pattern)
3. Knowledge service (depends on chunker + knowledgeIndex + memoryService)
4. Knowledge routes (depends on knowledge service)
5. search_knowledge tool + tool routing + system prompt update
6. Frontend knowledge service (API client)
7. Knowledge tab UI
8. /save-knowledge slash command
9. Chat attachment KB toggle

Steps 1-5 are backend, 6-9 are frontend. Each step is independently testable.

### Add `/save-knowledge` to SLASH_COMMANDS array

The command definition must be added to both the `SLASH_COMMANDS` array (for `/help` and autocomplete visibility) AND the `executeSlashCommand` switch statement.
