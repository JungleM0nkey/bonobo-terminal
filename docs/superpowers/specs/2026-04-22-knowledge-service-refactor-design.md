# Knowledge Service Refactor — Module Contract Spec

**Date:** 2026-04-22
**Status:** Draft — awaiting user review
**Companion plan:** `docs/superpowers/plans/2026-04-22-knowledge-service-refactor.md`
**Scope:** Locks the *target shape* (file boundaries, types, ports, public surface) of the refactored `server/src/services/knowledge/` module. The plan covers sequencing; this spec covers the contract.

---

## 1. Goals & non-goals

**Goals.** Replace the current 8-file / 2091-line `knowledge/` module — three concerns commingled (RAG, fact memory, 3D-graph viz), one god-facade, three reimplementations of similarity-dedup, untyped metadata, no shared lifecycle — with a four-concern layout (`ingestion/`, `retrieval/`, `memory/`, `graph/`) backed by two ports (`EmbeddingProvider`, `VectorStore`), a single typed `MemoryMetadata` discriminated union, and a strict use-case-only public surface of fourteen exports. Every external caller imports from one barrel; the rest of the module is unreachable.

**Non-goals.** Multi-provider adapter farm (one provider per port today; the *interface* exists for testability and future swap, not because we ship two). Hybrid retrieval / reranking (a seam exists in `retrieval/postprocessors/` for later, no implementation in v1). Knowledge-graph triplet extraction (out of scope; the `graph/` module remains a viz projection). Memory decay/TTL (no current driver). Physical Qdrant collection split — v1 keeps a single collection with a `type` discriminator + payload index. Token-aware chunking — v1 keeps the existing character-aware chunker.

---

## 2. Module boundaries (file map)

