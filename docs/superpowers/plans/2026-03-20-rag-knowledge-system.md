# RAG Knowledge System Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add document ingestion, chat export, and knowledge retrieval to bonobo-terminal using MindBase as the vector store with a local SQLite index for document tracking.

**Architecture:** Documents are chunked (markdown-aware, 1000 char, 150 char overlap) and stored as MindBase memories with structured metadata. A local SQLite index maps documentId → memoryId[] for fast listing and deletion. A keyword-gated `search_knowledge` tool gives the LLM on-demand retrieval. Three user-facing entry points: Knowledge tab upload, `/save-knowledge` slash command, and chat attachment KB toggle.

**Tech Stack:** Bun + Hono, bun:sqlite, React 19 + Mantine 8, existing MindBase/Ollama services

**Spec:** `docs/superpowers/specs/2026-03-20-rag-knowledge-system-design.md`

---

## File Structure

### New files (create)

| File | Responsibility |
|------|---------------|
| `server/src/services/documentChunker.ts` | Pure function: split text into overlapping chunks with metadata prefixes |
| `server/src/services/documentChunker.test.ts` | Tests for chunking logic |
| `server/src/services/knowledgeIndex.ts` | SQLite index: documentId → memoryId[] mappings |
| `server/src/services/knowledgeIndex.test.ts` | Tests for SQLite index operations |
| `server/src/services/knowledgeService.ts` | Orchestrator: ingest, list, delete documents and memories |
| `server/src/services/knowledgeService.test.ts` | Tests for knowledge service (mocked MindBase) |
| `server/src/routes/knowledge.ts` | Hono routes: ingest, list, delete endpoints |
| `server/src/tools/searchKnowledge.ts` | Tool implementation: search_knowledge |
| `src/services/knowledgeService.ts` | Frontend API client for knowledge endpoints |
| `src/components/knowledge/KnowledgeView.tsx` | Knowledge tab UI component |
| `src/components/knowledge/KnowledgeView.module.css` | Styles for Knowledge tab |

### Modified files

| File | Change |
|------|--------|
| `server/src/index.ts:21,139` | Import + mount knowledgeRoutes |
| `server/src/config/toolDefinitions.ts:362` | Add `search_knowledge` tool definition to a new `KNOWLEDGE_TOOLS` export |
| `server/src/services/toolRouter.ts:6-16,47-112` | Import `KNOWLEDGE_TOOLS`, add keyword trigger |
| `server/src/services/systemPrompt.ts:115-139` | Add knowledge base guidance section |
| `src/components/layout/RightPanel.tsx:3,35-39,94-105` | Add KB tab + lazy import + action button |
| `src/services/slashCommands.ts:79-131,159-201` | Add `/save-knowledge` command definition + handler |
| `src/hooks/useFileAttachment.ts` | Add `knowledgeMode` state |
| `src/components/chat/FileAttachmentChip.tsx` | Add LLM/KB toggle for text files |

---

### Task 1: Document Chunker

**Files:**
- Create: `server/src/services/documentChunker.ts`
- Test: `server/src/services/documentChunker.test.ts`

- [ ] **Step 1: Write the failing tests**

```typescript
// server/src/services/documentChunker.test.ts
import { describe, test, expect } from "bun:test";
import { chunkDocument } from "./documentChunker.js";

describe("chunkDocument", () => {
  test("splits markdown on headers", () => {
    const text = "# Intro\nSome text\n\n## Section A\nContent A\n\n## Section B\nContent B";
    const chunks = chunkDocument(text, "test.md");
    expect(chunks.length).toBeGreaterThanOrEqual(2);
    expect(chunks[0].sectionTitle).toBe("Intro");
    expect(chunks[0].content).toContain("[Source: test.md");
  });

  test("adds overlap between chunks", () => {
    // Create text large enough to force splitting
    const longSection = "## Big Section\n" + "A".repeat(1200);
    const chunks = chunkDocument(longSection, "big.md", { maxChunkChars: 500, overlapChars: 100 });
    expect(chunks.length).toBeGreaterThanOrEqual(2);
    // Second chunk should start with tail of first chunk's raw content
    const firstRaw = chunks[0].content.split("\n\n").slice(1).join("\n\n"); // skip prefix
    const secondRaw = chunks[1].content.split("\n\n").slice(1).join("\n\n");
    expect(secondRaw.slice(0, 50)).toContain(firstRaw.slice(-100, -50));
  });

  test("merges tiny chunks (<50 chars) with next", () => {
    const text = "## A\nHi\n\n## B\nReal content here with enough text to be a standalone chunk";
    const chunks = chunkDocument(text, "tiny.md");
    // "Hi" is <50 chars, should be merged
    expect(chunks.some((c) => c.rawLength < 50)).toBe(false);
  });

  test("handles non-markdown files without header splitting", () => {
    const text = "line one\n\nline two\n\nline three";
    const chunks = chunkDocument(text, "notes.txt");
    expect(chunks.length).toBeGreaterThanOrEqual(1);
    expect(chunks[0].content).toContain("[Source: notes.txt]");
    expect(chunks[0].sectionTitle).toBe(""); // no headers
  });

  test("clamps overlap if >= maxChunkChars", () => {
    const text = "## Section\n" + "X".repeat(600);
    // overlap 1000 >= maxChunkChars 500 => clamp to 125 (500/4)
    const chunks = chunkDocument(text, "clamp.md", { maxChunkChars: 500, overlapChars: 1000 });
    expect(chunks.length).toBeGreaterThanOrEqual(1); // should not infinite loop
  });

  test("returns at least one chunk for empty-ish input", () => {
    const chunks = chunkDocument("hello", "small.md");
    expect(chunks.length).toBe(1);
  });

  test("includes metadata prefix with section title", () => {
    const text = "## Installation\nRun npm install";
    const chunks = chunkDocument(text, "readme.md");
    expect(chunks[0].content).toStartWith("[Source: readme.md | Installation]");
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd server && bun test src/services/documentChunker.test.ts`
Expected: FAIL — module not found

- [ ] **Step 3: Implement the document chunker**