```
server/src/services/knowledge/
├── ports/
│   ├── EmbeddingProvider.ts      owns: EmbeddingProvider interface, EmbeddingMode, EmbeddingInfo
│   ├── VectorStore.ts            owns: VectorStore, SearchFilter, ScrollOptions, CollectionStats
│   ├── vectorMath.ts             owns: cosineSimilarity (pure)
│   └── types.ts                  owns: MemoryType, MemoryMetadata union, MemoryRecord,
│                                 │    Document, Chunk, Fact, IngestResult, SearchHit<M>
│                                 deps: (none)
│
├── clients/
│   ├── ollamaEmbeddings.ts       owns: OllamaEmbeddings (impls EmbeddingProvider) + LRU cache
│   │                             deps: ports/EmbeddingProvider, utils/RemoteServiceClient,
│   │                             │    config/networkRegistry
│   └── qdrantStore.ts            owns: QdrantStore (impls VectorStore), collection bootstrap,
│                                 │    payload-index setup (incl. `type` index)
│                                 deps: ports/VectorStore, ports/types, qdrant-js client,
│                                      config/networkRegistry
│
├── ingestion/
│   ├── chunker.ts                owns: chunkDocument()
│   │                             deps: (pure)
│   ├── ingestPipeline.ts         owns: ingestDocument() use-case orchestrator
│   │                             deps: ./chunker, ../memory/memoryStore,
│   │                             │    ../retrieval/documentRepo, ./summaryEnrichment,
│   │                             │    utils/contentHash
│   ├── chatExport.ts             owns: ingestChatExport()
│   │                             deps: ./ingestPipeline
│   └── summaryEnrichment.ts      owns: scheduleDocumentSummary() — wraps tracked-task helper
│                                 deps: ../../summarizerService, utils/trackedTask
│
├── retrieval/
│   ├── documentRepo.ts           owns: DocumentRepo interface + impl — SQLite repo
│   │                             │    (indexDocument, list, getChunkMemoryIds, remove,
│   │                             │    findByContentHash, getDocumentContent, close)
│   │                             deps: services/stores/sqliteStore
│   ├── documentReader.ts         owns: getDocumentContent() with Qdrant-fallback reassembly
│   │                             deps: ./documentRepo, ../memory/memoryStore
│   └── postprocessors/
│       └── passthrough.ts        owns: no-op SearchHit[] → SearchHit[] (seam for future rerank)
│
├── memory/
│   ├── memoryStore.ts            owns: MemoryStore interface + impl — embed-then-store
│   │                             │    wrapper, enforces type discriminator on every read/write
│   │                             deps: ../ports/*, ../clients/qdrantStore, ../clients/ollamaEmbeddings
│   ├── factExtractor.ts          owns: extractAndRememberFacts() — LLM distill + validate + dedup + save
│   │                             deps: ./memoryStore, ./factValidator, ./similarityDedup,
│   │                             │    services/localSummarizerService
│   ├── factValidator.ts          owns: length/structure/content guards on LLM-extracted facts
│   │                             deps: ../constants
│   └── similarityDedup.ts        owns: dedupReplace(threshold), dedupSkipIfSimilar(threshold)
│                                 deps: ./memoryStore (for search), ../ports/vectorMath
│
├── graph/
│   └── memoryGraphProjection.ts  owns: buildMemoryGraph()
│                                 deps: ../memory/memoryStore, ../clients/ollamaEmbeddings,
│                                      services/chat/contextManager
│
├── lifecycle.ts                  owns: initKnowledge(), shutdownKnowledge(), getX() registry,
│                                 │    setXForTesting(), resetKnowledgeForTesting()
│                                 deps: ./clients/*, ./retrieval/documentRepo, ./memory/memoryStore
│
├── constants.ts                  owns: NOVELTY_THRESHOLD, REPLACE_THRESHOLD,
│                                 │    MAX_CHUNKS_PER_DOC, SAVE_BATCH_SIZE, DELETE_BATCH_SIZE,
│                                 │    EMBEDDING_CACHE_SIZE, DOC_SUMMARY_TIMEOUT_MS,
│                                 │    FACT_EXTRACT_TIMEOUT_MS, FACT_MIN_LENGTH, FACT_MAX_LENGTH
│                                 deps: (none)
│
└── index.ts                      public surface — re-exports use-case functions only

server/src/services/search/
└── meilisearchClient.ts          MOVED OUT of knowledge/. Used only by tools/web/.

server/src/routes/_shared/
└── knowledgeUploadRules.ts       MAX_FILE_SIZE, ALLOWED_EXTENSIONS, ALLOWED_NO_EXT, getExtension.
                                  Used only by routes/knowledge.ts.
```

### Hard rules (enforced via PR review)

1. `clients/*` import only from `ports/*` and external libs. Never from `ingestion/`, `retrieval/`, `memory/`, `graph/`.
2. `ingestion/`, `retrieval/`, `memory/`, `graph/` import from `ports/*` and each other's public types — never from `clients/*` directly. Concrete clients are passed via `lifecycle.ts` getters.
3. Nothing outside `services/knowledge/` imports anything other than what `index.ts` exports. `qdrantStore`, `memoryStore`, `documentRepo` symbols are unreachable from the rest of the app.
4. `index.ts` is one-way: it re-exports outward. Internal modules MUST NOT import from `index.ts` (prevents cycles).
5. ESM convention: imports use `.js` extension even in `.ts` source (matches existing repo style).

---

## 3. Type contracts

All in `ports/types.ts`. The shared vocabulary every other module imports.