```typescript
// server/src/services/documentChunker.ts
export interface DocumentChunk {
  content: string;
  sectionTitle: string;
  chunkIndex: number;
  rawLength: number;
}

export interface ChunkOptions {
  maxChunkChars?: number;
  overlapChars?: number;
}

const DEFAULT_MAX_CHUNK = 1000;
const DEFAULT_OVERLAP = 150;
const MIN_CHUNK_SIZE = 50;

/** Check if filename suggests markdown content. */
function isMarkdown(filename: string): boolean {
  return /\.md$/i.test(filename);
}

/** Extract header text from a markdown header line. */
function extractHeaderTitle(line: string): string {
  const match = line.match(/^#{1,3}\s+(.+)/);
  return match ? match[1].trim() : "";
}

/**
 * Split text into overlapping chunks with source attribution prefixes.
 * Markdown files split on headers first, then paragraphs.
 * Non-markdown files split on paragraphs/blank lines only.
 */
export function chunkDocument(
  text: string,
  filename: string,
  options?: ChunkOptions,
): DocumentChunk[] {
  const maxChunk = options?.maxChunkChars ?? DEFAULT_MAX_CHUNK;
  let overlap = options?.overlapChars ?? DEFAULT_OVERLAP;

  // Safety: clamp overlap
  if (overlap >= maxChunk) {
    overlap = Math.floor(maxChunk / 4);
  }

  const md = isMarkdown(filename);
  const rawSections = md
    ? splitOnHeaders(text)
    : [{ title: "", body: text }];

  // Build raw chunks with paragraph splitting and overlap
  const rawChunks: Array<{ text: string; title: string }> = [];

  for (const section of rawSections) {
    const paragraphs = section.body.split(/\n\n+/).filter((p) => p.trim());
    let current = "";

    for (const para of paragraphs) {
      if (current.length + para.length + 2 > maxChunk && current.length > 0) {
        rawChunks.push({ text: current.trim(), title: section.title });
        // Overlap: carry tail of current into next chunk
        const tail = current.slice(-overlap);
        current = tail + "\n\n" + para;
      } else {
        current += (current ? "\n\n" : "") + para;
      }
    }
    if (current.trim()) {
      rawChunks.push({ text: current.trim(), title: section.title });
    }
  }

  // Merge tiny chunks
  const merged: Array<{ text: string; title: string }> = [];
  for (const chunk of rawChunks) {
    if (chunk.text.length < MIN_CHUNK_SIZE && merged.length > 0) {
      merged[merged.length - 1].text += "\n\n" + chunk.text;
    } else if (chunk.text.length < MIN_CHUNK_SIZE && merged.length === 0) {
      // First chunk is tiny — keep it, it'll get merged with next
      merged.push(chunk);
    } else if (merged.length > 0 && merged[merged.length - 1].text.length < MIN_CHUNK_SIZE) {
      // Previous chunk was tiny — merge into this one
      merged[merged.length - 1].text += "\n\n" + chunk.text;
      merged[merged.length - 1].title = chunk.title || merged[merged.length - 1].title;
    } else {
      merged.push(chunk);
    }
  }

  // Handle edge case: no chunks produced
  if (merged.length === 0) {
    merged.push({ text: text.slice(0, maxChunk), title: "" });
  }

  // Add metadata prefixes
  return merged.map((chunk, i) => {
    const prefix = chunk.title
      ? `[Source: ${filename} | ${chunk.title}]`
      : `[Source: ${filename}]`;
    return {
      content: `${prefix}\n\n${chunk.text}`,
      sectionTitle: chunk.title,
      chunkIndex: i,
      rawLength: chunk.text.length,
    };
  });
}

/** Split markdown text on H1/H2/H3 headers, tracking section titles. */
function splitOnHeaders(text: string): Array<{ title: string; body: string }> {
  const parts = text.split(/\n(?=#{1,3}\s)/);
  const sections: Array<{ title: string; body: string }> = [];

  for (const part of parts) {
    const lines = part.split("\n");
    const firstLine = lines[0];
    const headerTitle = extractHeaderTitle(firstLine);

    if (headerTitle) {
      sections.push({
        title: headerTitle,
        body: lines.slice(1).join("\n").trim(),
      });
    } else {
      // Content before any header
      sections.push({ title: "intro", body: part.trim() });
    }
  }

  return sections.filter((s) => s.body.length > 0);
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd server && bun test src/services/documentChunker.test.ts`
Expected: All 7 tests PASS

- [ ] **Step 5: Commit**

```bash
git add server/src/services/documentChunker.ts server/src/services/documentChunker.test.ts
git commit -m "feat: add document chunker with markdown-aware splitting and overlap"
```

---

### Task 2: Knowledge Index (SQLite)

**Files:**
- Create: `server/src/services/knowledgeIndex.ts`
- Test: `server/src/services/knowledgeIndex.test.ts`

**Reference:** Follow the exact pattern from `server/src/services/toolResultStore.ts` — lazy singleton `Database`, WAL mode, `PRAGMA user_version` migration, `getDb()` initializer.

- [ ] **Step 1: Write the failing tests**

```typescript
// server/src/services/knowledgeIndex.test.ts
import { describe, test, expect, beforeEach } from "bun:test";
import {
  indexDocument,
  listIndexedDocuments,
  getChunkMemoryIds,
  removeDocument,
  findByContentHash,
  closeKnowledgeIndex,
} from "./knowledgeIndex.js";

// Use a test-only DB path
process.env.KNOWLEDGE_INDEX_PATH = "/tmp/test-knowledge-index.db";

beforeEach(() => {
  // Reset DB between tests
  closeKnowledgeIndex();
  try { require("fs").unlinkSync("/tmp/test-knowledge-index.db"); } catch {}
});

describe("knowledgeIndex", () => {
  test("indexDocument stores and retrieves document", () => {
    indexDocument({
      documentId: "doc-1",
      documentName: "readme.md",
      source: "document",
      chunkCount: 3,
      contentHash: "abc123",
      memoryIds: ["mem-a", "mem-b", "mem-c"],
    });

    const docs = listIndexedDocuments();
    expect(docs).toHaveLength(1);
    expect(docs[0].documentId).toBe("doc-1");
    expect(docs[0].documentName).toBe("readme.md");
    expect(docs[0].chunkCount).toBe(3);
  });

  test("getChunkMemoryIds returns correct IDs", () => {
    indexDocument({
      documentId: "doc-2",
      documentName: "test.txt",
      source: "document",
      chunkCount: 2,
      contentHash: "def456",
      memoryIds: ["mem-x", "mem-y"],
    });

    const ids = getChunkMemoryIds("doc-2");
    expect(ids).toEqual(["mem-x", "mem-y"]);
  });

  test("removeDocument clears both tables", () => {
    indexDocument({
      documentId: "doc-3",
      documentName: "temp.md",
      source: "chat-export",
      chunkCount: 1,
      contentHash: "ghi789",
      memoryIds: ["mem-z"],
    });

    removeDocument("doc-3");
    expect(listIndexedDocuments()).toHaveLength(0);
    expect(getChunkMemoryIds("doc-3")).toEqual([]);
  });

  test("findByContentHash detects duplicates", () => {
    indexDocument({
      documentId: "doc-4",
      documentName: "dupe.md",
      source: "document",
      chunkCount: 5,
      contentHash: "hash-same",
      memoryIds: ["m1", "m2", "m3", "m4", "m5"],
    });

    const found = findByContentHash("hash-same");
    expect(found).not.toBeNull();
    expect(found!.documentId).toBe("doc-4");

    expect(findByContentHash("hash-different")).toBeNull();
  });

  test("getChunkMemoryIds returns empty for unknown doc", () => {
    expect(getChunkMemoryIds("nonexistent")).toEqual([]);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd server && bun test src/services/knowledgeIndex.test.ts`