```typescript
// ── Discriminator + metadata union ──────────────────────────────────────────

/** What kind of point a Qdrant record represents. */
export type MemoryType = "fact" | "documentChunk" | "conversationArchive";

/** Metadata for an LLM-extracted or user-saved fact. */
export interface FactMetadata {
  type: "fact";
  source: "user" | "extracted";
  conversationId?: string;
  tags?: string[];
  extractedAt: number; // epoch ms — when LLM produced the fact
}

/** Metadata for a chunk of an ingested document. */
export interface DocumentChunkMetadata {
  type: "documentChunk";
  documentId: string;
  documentName: string;
  chunkIndex: number;
  chunkCount: number;
  sectionTitle?: string;
}

/** Metadata for an archived conversation slice. */
export interface ConversationArchiveMetadata {
  type: "conversationArchive";
  conversationId: string;
  messageRange: [number, number]; // [startIdx, endIdx] inclusive
  archivedAt: number;
}

/** Closed discriminated union — adding a fourth variant is a deliberate contract change. */
export type MemoryMetadata =
  | FactMetadata
  | DocumentChunkMetadata
  | ConversationArchiveMetadata;

// ── Read shapes ──────────────────────────────────────────────────────────────

/** A fully-hydrated record from the vector store. */
export interface MemoryRecord<M extends MemoryMetadata = MemoryMetadata> {
  id: string;
  text: string;
  metadata: M;
  timestamp: number; // write time (epoch ms)
}

/**
 * Search result with similarity score. Generic over metadata for type-safe
 * narrowing — exotic relative to LangChain.js / LlamaIndex.TS (which leave
 * metadata untyped) but justified here because MemoryMetadata is a closed
 * union inside one module. Generic narrowing avoids runtime type guards
 * at every call site.
 */
export interface SearchHit<M extends MemoryMetadata = MemoryMetadata> {
  id: string;
  text: string;
  score: number; // cosine similarity, 0..1
  metadata: M;
  timestamp: number;
}

// ── Ingestion shapes ────────────────────────────────────────────────────────

/** Raw input to the ingestion pipeline. */
export interface Document {
  filename: string;
  content: string;
  source: string;      // "upload" | "chat-export" | future origins (free-form)
  conversationId?: string;
}

/** A single chunk produced by the chunker — pre-embedding. */
export interface Chunk {
  text: string;
  index: number;
  total: number;
  sectionTitle?: string;
}

/** A candidate fact extracted by the LLM, awaiting validation + save. */
export interface Fact {
  text: string;
  conversationId: string;
  // id, timestamp, extractedAt assigned at save time.
}

/** Result of an ingestion call — covers both new and deduped cases. */
export interface IngestResult {
  documentId: string;
  filename: string;
  chunkCount: number;       // existing count when deduped: true (caller has the truth)
  bytesIngested: number;
  deduped: boolean;          // true → existing doc returned, no new chunks written
}

// ── Port metadata ────────────────────────────────────────────────────────────

export interface EmbeddingInfo {
  model: string;
  dimensions: number;
  maxInputTokens: number; // 0 = unknown / not enforced by provider
  available: boolean;
}
```

### Design notes baked in

- `MemoryMetadata` is closed — adding a fourth `type` literal becomes a deliberate contract change, closing the `Record<string, unknown>` debt.
- `MemoryRecord` and `SearchHit` are generic over metadata. `recallMemory` returns `SearchHit<FactMetadata>[]`; `searchKnowledge` returns `SearchHit<DocumentChunkMetadata>[]`. Default to the full union when callers want mixed types (`recallForContext`).
- `Fact` is deliberately incomplete pre-save (no id, no timestamp) — forces the use-case layer to assign them centrally.
- `Document.source` is a free-form `string`; adding origins shouldn't require a contract change. Validation lives in the route.
- `IngestResult.deduped: true` is a non-error signal — `if (result.deduped) toast(…)` instead of try/catch.
- `extractedAt` (in `FactMetadata`) is separate from `MemoryRecord.timestamp` — they diverge when extraction is queued.
- `messageRange` is a `[number, number]` tuple. Leaner than `{start, end}`; only one consumer (graph projection).

### Types referenced in this spec but defined alongside their owners

These types are part of the module's vocabulary but live next to the file that owns them, not in `ports/types.ts` (per Appendix C #8 — module-internal types stay co-located with their impl):

| Type | Defined in | Notes |
|---|---|---|
| `MemoryStore` | `memory/memoryStore.ts` | Interface + impl. Wraps `EmbeddingProvider` + `VectorStore` to enforce embed-on-write and type-discriminator-on-read. |
| `DocumentRepo` | `retrieval/documentRepo.ts` | Interface + impl. SQLite metadata repository for documents and chunk-memory mappings. |
| `MemoryGraphPayload` | `graph/memoryGraphProjection.ts` | Return shape of `buildMemoryGraph`. Preserves the current frontend-consumed shape — no breaking change for the 3D viewer. |
| `DocumentSummary` | `retrieval/documentRepo.ts` | Existing shape from `knowledgeIndex.ts` (id, filename, source, ingestedAt, chunkCount, fileSize). Preserved as-is. |
| `CacheStats` | `clients/ollamaEmbeddings.ts` | LRU cache hit/miss counters surfaced via `getKnowledgeHealth()`. |
| `ChatMessage` | `services/chat/types.ts` (existing) | Imported from outside the module — pre-existing shared type, unchanged. |

---

## 4. Port interfaces

Two ports. Both in `ports/`. JSDoc captures the failure-mode contract that's currently implicit.

```typescript
// ── ports/EmbeddingProvider.ts ──────────────────────────────────────────────

export interface EmbeddingProvider {
  /** Provider self-description. Stable for the process lifetime. */
  readonly info: EmbeddingInfo;

  /**
   * Embed a single query string. Throws on transport failure (caller decides
   * whether to wrap; see use-case layer for the soft-degradation pattern).
   * Throws on programmer error (empty input, oversized text).
   */
  embedQuery(text: string): Promise<number[]>;

  /**
   * Embed a batch of documents. Whole-batch-fail — throws if any sub-request
   * fails. Matches LangChain.js (embedDocuments) and Vercel AI SDK (embedMany)
   * conventions.
   *
   * Implementations SHOULD use the provider's native batch endpoint when
   * available and SHOULD scale request timeout with batch size.
   */
  embedDocuments(texts: string[]): Promise<number[][]>;

  /** Single round-trip liveness check. ~100ms typical. Returns false on failure. */
  isAvailable(): Promise<boolean>;
}

// ── ports/VectorStore.ts ────────────────────────────────────────────────────

export interface SearchFilter {
  /** Restrict to these types. Empty / undefined = no type filter. */
  types?: MemoryType[];
  /** Match any of these tags (FactMetadata.tags). */
  tags?: string[];
  conversationId?: string;
  documentId?: string;
}

export interface ScrollOptions {
  limit?: number;
  filter?: SearchFilter;
  /** Sort by timestamp DESC. Default true. */
  recentFirst?: boolean;
}

export interface CollectionStats {
  name: string;
  pointCount: number;
  vectorDimensions: number;
  indexedAt?: number;
}

export interface VectorStore {
  /** Upsert one record. Caller provides the vector — this layer never embeds. Throws on failure. */
  upsert(record: MemoryRecord, vector: number[]): Promise<void>;

  /**
   * Bulk upsert — whole-batch-fail. Returns ids of all written records.
   * Per-record partial-success is NOT supported; matches Mastra/LlamaIndex conventions.
   * Caller handles document-level retry / partial-doc commit if needed.
   */
  upsertBatch(items: Array<{ record: MemoryRecord; vector: number[] }>): Promise<string[]>;

  /** Vector similarity search. Throws on transport failure. */
  search<M extends MemoryMetadata = MemoryMetadata>(
    vector: number[],
    options: { limit: number; filter?: SearchFilter },
  ): Promise<SearchHit<M>[]>;

  /** Lookup by id list. Missing ids silently dropped. Throws on transport failure. */
  getByIds<M extends MemoryMetadata = MemoryMetadata>(ids: string[]): Promise<MemoryRecord<M>[]>;

  /** Iterate records without similarity scoring. Newest-first by default. Throws on transport failure. */
  scroll<M extends MemoryMetadata = MemoryMetadata>(options: ScrollOptions): Promise<MemoryRecord<M>[]>;

  /** Delete by id list. Missing ids are NOT errors. Throws on transport failure. */
  deleteByIds(ids: string[]): Promise<void>;

  /** Bulk delete by filter. Returns count deleted. Throws on transport failure. */
  deleteByFilter(filter: SearchFilter): Promise<number>;

  /** Stats for the knowledge map UI. Returns null on failure (status surface). */
  stats(): Promise<CollectionStats | null>;

  /** Liveness + collection-presence check. Returns false on failure. */
  isAvailable(): Promise<boolean>;
}

// ── ports/vectorMath.ts ─────────────────────────────────────────────────────

export function cosineSimilarity(a: number[], b: number[]): number;
```