Expected: FAIL — module not found

- [ ] **Step 3: Implement the knowledge index**

```typescript
// server/src/services/knowledgeIndex.ts
import { Database } from "bun:sqlite";
import { join, dirname } from "path";

const DB_PATH = process.env.KNOWLEDGE_INDEX_PATH
  ?? join(process.env.HOME ?? "/tmp", ".bonobo-terminal", "knowledge-index.db");

export interface DocumentSummary {
  documentId: string;
  documentName: string;
  source: string;
  chunkCount: number;
  timestamp: string;
}

let db: Database | null = null;

function getDb(): Database {
  if (db) return db;

  const dir = dirname(DB_PATH);
  try { Bun.spawnSync({ cmd: ["mkdir", "-p", dir] }); } catch {}

  db = new Database(DB_PATH);
  db.run("PRAGMA journal_mode=WAL");
  db.run("PRAGMA synchronous=NORMAL");

  const version = db.query("PRAGMA user_version").get() as { user_version: number };

  if (version.user_version < 1) {
    db.run(`
      CREATE TABLE IF NOT EXISTS documents (
        document_id TEXT PRIMARY KEY,
        document_name TEXT NOT NULL,
        source TEXT NOT NULL,
        chunk_count INTEGER NOT NULL,
        content_hash TEXT,
        timestamp INTEGER NOT NULL
      )
    `);
    db.run(`
      CREATE TABLE IF NOT EXISTS document_chunks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        document_id TEXT NOT NULL,
        memory_id TEXT NOT NULL,
        chunk_index INTEGER NOT NULL
      )
    `);
    db.run("CREATE INDEX IF NOT EXISTS idx_dc_doc ON document_chunks(document_id)");
    db.run("PRAGMA user_version = 1");
  }

  return db;
}

export function closeKnowledgeIndex(): void {
  if (db) { db.close(); db = null; }
}

export function indexDocument(doc: {
  documentId: string;
  documentName: string;
  source: string;
  chunkCount: number;
  contentHash: string;
  memoryIds: string[];
}): void {
  const database = getDb();
  const tx = database.transaction(() => {
    database.run(
      "INSERT INTO documents (document_id, document_name, source, chunk_count, content_hash, timestamp) VALUES (?, ?, ?, ?, ?, ?)",
      [doc.documentId, doc.documentName, doc.source, doc.chunkCount, doc.contentHash, Date.now()],
    );
    const insert = database.prepare(
      "INSERT INTO document_chunks (document_id, memory_id, chunk_index) VALUES (?, ?, ?)",
    );
    for (let i = 0; i < doc.memoryIds.length; i++) {
      insert.run(doc.documentId, doc.memoryIds[i], i);
    }
  });
  tx();
}

export function listIndexedDocuments(): DocumentSummary[] {
  const database = getDb();
  const rows = database.query(
    "SELECT document_id, document_name, source, chunk_count, timestamp FROM documents ORDER BY timestamp DESC",
  ).all() as Array<{ document_id: string; document_name: string; source: string; chunk_count: number; timestamp: number }>;

  return rows.map((r) => ({
    documentId: r.document_id,
    documentName: r.document_name,
    source: r.source,
    chunkCount: r.chunk_count,
    timestamp: new Date(r.timestamp).toISOString(),
  }));
}

export function getChunkMemoryIds(documentId: string): string[] {
  const database = getDb();
  const rows = database.query(
    "SELECT memory_id FROM document_chunks WHERE document_id = ? ORDER BY chunk_index",
  ).all(documentId) as Array<{ memory_id: string }>;
  return rows.map((r) => r.memory_id);
}

export function removeDocument(documentId: string): void {
  const database = getDb();
  const tx = database.transaction(() => {
    database.run("DELETE FROM document_chunks WHERE document_id = ?", [documentId]);
    database.run("DELETE FROM documents WHERE document_id = ?", [documentId]);
  });
  tx();
}

export function findByContentHash(hash: string): { documentId: string; documentName: string } | null {
  const database = getDb();
  const row = database.query(
    "SELECT document_id, document_name FROM documents WHERE content_hash = ? LIMIT 1",
  ).get(hash) as { document_id: string; document_name: string } | null;
  return row ? { documentId: row.document_id, documentName: row.document_name } : null;
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `cd server && bun test src/services/knowledgeIndex.test.ts`
Expected: All 5 tests PASS

- [ ] **Step 5: Commit**

```bash
git add server/src/services/knowledgeIndex.ts server/src/services/knowledgeIndex.test.ts
git commit -m "feat: add knowledge index SQLite store for document tracking"
```

---

### Task 3: Knowledge Service

**Files:**
- Create: `server/src/services/knowledgeService.ts`
- Test: `server/src/services/knowledgeService.test.ts`

**Dependencies:** `documentChunker.ts`, `knowledgeIndex.ts`, `memoryService.ts` (mocked in tests)

- [ ] **Step 1: Write the failing tests**

```typescript
// server/src/services/knowledgeService.test.ts
import { describe, test, expect, beforeEach, mock } from "bun:test";

// Mock memoryService before importing knowledgeService
const mockSave = mock(() => Promise.resolve("mock-mem-id"));
const mockDelete = mock(() => Promise.resolve());
const mockListRecent = mock(() => Promise.resolve([]));

mock.module("./memoryService.js", () => ({
  memoryService: {
    save: mockSave,
    delete: mockDelete,
    listRecent: mockListRecent,
  },
}));

// Use test DB
process.env.KNOWLEDGE_INDEX_PATH = "/tmp/test-ks-index.db";

import { ingestDocument, ingestChatExport, listDocuments, deleteDocument, listMemories } from "./knowledgeService.js";
import { closeKnowledgeIndex } from "./knowledgeIndex.js";

beforeEach(() => {
  mockSave.mockClear();
  mockDelete.mockClear();
  mockListRecent.mockClear();
  closeKnowledgeIndex();
  try { require("fs").unlinkSync("/tmp/test-ks-index.db"); } catch {}
});