### Failure-mode contract (table form — authoritative)

| Operation kind | Transport failure | Programmer error | Empty result |
|---|---|---|---|
| Read (`embedQuery`, `embedDocuments`, `search`, `getByIds`, `scroll`) | **Throws** — use-case layer wraps | Throws | Returns `[]` |
| Write (`upsert`, `upsertBatch`, `deleteByIds`, `deleteByFilter`) | **Throws** | Throws | n/a |
| Liveness (`isAvailable`, `stats`) | Returns `false` / `null` | Throws | n/a |

This codifies what every comparable library does (LangChain.js, LlamaIndex.TS, Mastra all throw on transport failure). The current implicit "empty on read" pattern moves into the use-case layer where it becomes visible at one site per use-case.

### Retry policy

Retry-with-exponential-backoff lives **inside** the port implementation via the existing `utils/RemoteServiceClient` base. Use-case layer is unaware. Default `maxRetries: 2` (matches Vercel AI SDK), 100ms / 200ms initial backoff, abandon-and-throw after exhaustion. Constructor option to override (tests pass `maxRetries: 0`).

This matches LangChain.js's `AsyncCaller` pattern (one shared retry policy across all embedding calls) — single shared policy beats per-caller composition.

### Wiring (registry pattern)

`lifecycle.ts` is a registry, not a class. Matches existing `services/llama/llamaManager` and summarizer style.

```typescript
// services/knowledge/lifecycle.ts
let _embeddingProvider: EmbeddingProvider | null = null;
let _vectorStore: VectorStore | null = null;
let _memoryStore: MemoryStore | null = null;
let _documentRepo: DocumentRepo | null = null;

export async function initKnowledge(): Promise<void> { /* construct + ensureCollection */ }
export async function shutdownKnowledge(): Promise<void> { /* close repo, null-out */ }

export function getEmbeddingProvider(): EmbeddingProvider { /* throws if !init */ }
export function getVectorStore(): VectorStore { /* throws if !init */ }
export function getMemoryStore(): MemoryStore { /* throws if !init */ }
export function getDocumentRepo(): DocumentRepo { /* throws if !init */ }

// Test seam — explicit, not magic.
export function setEmbeddingProviderForTesting(p: EmbeddingProvider | null): void;
export function setVectorStoreForTesting(s: VectorStore | null): void;
export function setMemoryStoreForTesting(m: MemoryStore | null): void;
export function setDocumentRepoForTesting(r: DocumentRepo | null): void;
export function resetKnowledgeForTesting(): void; // nulls all four
```

### Why this DI mechanism

- **Module singleton + self-init (status quo):** convenient but tests need vitest-style module mocks; "8-thing mocking" the audit called out.
- **Constructor injection / class-based use-cases:** cleaner DI but introduces a class style this codebase doesn't otherwise use; bigger churn for the same testability.
- **Function-arg passing (`ingestDocument(deps, doc)`):** leaks transport concerns to every caller including routes.
- **DI container library (tsyringe, Awilix):** overkill for one module, runtime dependency.

The registry pattern matches the consensus for small Hono apps (manual DI / composition root). Service-locator weakness (deps not in type signature) is acceptable for an internal module where the universe of consumers is the same module.

---

## 5. Public surface (use-cases)

Everything here is exported from `services/knowledge/index.ts`. Fourteen exports total — above the ≤7-method facade rule of thumb because the module covers four concerns (ingest / retrieve / remember / project), not because any verb is overloaded.

```typescript
// ── INGESTION ─────────────────────────────────────────────────────────────────

/**
 * Ingest a document into the knowledge base.
 * Steps: SHA-256 dedup → chunk → embed → upsertBatch → record metadata
 *        → schedule async summary (fire-and-forget via tracked-task).
 * Throws on any write failure. On dedup, returns the existing documentId
 * with deduped: true (NOT an error).
 */
export function ingestDocument(doc: Document): Promise<IngestResult>;

/**
 * Convert a conversation slice into a markdown document and ingest it.
 * Thin wrapper over ingestDocument — the formatting + filename rules are
 * non-trivial and shared across UI + tools.
 */
export function ingestChatExport(opts: {
  conversationId: string;
  messages: ChatMessage[];
  lastN?: number; // default: all
}): Promise<IngestResult>;

// ── DOCUMENT RAG RETRIEVAL ────────────────────────────────────────────────────

/**
 * Vector search over indexed documents only (type filter: ["documentChunk"]).
 * Read-soft wrapper: returns [] on transport failure, logs warn.
 */
export function searchKnowledge(
  query: string,
  opts?: { limit?: number; documentId?: string },
): Promise<SearchHit<DocumentChunkMetadata>[]>;

// ── PERSISTENT FACT MEMORY ────────────────────────────────────────────────────

/**
 * Save a single fact with REPLACE semantics — if a near-duplicate exists
 * above REPLACE_THRESHOLD (0.65), it's deleted before the new one is written.
 * Used by the saveMemory tool and explicit "remember this" UI actions.
 * Throws on write failure.
 */
export function rememberFact(fact: {
  text: string;
  source: "user" | "extracted";
  conversationId?: string;
  tags?: string[];
}): Promise<MemoryRecord<FactMetadata>>;

/**
 * Extract candidate facts from a chat exchange via Granite 350M, validate
 * each via factValidator, dedup with NOVELTY_THRESHOLD (0.35 — skip if
 * already-known), save the rest. Designed for fire-and-forget calling.
 * NEVER throws on transport/LLM failure — returns counts.
 * THROWS on programmer error (empty messages, missing conversationId).
 */
export function extractAndRememberFacts(opts: {
  userMessage: string;
  assistantMessage: string;
  conversationId: string;
}): Promise<{ extracted: number; saved: number; skipped: number }>;

/**
 * Vector search over fact memories only (type filter: ["fact"]).
 * Read-soft wrapper: returns [] on transport failure.
 */
export function recallMemory(
  query: string,
  opts?: { limit?: number; conversationId?: string; tags?: string[] },
): Promise<SearchHit<FactMetadata>[]>;

// ── CONTEXT ASSEMBLY (the contextBuilders use-case) ───────────────────────────

/**
 * Mixed-type recall for chat context assembly. Caller specifies which
 * MemoryTypes to include; returns scored hits across all of them.
 * Read-soft wrapper: returns [] on transport failure.
 *
 * `types` is required — no implicit "all". Forces every caller to think
 * about which types belong in their context.
 */
export function recallForContext(opts: {
  query: string;
  types: MemoryType[];
  limit: number;
  conversationId?: string;
}): Promise<SearchHit[]>;

// ── CONVERSATION ARCHIVAL ─────────────────────────────────────────────────────

/**
 * Bulk-archive a conversation slice as a single MemoryRecord. Used by
 * conversationArchiver when a conversation is closed/compacted.
 * Throws on write failure.
 */
export function archiveConversation(opts: {
  conversationId: string;
  messages: ChatMessage[];
  range: [number, number]; // inclusive message indices
}): Promise<MemoryRecord<ConversationArchiveMetadata>>;

// ── GRAPH PROJECTION (the 3D viz) ─────────────────────────────────────────────

/**
 * Build the 3D memory-graph payload for the viewer. Combines message
 * groups + recent memories + similarity links. Throws on transport failure
 * (the route returns 5xx; degrading silently would just paint an empty graph).
 */
export function buildMemoryGraph(opts: {
  messages: ChatMessage[];
  contextBudget: number;
  currentMessage?: string;
}): Promise<MemoryGraphPayload>;

// ── ADMIN OPS (knowledge route + UI) ──────────────────────────────────────────

export function listDocuments(): Promise<DocumentSummary[]>;
export function deleteDocument(documentId: string): Promise<void>;
export function listMemories(opts?: {
  limit?: number;
  conversationId?: string;
}): Promise<MemoryRecord<FactMetadata>[]>;
export function deleteMemory(id: string): Promise<void>;

// ── HEALTH (status bar + diagnostics) ─────────────────────────────────────────

export interface HealthSnapshot {
  embeddings: { available: boolean; info: EmbeddingInfo; cacheStats: CacheStats };
  vectorStore: { available: boolean; stats: CollectionStats | null };
  documentRepo: { available: boolean; documentCount: number };
  retries: { embeddings: number; vectorStore: number }; // since process start
}

/** Single round-trip aggregated health for routes/system.ts. */
export function getKnowledgeHealth(): Promise<HealthSnapshot>;
```