describe("knowledgeService", () => {
  test("ingestDocument chunks and saves to MindBase + index", async () => {
    const result = await ingestDocument("test.md", "## Section\nSome content here for testing purposes that is long enough", "document");
    expect(result.documentId).toBeTruthy();
    expect(result.chunkCount).toBeGreaterThanOrEqual(1);
    expect(result.filename).toBe("test.md");
    expect(mockSave).toHaveBeenCalled();
  });

  test("ingestDocument detects duplicates by content hash", async () => {
    const content = "## Section\nDuplicate content";
    await ingestDocument("first.md", content, "document");
    const result = await ingestDocument("second.md", content, "document");
    expect(result.duplicate).toBe(true);
    expect(result.chunkCount).toBe(0);
  });

  test("ingestDocument rejects >200 chunks", async () => {
    // Each single char won't produce 200 chunks, but a very long doc might
    // We test the guard by creating content that would produce many chunks
    const longContent = Array.from({ length: 250 }, (_, i) => `## Section ${i}\nContent for section ${i}`).join("\n\n");
    await expect(ingestDocument("huge.md", longContent, "document")).rejects.toThrow(/too many chunks/i);
  });

  test("ingestChatExport formats messages as markdown", async () => {
    const messages = [
      { role: "user", content: "What is bun?" },
      { role: "assistant", content: "Bun is a JavaScript runtime." },
    ];
    const result = await ingestChatExport("conv-1", messages);
    expect(result.filename).toContain("Chat export");
    expect(result.chunkCount).toBeGreaterThanOrEqual(1);
  });

  test("listDocuments returns indexed documents", async () => {
    await ingestDocument("a.md", "## A\nContent A here", "document");
    await ingestDocument("b.txt", "Content B here for testing", "document");
    const docs = listDocuments();
    expect(docs.length).toBe(2);
  });

  test("deleteDocument removes from MindBase and index", async () => {
    const result = await ingestDocument("delete-me.md", "## Del\nSome content to delete", "document");
    const deleted = await deleteDocument(result.documentId);
    expect(deleted).toBeGreaterThanOrEqual(1);
    expect(mockDelete).toHaveBeenCalled();
    expect(listDocuments().length).toBe(0);
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `cd server && bun test src/services/knowledgeService.test.ts`
Expected: FAIL — module not found

- [ ] **Step 3: Implement the knowledge service**

```typescript
// server/src/services/knowledgeService.ts
import { createLogger } from "../utils/logger.js";
import { memoryService } from "./memoryService.js";
import { chunkDocument } from "./documentChunker.js";
import {
  indexDocument as indexInDb,
  listIndexedDocuments,
  getChunkMemoryIds,
  removeDocument,
  findByContentHash,
} from "./knowledgeIndex.js";

const log = createLogger("knowledge");

const MAX_CHUNKS = 200;
const BATCH_SIZE = 5;

export interface IngestResult {
  documentId: string;
  chunkCount: number;
  totalExpected: number;
  filename: string;
  partial: boolean;
  duplicate: boolean;
}

/** SHA-256 hash of content string. */
async function hashContent(content: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(content);
  const hashBuffer = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Run promises in batches of `size`. */
async function batchRun<T>(items: Array<() => Promise<T>>, size: number): Promise<T[]> {
  const results: T[] = [];
  for (let i = 0; i < items.length; i += size) {
    const batch = items.slice(i, i + size);
    const batchResults = await Promise.allSettled(batch.map((fn) => fn()));
    for (const r of batchResults) {
      if (r.status === "fulfilled") results.push(r.value);
    }
  }
  return results;
}

export async function ingestDocument(
  filename: string,
  content: string,
  source: "document" | "chat-export",
  conversationId?: string,
): Promise<IngestResult> {
  // Dedup check
  const contentHash = await hashContent(content);
  const existing = findByContentHash(contentHash);
  if (existing) {
    return {
      documentId: existing.documentId,
      chunkCount: 0,
      totalExpected: 0,
      filename,
      partial: false,
      duplicate: true,
    };
  }

  // Chunk
  const chunks = chunkDocument(content, filename);
  if (chunks.length > MAX_CHUNKS) {
    throw new Error(`Document would produce ${chunks.length} chunks — too many chunks (max ${MAX_CHUNKS})`);
  }

  const documentId = crypto.randomUUID();
  const timestamp = new Date().toISOString();

  // Save to MindBase in parallel batches
  const saveOps = chunks.map((chunk, i) => () =>
    memoryService.save({
      content: chunk.content,
      metadata: {
        source,
        conversationId,
        tags: [source, filename],
        timestamp,
        // Extra metadata fields — MindBase may or may not store them,
        // but the local index is the source of truth for listing/deletion.
        documentId,
        documentName: filename,
        chunkIndex: i,
        totalChunks: chunks.length,
        sectionTitle: chunk.sectionTitle,
      } as Record<string, unknown> as typeof memoryService extends { save(e: infer E): unknown } ? E extends { metadata?: infer M } ? M : never : never,
    }),
  );

  const memoryIds = await batchRun(saveOps, BATCH_SIZE);

  // Record in local index
  indexInDb({
    documentId,
    documentName: filename,
    source,
    chunkCount: memoryIds.length,
    contentHash,
    memoryIds,
  });

  const partial = memoryIds.length < chunks.length;
  if (partial) {
    log.warn(`Partial ingest for ${filename}: ${memoryIds.length}/${chunks.length} chunks saved`);
  }

  log.info(`Ingested ${filename}: ${memoryIds.length} chunks, docId=${documentId}`);

  return {
    documentId,
    chunkCount: memoryIds.length,
    totalExpected: chunks.length,
    filename,
    partial,
    duplicate: false,
  };
}

export async function ingestChatExport(
  conversationId: string,
  messages: Array<{ role: string; content: string }>,
  lastN?: number,
): Promise<IngestResult> {
  let msgs = messages;
  if (lastN && lastN > 0) {
    // Take last N exchange pairs (user + assistant)
    const pairs: Array<{ role: string; content: string }>[] = [];
    let currentPair: Array<{ role: string; content: string }> = [];
    for (const m of messages) {
      currentPair.push(m);
      if (m.role === "assistant") {
        pairs.push(currentPair);
        currentPair = [];
      }
    }
    if (currentPair.length > 0) pairs.push(currentPair);
    msgs = pairs.slice(-lastN).flat();
  }

  // Format as markdown
  const markdown = msgs
    .map((m) => `## ${m.role === "user" ? "User" : "Assistant"}\n\n${m.content}`)
    .join("\n\n");

  const date = new Date().toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const docName = `Chat export — ${date}`;

  return ingestDocument(docName, markdown, "chat-export", conversationId);
}

export function listDocuments() {
  return listIndexedDocuments();
}

export async function deleteDocument(documentId: string): Promise<number> {
  const memoryIds = getChunkMemoryIds(documentId);
  if (memoryIds.length === 0) return 0;

  // Delete from MindBase in parallel batches
  const deleteOps = memoryIds.map((id) => () => memoryService.delete(id));
  await batchRun(deleteOps, BATCH_SIZE);

  // Remove from local index
  removeDocument(documentId);

  log.info(`Deleted document ${documentId}: ${memoryIds.length} chunks`);
  return memoryIds.length;
}

const MEMORY_SOURCES = new Set(["auto-extract", "conversation", "user-request"]);

export async function listMemories() {
  const entries = await memoryService.listRecent(100);
  return entries
    .filter((e) => {
      const source = e.metadata?.source;
      if (!source || !MEMORY_SOURCES.has(source)) return false;
      const tags = e.metadata?.tags as string[] | undefined;
      if (tags?.includes("session-archive")) return false;
      return true;
    })
    .map((e) => ({
      id: e.id ?? "",
      content: e.content,
      source: e.metadata?.source ?? "unknown",
      tags: (e.metadata?.tags as string[]) ?? [],
      timestamp: e.metadata?.timestamp ?? "",
    }));
}

export async function deleteMemory(id: string): Promise<void> {
  await memoryService.delete(id);
}
```

**PREREQUISITE — Fix memoryService.save() metadata passthrough:**

Before this task, `memoryService.save()` must be updated to spread all metadata fields rather than picking only 4 known fields. In `server/src/services/memoryService.ts`, change the `save()` method body construction (lines 48-56) from:

```typescript
const body = {
  content: entry.content,
  metadata: {
    source: entry.metadata?.source ?? "conversation",
    conversationId: entry.metadata?.conversationId,
    tags: entry.metadata?.tags ?? [],
    timestamp: entry.metadata?.timestamp ?? new Date().toISOString(),
  },
};
```

To:

```typescript
const body = {
  content: entry.content,
  metadata: {
    source: "conversation",
    tags: [] as string[],
    timestamp: new Date().toISOString(),
    ...entry.metadata, // Spread all fields — MindBase stores arbitrary JSON metadata
  },
};
```

This ensures extra fields like `documentId`, `documentName`, `chunkIndex`, `totalChunks`, `sectionTitle` are sent to MindBase, enabling the `search_knowledge` tool's source-filtering and attribution formatting to work.

Also widen the `MemoryEntry.metadata` type to accept additional fields:

```typescript
export interface MemoryEntry {
  id?: string;
  content: string;
  metadata?: {
    source?: string;
    conversationId?: string;
    tags?: string[];
    timestamp?: string;
    [key: string]: unknown; // Allow extra fields for knowledge system
  };
}
```

- [ ] **Step 4: Apply memoryService.ts metadata fix**

Edit `server/src/services/memoryService.ts` as described above. Verify existing tests still pass:

Run: `cd server && bun test`
Expected: All existing tests pass (the spread is backward-compatible — existing callers only pass the 4 known fields)

- [ ] **Step 5: Run tests to verify they pass**

Run: `cd server && bun test src/services/knowledgeService.test.ts`
Expected: All 6 tests PASS

- [ ] **Step 6: Commit**

```bash
git add server/src/services/knowledgeService.ts server/src/services/knowledgeService.test.ts
git commit -m "feat: add knowledge service with ingestion, listing, and deletion"
```

---

### Task 4: Knowledge Routes

**Files:**
- Create: `server/src/routes/knowledge.ts`
- Modify: `server/src/index.ts:21,139`

**Reference:** Follow `server/src/routes/benchmarks.ts` pattern — Hono instance, route handlers, export.

- [ ] **Step 1: Implement the knowledge routes**

```typescript
// server/src/routes/knowledge.ts
import { Hono } from "hono";
import { createLogger } from "../utils/logger.js";
import {
  ingestDocument,
  ingestChatExport,
  listDocuments,
  deleteDocument,
  listMemories,
  deleteMemory,
} from "../services/knowledgeService.js";

const log = createLogger("knowledge-routes");

const MAX_FILE_SIZE = 512 * 1024; // 512KB

const ALLOWED_EXTENSIONS = new Set([
  ".md", ".txt", ".log",
  ".ts", ".tsx", ".js", ".jsx",
  ".py", ".go", ".rs", ".c", ".cpp", ".h", ".java", ".rb",
  ".sh", ".bash", ".zsh",
  ".yaml", ".yml", ".toml", ".json", ".xml",
  ".css", ".html", ".sql",
  ".proto", ".graphql", ".vue", ".svelte",
  ".dockerfile",
]);

function getExtension(filename: string): string {
  const dot = filename.lastIndexOf(".");
  if (dot === -1) return "";
  return filename.slice(dot).toLowerCase();
}

const knowledgeRoutes = new Hono();

// POST /knowledge/ingest — upload and ingest a file
knowledgeRoutes.post("/knowledge/ingest", async (c) => {
  const body = await c.req.parseBody();
  const file = body.file;

  if (!file || !(file instanceof File)) {
    return c.json({ error: "No file provided" }, 400);
  }

  if (file.size > MAX_FILE_SIZE) {
    return c.json({ error: `File too large (max ${MAX_FILE_SIZE / 1024}KB)` }, 400);
  }

  const ext = getExtension(file.name);
  if (!ALLOWED_EXTENSIONS.has(ext) && ext !== "") {
    return c.json({ error: `Unsupported file type: ${ext}` }, 400);
  }

  let content: string;
  try {
    content = await file.text();
  } catch {
    return c.json({ error: "Could not read file as text" }, 400);
  }

  try {
    const result = await ingestDocument(file.name, content, "document");
    return c.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    log.error(`Ingest failed: ${msg}`);
    return c.json({ error: msg }, 400);
  }
});

// POST /knowledge/ingest-chat — export conversation to knowledge base
knowledgeRoutes.post("/knowledge/ingest-chat", async (c) => {
  let body: { conversationId?: string; messages?: Array<{ role: string; content: string }>; lastN?: number };
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  if (!body.conversationId) {
    return c.json({ error: "conversationId is required" }, 400);
  }
  if (!body.messages || !Array.isArray(body.messages) || body.messages.length === 0) {
    return c.json({ error: "messages array is required and must not be empty" }, 400);
  }

  try {
    const result = await ingestChatExport(body.conversationId, body.messages, body.lastN);
    return c.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    log.error(`Chat export failed: ${msg}`);
    return c.json({ error: msg }, 400);
  }
});

// GET /knowledge/documents — list ingested documents
knowledgeRoutes.get("/knowledge/documents", (c) => {
  return c.json(listDocuments());
});

// DELETE /knowledge/documents/:documentId — delete document and all chunks
knowledgeRoutes.delete("/knowledge/documents/:documentId", async (c) => {
  const documentId = c.req.param("documentId");
  try {
    const deleted = await deleteDocument(documentId);
    return c.json({ deleted });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return c.json({ error: msg }, 500);
  }
});

// GET /knowledge/memories — list auto-extracted memories
knowledgeRoutes.get("/knowledge/memories", async (c) => {
  const memories = await listMemories();
  return c.json(memories);
});

// DELETE /knowledge/memories/:id — delete single memory
knowledgeRoutes.delete("/knowledge/memories/:id", async (c) => {
  const id = c.req.param("id");
  try {
    await deleteMemory(id);
    return c.json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return c.json({ error: msg }, 500);
  }
});

export { knowledgeRoutes };
```

- [ ] **Step 2: Mount routes in server/src/index.ts**

Add import at line ~21 (after `benchmarkRoutes`):
```typescript
import { knowledgeRoutes } from "./routes/knowledge.js";
```

Add route mount at line ~139 (after `benchmarkRoutes`):
```typescript
app.route("/api", knowledgeRoutes);
```

Add `closeKnowledgeIndex()` to the server shutdown handler (after `closeToolResultStore()` around line 260):
```typescript
import { closeKnowledgeIndex } from "./services/knowledgeIndex.js";
// In the shutdown function:
closeKnowledgeIndex();
```

- [ ] **Step 3: Verify server compiles**

Run: `cd server && bun run typecheck`
Expected: No errors

- [ ] **Step 4: Commit**

```bash
git add server/src/routes/knowledge.ts server/src/index.ts
git commit -m "feat: add knowledge API routes (ingest, list, delete)"
```

---

### Task 5: search_knowledge Tool + Tool Routing + System Prompt

**Files:**
- Create: `server/src/tools/searchKnowledge.ts`
- Modify: `server/src/config/toolDefinitions.ts:362`
- Modify: `server/src/services/toolRouter.ts:6-16,47-112`
- Modify: `server/src/services/systemPrompt.ts:115-139`

**Reference:** Follow `server/src/tools/searchMemory.ts` pattern for tool implementation. Follow `toolDefinitions.ts` MEMORY_TOOLS pattern for definition. Follow `toolRouter.ts` TOOL_TRIGGERS pattern for keyword gating.

- [ ] **Step 1: Add tool definition to toolDefinitions.ts**

At the end of the file (after the last tool group export), add:

```typescript
export const KNOWLEDGE_TOOLS: ToolDefinition[] = [
  {
    name: "search_knowledge",
    description:
      "Search the knowledge base for information from uploaded documents, saved chat exports, and extracted memories. Use when the user references previously uploaded files, asks about saved content, or needs context from past conversations that were exported.",
    parameters: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "The search query — describe what information you're looking for",
        },
        limit: {
          type: "integer",
          description: "Max results (default: 10)",
        },
        source: {
          type: "string",
          enum: ["document", "chat-export", "auto-extract"],
          description: "Optional: only search specific knowledge sources",
        },
      },
      required: ["query"],
    },
    riskTier: "read",
  },
];
```

- [ ] **Step 2: Add keyword trigger in toolRouter.ts**

Import `KNOWLEDGE_TOOLS` alongside other imports (line ~6-16):
```typescript
import {
  CORE_TOOL_DEFINITIONS,
  CODE_SEARCH_TOOLS,
  MEMORY_TOOLS,
  WEB_TOOLS,
  DOWNLOAD_TOOLS,
  BROWSER_TOOLS,
  SSH_TOOLS,
  SYSTEM_INFO_TOOLS,
  LLAMA_UPDATE_TOOLS,
  KNOWLEDGE_TOOLS,
} from "../config/toolDefinitions.js";
```

Add to re-exports:
```typescript
export {
  // ... existing exports ...
  KNOWLEDGE_TOOLS,
} from "../config/toolDefinitions.js";
```

Add to `TOOL_TRIGGERS` array (after the `llama-update` entry, around line ~111):
```typescript
  {
    label: "knowledge",
    pattern:
      /knowledge|document|uploaded|saved|knowledge base|check my files|my documents|what I uploaded|from the file|from my notes/i,
    tools: KNOWLEDGE_TOOLS,
  },