### Failure-mode summary across all 14 exports

| Use-case | Read/Write | Failure behavior |
|---|---|---|
| `ingestDocument`, `ingestChatExport` | Write | Throws |
| `rememberFact`, `archiveConversation` | Write | Throws |
| `extractAndRememberFacts` | Write (queued) | Never throws on transport/LLM; throws on programmer error |
| `searchKnowledge`, `recallMemory`, `recallForContext` | Read | Returns `[]` (logged at warn) |
| `buildMemoryGraph` | Read | Throws (UI surface — 5xx better than empty graph) |
| `deleteDocument`, `deleteMemory` | Write | Throws |
| `listDocuments`, `listMemories` | Read | Returns `[]` |
| `getKnowledgeHealth` | Read | Returns snapshot with `available: false` per provider |

---

## Appendix A — Threshold constants (in `constants.ts`)

| Constant | Value | Rationale / source |
|---|---|---|
| `NOVELTY_THRESHOLD` | `0.35` | Skip fact-save if any existing fact has cosine ≥ this. Migrated from `memoryExtractor.ts` line ~94. |
| `REPLACE_THRESHOLD` | `0.65` | Delete-and-replace existing fact if cosine ≥ this. Migrated from `tools/memory/saveMemory.ts` line ~40. |
| `MAX_CHUNKS_PER_DOC` | `200` | Hard cap from current `knowledgeService.ts` line ~31. |
| `SAVE_BATCH_SIZE` | `5` | Parallel upsert batch size; current `knowledgeService.ts` line ~32. |
| `DELETE_BATCH_SIZE` | `5` | Parallel delete batch size; current `knowledgeService.ts` line ~33. |
| `EMBEDDING_CACHE_SIZE` | `500` | LRU entries; current `embeddingService.ts`. |
| `DOC_SUMMARY_TIMEOUT_MS` | `30_000` | `Promise.race` timeout for summary generation; current `knowledgeService.ts` line ~250. |
| `FACT_EXTRACT_TIMEOUT_MS` | `15_000` | LLM extraction timeout; current `memoryExtractor.ts`. |
| `FACT_MIN_LENGTH` | `8` | Reject extracted facts below this length (factValidator). |
| `FACT_MAX_LENGTH` | `500` | Reject extracted facts above this length (factValidator). |
| `RETRY_MAX_ATTEMPTS` | `2` | Default retry count in `RemoteServiceClient` (matches Vercel AI SDK). |

All values can be env-overridden via the existing `config/limits.ts` pattern when justified; `constants.ts` is the source of truth for the in-process default.

---

## Appendix B — Caller migration table