```

- [ ] **Step 3: Implement the search_knowledge tool**

```typescript
// server/src/tools/searchKnowledge.ts
import { registerTool } from "../services/toolExecutor.js";
import { memoryService } from "../services/memoryService.js";

registerTool("search_knowledge", async (args, _context) => {
  const query = String(args.query ?? "");
  if (!query) {
    return "Error: no query provided";
  }

  const requestedLimit = args.limit ? Number(args.limit) : 10;
  const sourceFilter = args.source ? String(args.source) : null;

  // Overfetch when filtering by source to compensate for mixed results
  const fetchLimit = sourceFilter ? requestedLimit * 3 : requestedLimit;

  const results = await memoryService.search(query, fetchLimit);

  let filtered = results;
  if (sourceFilter) {
    filtered = results.filter((r) => {
      const source = r.metadata?.source as string | undefined;
      return source === sourceFilter;
    });
    filtered = filtered.slice(0, requestedLimit);
  }

  if (filtered.length === 0) {
    return "No matching knowledge found.";
  }

  const formatted = filtered
    .map((r, i) => {
      const parts: string[] = [];

      // Attribution header
      const docName = r.metadata?.documentName as string | undefined;
      const section = r.metadata?.sectionTitle as string | undefined;
      const source = r.metadata?.source as string | undefined;

      const relevance = r.score !== undefined && r.score > 0
        ? ` (relevance: ${(r.score * 100).toFixed(0)}%)`
        : "";

      if (docName && section) {
        parts.push(`${i + 1}. [Source: ${docName} | ${section}]${relevance}`);
      } else if (docName) {
        parts.push(`${i + 1}. [Source: ${docName}]${relevance}`);
      } else if (source) {
        parts.push(`${i + 1}. [${source}]${relevance}`);
      } else {
        parts.push(`${i + 1}.${relevance}`);
      }

      parts.push(`   ${r.content}`);
      return parts.join("\n");
    })
    .join("\n\n");

  return `## Knowledge Search Results\n\n${formatted}`;
});
```

- [ ] **Step 4: Update system prompt with knowledge base guidance**

In `server/src/services/systemPrompt.ts`, after the memory management section (line ~139, after the closing backtick of the examples), add:

```typescript
// After the existing memory examples, add knowledge base section:

## Knowledge Base

You have access to a knowledge base containing uploaded documents, saved chat exports, and auto-extracted facts.

Use \`search_knowledge\` when:
- The user references an uploaded file or document
- The user asks about content from a previous conversation that was saved
- You need context that may have been stored from earlier sessions
- The user says "check the knowledge base" or "search my documents"

The knowledge base is searched automatically for relevant context on every message, but \`search_knowledge\` lets you do targeted deep searches with more results.
```

- [ ] **Step 5: Register tool in tools/index.ts**

Add import to `server/src/tools/index.ts` (after the last existing tool import):
```typescript
import "./searchKnowledge.js";
```

- [ ] **Step 6: Verify server compiles and tests pass**

Run: `cd server && bun run typecheck && bun test`
Expected: No type errors, all tests pass

- [ ] **Step 7: Commit**

```bash
git add server/src/tools/searchKnowledge.ts server/src/tools/index.ts server/src/config/toolDefinitions.ts server/src/services/toolRouter.ts server/src/services/systemPrompt.ts
git commit -m "feat: add search_knowledge tool with keyword-gated routing and prompt guidance"
```

---

### Task 6: Frontend Knowledge Service

**Files:**
- Create: `src/services/knowledgeService.ts`

**Reference:** Follow `src/services/screenshotService.ts` pattern — pure async functions using `apiFetch()`.

- [ ] **Step 1: Implement the frontend service**

```typescript
// src/services/knowledgeService.ts
import { apiFetch } from "./api";

export interface IngestResult {
  documentId: string;
  chunkCount: number;
  totalExpected: number;
  filename: string;
  partial: boolean;
  duplicate: boolean;
}

export interface DocumentSummary {
  documentId: string;
  documentName: string;
  source: string;
  chunkCount: number;
  timestamp: string;
}

export interface MemorySummary {
  id: string;
  content: string;
  source: string;
  tags: string[];
  timestamp: string;
}

export async function uploadDocument(file: File): Promise<IngestResult> {
  const formData = new FormData();
  formData.append("file", file);

  const response = await apiFetch("/api/knowledge/ingest", {
    method: "POST",
    body: formData,
  });

  if (!response.ok) {
    const data = await response.json().catch(() => ({ error: response.statusText }));
    throw new Error(data.error ?? `Upload failed: ${response.status}`);
  }

  return response.json();
}

export async function exportChat(
  conversationId: string,
  messages: Array<{ role: string; content: string }>,
  lastN?: number,
): Promise<IngestResult> {
  const response = await apiFetch("/api/knowledge/ingest-chat", {
    method: "POST",
    body: JSON.stringify({ conversationId, messages, lastN }),
  });

  if (!response.ok) {
    const data = await response.json().catch(() => ({ error: response.statusText }));
    throw new Error(data.error ?? `Export failed: ${response.status}`);
  }

  return response.json();
}

export async function fetchDocuments(): Promise<DocumentSummary[]> {
  const response = await apiFetch("/api/knowledge/documents");
  if (!response.ok) return [];
  return response.json();
}

export async function deleteDocument(documentId: string): Promise<void> {
  await apiFetch(`/api/knowledge/documents/${encodeURIComponent(documentId)}`, {
    method: "DELETE",
  });
}

export async function fetchMemories(): Promise<MemorySummary[]> {
  const response = await apiFetch("/api/knowledge/memories");
  if (!response.ok) return [];
  return response.json();
}

export async function deleteMemory(id: string): Promise<void> {
  await apiFetch(`/api/knowledge/memories/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}
```

- [ ] **Step 2: Commit**

```bash
git add src/services/knowledgeService.ts
git commit -m "feat: add frontend knowledge service API client"
```

---

### Task 7: Knowledge Tab UI

**Files:**
- Create: `src/components/knowledge/KnowledgeView.tsx`
- Create: `src/components/knowledge/KnowledgeView.module.css`
- Modify: `src/components/layout/RightPanel.tsx:3,35-39,94-105,111`

**Reference:** Follow `src/components/benchmarks/BenchmarkView.tsx` for design language (JetBrains Mono, 2px radius, custom buttons, delete hover pattern). Follow `src/components/screenshots/ScreenshotsView.tsx` for the tab integration pattern (lazy load, ref delegation for action buttons).

- [ ] **Step 1: Create the CSS module**

Create `src/components/knowledge/KnowledgeView.module.css` with styles matching the app's blocky terminal aesthetic. Use the same patterns as `BenchmarkView.module.css`: `.container`, `.controlsBar`, `.modeBtn`/`.modeBtnActive`, `.resultRow`, `.resultName`, `.resultTag`, `.historyDelete`, `.empty` classes. All using JetBrains Mono, 2px border-radius, 40ms transitions, `var(--mantine-color-default-border)` dividers.

- [ ] **Step 2: Create the KnowledgeView component**

Create `src/components/knowledge/KnowledgeView.tsx`:
- Controls bar with Upload button, stats line
- DOCS/MEMORIES toggle (custom buttons, same as benchmark mode buttons)
- Document list: rows with status dot, source badge (DOC/CHAT), name, chunk count, date, delete button
- Memory list: rows with category tag, content preview (truncated 80 chars), date, delete button
- Empty state: `IconDatabase` icon + "No documents" / "No memories" text
- Upload via hidden `<input type="file">` triggered by button click
- Delete with optimistic UI update
- Search input that filters list by `documentName` (client-side for documents, or calls backend for memories)
- `useEffect` to fetch documents + memories on mount

- [ ] **Step 3: Register the tab in RightPanel.tsx**

Add lazy import:
```typescript
const KnowledgeBaseView = lazy(() =>
  import("../knowledge/KnowledgeView").then((m) => ({ default: m.KnowledgeView })),
);
```

Add `IconDatabase` to the icon imports (line 3).

Add tab after "Benchmarks" tab (around line 104):
```tsx
<Tabs.Tab value="kb" leftSection={<IconDatabase size={14} />} className={classes.tab}>
  KB
</Tabs.Tab>
```

Add tab panel (in the panels section):
```tsx
<Tabs.Panel value="kb" className={classes.tabPanel}>
  <Suspense fallback={loader}>
    <KnowledgeBaseView />
  </Suspense>