| Caller | Old import | New use-case |
|---|---|---|
| `routes/knowledge.ts` | `knowledgeService.*`, `memoryService.*` | `ingestDocument`, `ingestChatExport`, `listDocuments`, `deleteDocument`, `listMemories`, `deleteMemory`. Plus shared upload constants from new `routes/_shared/knowledgeUploadRules.ts` |
| `routes/system.ts` | `memoryGraphService`, `memoryService.getCollectionStats`, `embeddingService.getEmbeddingStats` | `buildMemoryGraph`, `getKnowledgeHealth` |
| `tools/memory/searchKnowledge.ts` | `memoryService.search` (with `as` cast on metadata) | `searchKnowledge` (typed) |
| `tools/memory/saveMemory.ts` | inline dedup + `memoryService.search/save/delete` | `rememberFact` (one line) |
| `tools/memory/searchMemory.ts` | `memoryService.search` | `recallMemory` |
| `services/chat/orchestrationPrep.ts` | `extractAndSaveMemories` (raw fire-and-forget) | `extractAndRememberFacts` (wrapped in `trackedTask`) |
| `services/chat/contextBuilders.ts` | `memoryService.search` (mixed types via tags) | `recallForContext({ types: ["fact", "conversationArchive"] })` |
| `services/conversationArchiver.ts` | `memoryService.save` (raw) | `archiveConversation` |
| `tools/web/searchWebIndex.ts`, `tools/web/internetSearch.ts` | `services/knowledge/searchService` | `services/search/meilisearchClient` (file moved out of knowledge/) |
| `index.ts` (server entry) | `closeKnowledgeIndex()` + scattered teardown | `shutdownKnowledge()` |

---

## Appendix C — Open contract questions

These are deliberate decisions left open for review. None block design approval; all should be resolved before Phase 0 starts.

1. **`IngestResult.chunkCount` semantics on dedup.** Recommendation: return the existing chunk count (caller has the truth) plus `deduped: true`. Alternative: return `0` (unambiguous "no new work"). **Pick: existing count.**

2. **`embedDocuments` / `upsertBatch` whole-batch-fail vs partial.** Locked in section 4 as whole-batch-fail per ecosystem convention. Worth re-confirming since it's a behavior change from current `embedTexts` (which today returns sparse). Caller-level retry can re-issue per-document if needed.

3. **`searchKnowledge` `documentId` filter.** Cheap to add now; useful for future "search within this document" UI. Recommendation: include in v1.

4. **`recallForContext.types` requires explicit list.** No implicit "all". Defensive — forces every caller to think about which types belong. Recommendation: keep the friction.

5. **`extractAndRememberFacts` "never throws" caveat.** Programmer errors (empty messages, missing conversationId) throw; transport/LLM failures swallowed and logged. Recommendation: that split.

6. **`RemoteServiceClient.maxRetries` default.** Recommendation: `2` (Vercel AI SDK convention).

7. **`getKnowledgeHealth().retries` counter scope.** Per-process counters since boot. Useful for the status bar. Cost: two atomic counters in `RemoteServiceClient`. Recommendation: include.

8. **`MemoryStore`, `DocumentRepo` internal interfaces — do they need their own port files in `ports/`?** Currently the spec assumes they live next to their impls (`memory/memoryStore.ts` exports both interface and impl). Trade-off: separate `ports/` files mirror the EmbeddingProvider/VectorStore pattern but add four files for two concerns that are module-internal. Recommendation: keep co-located until a second consumer appears.

9. **Whether `lifecycle.ts` should auto-init on first `getX()` call** (lazy) **or require explicit `initKnowledge()`** (eager). Eager is safer but requires `index.ts` (server entry) to know about every service. Recommendation: explicit — wire from `server/src/index.ts` startup.

10. **Test-collection isolation.** Tests need their own Qdrant collection (`memories_test`) to avoid clobbering dev data. Already a known practice via `QDRANT_COLLECTION` env override; restate it in the spec so reviewers don't miss it during impl.