</Tabs.Panel>
```

Add upload action button in the `<Group ml="auto">` (conditionally visible when `activeTab === "kb"`).

- [ ] **Step 4: Verify frontend compiles**

Run: `cd src && ../node_modules/.bin/tsc --noEmit -p tsconfig.json`
Expected: No errors

- [ ] **Step 5: Commit**

```bash
git add src/components/knowledge/KnowledgeView.tsx src/components/knowledge/KnowledgeView.module.css src/components/layout/RightPanel.tsx
git commit -m "feat: add Knowledge Base tab with document and memory management"
```

---

### Task 8: /save-knowledge Slash Command

**Files:**
- Modify: `src/services/slashCommands.ts:79-131,159-201`

- [ ] **Step 1: Add command definition to SLASH_COMMANDS array**

After the `/mcp-add` entry (around line 130), add:
```typescript
{
  name: "/save-knowledge",
  description: "Save conversation to knowledge base",
  usage: "/save-knowledge [last N]",
},
```

- [ ] **Step 2: Add case to executeSlashCommand switch**

After the `/mcp-add` case (around line 198), add:
```typescript
case "/save-knowledge":
  return handleSaveKnowledgeCommand(args, conversationId);
```

- [ ] **Step 3: Implement the handler**

Add the import at the **top** of `slashCommands.ts` (after `import { startDownload } from "./downloadService";` on line 8):
```typescript
import { exportChat } from "./knowledgeService";
```

Add the handler function at the end of the file:
```typescript
async function handleSaveKnowledgeCommand(args: string, conversationId: string | null): Promise<CommandResult> {
  if (!conversationId) {
    return { systemMessage: "No active conversation to export." };
  }

  const conv = useAppStore.getState().conversations.get(conversationId);
  if (!conv || !conv.messages || conv.messages.length === 0) {
    return { systemMessage: "Conversation has no messages to export." };
  }

  // Parse optional "last N" argument
  let lastN: number | undefined;
  const match = args.match(/^last\s+(\d+)$/i);
  if (match) {
    lastN = parseInt(match[1], 10);
  }

  // Serialize messages to plain text (strip tool calls, images)
  const messages = conv.messages
    .filter((m) => m.role === "user" || m.role === "assistant")
    .map((m) => ({
      role: m.role,
      content: typeof m.content === "string" ? m.content : "[non-text content]",
    }));

  if (messages.length === 0) {
    return { systemMessage: "No text messages to export." };
  }

  try {
    const result = await exportChat(conversationId, messages, lastN);
    if (result.duplicate) {
      return { systemMessage: "This conversation is already in the knowledge base.", toast: true };
    }
    return {
      systemMessage: `Saved to knowledge base: **${result.filename}** (${result.chunkCount} chunks)`,
      toast: true,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Export failed";
    return { systemMessage: `Failed to save: ${msg}` };
  }
}
```

**Note:** The `exportChat` import is from the frontend `knowledgeService.ts` (created in Task 6).

- [ ] **Step 4: Verify frontend compiles**

Run: `cd src && ../node_modules/.bin/tsc --noEmit -p tsconfig.json`
Expected: No errors

- [ ] **Step 5: Commit**

```bash
git add src/services/slashCommands.ts
git commit -m "feat: add /save-knowledge slash command for chat export"
```

---

### Task 9: Chat Attachment KB Toggle

**Files:**
- Modify: `src/hooks/useFileAttachment.ts`
- Modify: `src/components/chat/FileAttachmentChip.tsx`

**Reference:** Read `src/hooks/useFileAttachment.ts` and `src/components/chat/FileAttachmentChip.tsx` fully before starting.

- [ ] **Step 1: Add knowledgeMode state to useFileAttachment**

In `useFileAttachment.ts`, add:
```typescript
const [knowledgeMode, setKnowledgeMode] = useState(false);
```

Reset it in `clearFile`:
```typescript
setKnowledgeMode(false);
```

Return it:
```typescript
return {
  // ... existing returns ...
  knowledgeMode,
  setKnowledgeMode,
};
```

- [ ] **Step 2: Add LLM/KB toggle to FileAttachmentChip**

Add props:
```typescript
interface FileAttachmentChipProps {
  file: File;
  previewUrl: string | null;
  onRemove: () => void;
  isTextFile?: boolean;       // true when file is not an image
  knowledgeMode?: boolean;
  onToggleKnowledgeMode?: () => void;
}
```

When `isTextFile` is true, render a small toggle next to the filename:
```tsx
{isTextFile && (
  <button
    className={classes.kbToggle}
    onClick={(e) => { e.stopPropagation(); onToggleKnowledgeMode?.(); }}
    title={knowledgeMode ? "Will save to Knowledge Base" : "Will send to LLM"}
  >
    {knowledgeMode ? "KB" : "LLM"}
  </button>
)}
```

Add `.kbToggle` styles to `ChatInput.module.css`:
```css
.kbToggle {
  font-family: 'JetBrains Mono', monospace;
  font-size: 9px;
  font-weight: 600;
  padding: 1px 5px;
  border: 1px solid var(--mantine-color-default-border);
  border-radius: 2px;
  background: var(--mantine-color-dark-7);
  color: var(--mantine-color-dimmed);
  cursor: pointer;
  text-transform: uppercase;
  letter-spacing: 0.5px;
}
```

- [ ] **Step 3: Wire the toggle through ChatInput**

In `ChatInput.tsx`, pass the new props from `useFileAttachment` down to `FileAttachmentChip`. When sending with `knowledgeMode: true`, call `uploadDocument(file)` instead of inlining the file content, then show a toast notification.

- [ ] **Step 4: Verify frontend compiles**

Run: `cd src && ../node_modules/.bin/tsc --noEmit -p tsconfig.json`
Expected: No errors

- [ ] **Step 5: Commit**

```bash
git add src/hooks/useFileAttachment.ts src/components/chat/FileAttachmentChip.tsx src/components/chat/ChatInput.tsx src/components/chat/ChatInput.module.css
git commit -m "feat: add LLM/KB toggle for text file attachments in chat"
```

---

## Dependency Graph

```
Task 1 (Chunker) ──┐
                    ├── Task 3 (Service) ── Task 4 (Routes) ──┬── Task 5 (Tool + Prompt)
Task 2 (Index)  ───┘                                          │
                                                               └── Task 6 (Frontend Service)
                                                                    │
                                                                    ├── Task 7 (KB Tab UI)
                                                                    ├── Task 8 (/save-knowledge)
                                                                    └── Task 9 (Attachment Toggle)
```

Tasks 1 and 2 can run in parallel. Tasks 5 and 6 can run in parallel (backend tool vs frontend client). Tasks 7, 8, 9 can run in parallel after Task 6.
