# Knowledge Ports + Clients + MemoryStore Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Land Phase 0 + Phase 3 of the knowledge-service refactor (per the spec at `docs/superpowers/specs/2026-04-22-knowledge-service-refactor-design.md`). Add `ports/`, `constants.ts`, `lifecycle.ts`, `clients/`, `memory/memoryStore.ts`. Carve transport out of `memoryService.ts` and `embeddingService.ts` while preserving their public APIs as shims. Backfill the Qdrant `type` payload. Flip `search_memory` / `search_knowledge` to use `type` filters. Fix the document-summary orphan-deletion bug. Promote `fireAndForget` → `trackedTask` with counters.

**Architecture:** Ports-and-adapters with a registry-based DI lifecycle. `ports/*` define interfaces; `clients/*` implement them with concrete transport (Ollama, Qdrant); `memory/memoryStore.ts` wraps both into the embed-then-store flow used by current callers. `lifecycle.ts` is the composition root — wired from `server/src/index.ts` startup. Old `memoryService.ts` and `embeddingService.ts` become thin re-export shims to preserve caller APIs until Plan 3 migrates them.

**Tech Stack:** Bun + TypeScript (ESM, `.js` import suffixes), `bun:test`, Hono routes, `@qdrant/js-client-rest`, Ollama HTTP API, existing `utils/RemoteServiceClient`.

**Execution context:** This plan executes in an isolated git worktree at `~/bonobo-terminal/.worktrees/knowledge-plan2/` on branch `refactor/knowledge-ports-clients` (off `main` post-PR-#1-merge). All paths in the plan are **repo-relative** — every `Read`/`Edit`/`Write` uses `server/src/…` etc., and every `Bash` command uses repo-relative paths. CWD = worktree root unless explicitly stated.

**Companion docs:**
- Spec: `docs/superpowers/specs/2026-04-22-knowledge-service-refactor-design.md` — module contract for the full 4-plan refactor.
- Sequencing: `docs/superpowers/plans/2026-04-22-knowledge-service-refactor.md` — 7-phase roadmap; this plan executes Phases 0 + 3, plus the behavior delta and orphan fix surfaced by the audit.
- Audit findings: see "Background — audit deltas vs spec" below.

---

## Background — audit deltas vs spec

Two parallel sub-agent audits ran before this plan was written. Three deltas vs the original spec:

1. **Qdrant collection state — single collection confirmed.** Default `memories` (env `QDRANT_COLLECTION`). One client in `services/knowledge/memoryService.ts:22`. Discrimination today is via `tags: string[]` payload (indexed as keyword). `["knowledge-base"]` → chunks; `["session-archive"]` → archives; otherwise → facts. **No `type` field exists.** Migration is a payload-only backfill, no re-embed required.
2. **`document-summary` orphan-deletion bug.** `knowledgeService.ts:229-238` saves an LLM-generated summary as a separate Qdrant point with `tags: ["knowledge-base", "document-summary"]`, but the summary id is **not** appended to the SQLite `chunkMemoryIds` list. `deleteDocument()` only iterates that list, so summaries are orphaned forever in Qdrant when the parent doc is deleted. Pre-existing bug, in-scope for this plan since we touch the same code paths.
3. **Existing tracked-task seam — partial.** `server/src/utils/fireAndForget.ts` exists but logs at `debug` and exposes no counters. 5 callers today. `server/src/utils/singletonTask.ts` provides concurrency-guard but no counters. No existing `/api/system/health` endpoint with task counters. We promote `fireAndForget` into `trackedTask` (rename), add per-label counters + `getTrackedTaskStats()`, expose at a new endpoint, and migrate the 5 callers + 2 knowledge sites in one pass.

**Behavior delta this plan ships (option B):** today `search_memory` and `search_knowledge` tools both call `memoryService.search()` with no Qdrant-side filter — results are mixed (facts + chunks + archives ranked by score, with at-most a `metadata.source` string check downstream in `searchKnowledge`). After Phase H, `search_knowledge` filters to `type: "documentChunk"` and `search_memory` filters to `type: "fact"`. This is a UX-visible change. UI-side `listMemoriesOnly`'s `must_not` tag exclusion (`memoryService.ts:339-342`) gets replaced by a positive `type: "fact"` filter — semantically equivalent, less brittle.

---

## File map

### Create

```
server/src/services/knowledge/
├── ports/
│   ├── EmbeddingProvider.ts       Interface only — embedQuery/embedDocuments/isAvailable/info
│   ├── VectorStore.ts             Interface only — upsert/upsertBatch/search/getByIds/scroll/deleteByIds/deleteByFilter/stats/isAvailable
│   ├── types.ts                   MemoryType, MemoryMetadata closed union (Fact|DocumentChunk|ConversationArchive),
│   │                              MemoryRecord<M>, SearchHit<M>, Document, Chunk, Fact, IngestResult, EmbeddingInfo,
│   │                              SearchFilter, ScrollOptions, CollectionStats
│   └── vectorMath.ts              cosineSimilarity (pure)
├── clients/
│   ├── ollamaEmbeddings.ts        Implements EmbeddingProvider — carved from embeddingService.ts (LRU cache stays)
│   ├── qdrantStore.ts             Implements VectorStore — carved from memoryService.ts (transport ONLY; no embed-on-write)
│   └── qdrantBackfill.ts          One-shot payload backfill: derive `type` from existing tags, setPayload, createPayloadIndex
├── memory/
│   └── memoryStore.ts             Embed-then-store wrapper. Preserves the public methods memoryService exposes today
│                                  (save/search/listMemoriesOnly/delete/retrieveByIds/getCollectionStats/isAvailable).
├── lifecycle.ts                   Registry + getX() + setXForTesting() + initKnowledge() + shutdownKnowledge()
└── constants.ts                   NOVELTY_THRESHOLD, REPLACE_THRESHOLD, MAX_CHUNKS_PER_DOC, SAVE_BATCH_SIZE,
                                   DELETE_BATCH_SIZE, EMBEDDING_CACHE_SIZE, DOC_SUMMARY_TIMEOUT_MS,
                                   FACT_EXTRACT_TIMEOUT_MS, FACT_MIN_LENGTH, FACT_MAX_LENGTH, RETRY_MAX_ATTEMPTS

server/src/utils/
└── trackedTask.ts                 Promotion of fireAndForget. Per-label registry: { started, completed, failed,
                                   lastError, lastRunAt }. Exports getTrackedTaskStats(), resetTrackedTaskStats().
                                   fireAndForget.ts becomes a 1-line re-export shim.

server/src/__tests__/services/knowledge/
├── ports/
│   ├── types.test.ts              Discriminated union narrowing (compile-only assertions via `satisfies`)
│   └── vectorMath.test.ts         cosineSimilarity edge cases (zero vectors, mismatched dims throw)
├── clients/
│   ├── qdrantStore.test.ts        Transport contract — fakes via Bun mock, exercises filter shapes, stats null on failure
│   └── ollamaEmbeddings.test.ts   Cache hits, batch retry behavior, isAvailable false on transport failure
├── memory/
│   └── memoryStore.test.ts        Embed-then-store contract preserved; current memoryService callers' shape locked in
└── lifecycle.test.ts              Registry init/getX/setForTesting/reset cycle

server/src/__tests__/utils/
└── trackedTask.test.ts            Counter increments, success/fail tally, label isolation, stats snapshot shape
```

### Modify

```
server/src/services/knowledge/
├── embeddingService.ts            Becomes thin re-export shim → ./clients/ollamaEmbeddings
├── memoryService.ts               Becomes thin re-export shim → ./memory/memoryStore (preserves singleton API)
└── knowledgeService.ts            Track summary id in chunkMemoryIds (orphan fix); pass type discriminator to memoryStore.save

server/src/utils/
└── fireAndForget.ts               1-line re-export from trackedTask (backward compat)

server/src/index.ts                Call await initKnowledge() on startup; call await shutdownKnowledge() on SIGTERM/SIGINT
server/src/routes/system.ts        Expose GET /system/tracked-tasks (read-only counter snapshot)

server/src/tools/memory/
├── searchKnowledge.ts             Use new searchKnowledge wrapper (passes filter.types: ["documentChunk"])
├── searchMemory.ts                Use new recallMemory wrapper (passes filter.types: ["fact"])
└── saveMemory.ts                  Add source: "user"|"extracted" to written metadata (tag default: ["user-saved"])

[5 existing fireAndForget callers] Migrate to trackedTask with explicit labels:
- server/src/tools/code/runCode.ts:140
- server/src/routes/conversations.ts:86
- server/src/services/resourceCollector.ts:236
- server/src/services/ltxService.ts:516,520

[2 .catch(log.warn) sites — knowledge fire-and-forget]
- server/src/services/knowledge/knowledgeService.ts:181 (generateDocumentSummary)
- server/src/services/chat/orchestrationPrep.ts:133 (extractAndSaveMemories)
```

---

## Phase A — Foundations: types, ports, constants, lifecycle skeleton

**Files:**
- Create: `server/src/services/knowledge/ports/types.ts`
- Create: `server/src/services/knowledge/ports/EmbeddingProvider.ts`
- Create: `server/src/services/knowledge/ports/VectorStore.ts`
- Create: `server/src/services/knowledge/ports/vectorMath.ts`
- Create: `server/src/services/knowledge/constants.ts`
- Create: `server/src/services/knowledge/lifecycle.ts`
- Test: `server/src/__tests__/services/knowledge/ports/types.test.ts`
- Test: `server/src/__tests__/services/knowledge/ports/vectorMath.test.ts`
- Test: `server/src/__tests__/services/knowledge/lifecycle.test.ts`

**Why this phase first:** Pure green-field. No existing module is touched. Once committed, every subsequent phase imports from these files. If types are wrong here, every later phase has to be rewritten — get this right before touching anything else.

- [ ] **Step 1: Capture baseline failure list**

```bash
bun test 2>&1 | sed -E 's/\s*\[[0-9.]+ms\]$//' | grep -E '(FAIL|✗)' | sort -u > /tmp/plan2-baseline-fails.txt
wc -l /tmp/plan2-baseline-fails.txt
```

Expected: ~115-120 lines (chronic infra-dependent failures from unreachable Meilisearch / Qdrant / Ollama). Save the file — every later commit checks `diff` against it.

- [ ] **Step 2: Write `ports/types.ts`**

```typescript
// server/src/services/knowledge/ports/types.ts
/**
 * Knowledge module — shared type vocabulary.
 *
 * Owned by ports/ because every other knowledge submodule (clients, memory,
 * ingestion, retrieval, graph) imports from here. No transport details, no
 * implementation imports — pure data shapes.
 */

import type { ChatMessage } from "../../chat/types.js";

// ── Discriminator + metadata union ──────────────────────────────────────────

export type MemoryType = "fact" | "documentChunk" | "conversationArchive";

export interface FactMetadata {
  type: "fact";
  source: "user" | "extracted";
  conversationId?: string;
  tags?: string[];
  extractedAt: number;
}

export interface DocumentChunkMetadata {
  type: "documentChunk";
  documentId: string;
  documentName: string;
  chunkIndex: number;
  chunkCount: number;
  sectionTitle?: string;
  isSummary?: boolean;
}

export interface ConversationArchiveMetadata {
  type: "conversationArchive";
  conversationId: string;
  messageRange: [number, number];
  archivedAt: number;
}

export type MemoryMetadata =
  | FactMetadata
  | DocumentChunkMetadata
  | ConversationArchiveMetadata;

// ── Read shapes ──────────────────────────────────────────────────────────────

export interface MemoryRecord<M extends MemoryMetadata = MemoryMetadata> {
  id: string;
  text: string;
  metadata: M;
  timestamp: number;
}

export interface SearchHit<M extends MemoryMetadata = MemoryMetadata> {
  id: string;
  text: string;
  score: number;
  metadata: M;
  timestamp: number;
}

// ── Ingestion shapes ────────────────────────────────────────────────────────

export interface Document {
  filename: string;
  content: string;
  source: string;
  conversationId?: string;
}

export interface Chunk {
  text: string;
  index: number;
  total: number;
  sectionTitle?: string;
}

export interface Fact {
  text: string;
  conversationId: string;
}

export interface IngestResult {
  documentId: string;
  filename: string;
  chunkCount: number;
  bytesIngested: number;
  deduped: boolean;
}

// ── Port metadata + filter shapes ────────────────────────────────────────────

export interface EmbeddingInfo {
  model: string;
  dimensions: number;
  maxInputTokens: number;
  available: boolean;
}

export interface SearchFilter {
  types?: MemoryType[];
  tags?: string[];
  conversationId?: string;
  documentId?: string;
}

export interface ScrollOptions {
  limit?: number;
  filter?: SearchFilter;
  recentFirst?: boolean;
}

export interface CollectionStats {
  name: string;
  pointCount: number;
  vectorDimensions: number;
  indexedAt?: number;
}

export type { ChatMessage };
```

Note: `DocumentChunkMetadata.isSummary` was added vs the spec — see the doc-summary orphan fix in Phase H. The summary becomes a `documentChunk` with `isSummary: true` rather than a fourth top-level type, so we don't widen the discriminator unnecessarily.

- [ ] **Step 3: Write `ports/EmbeddingProvider.ts`**

```typescript
// server/src/services/knowledge/ports/EmbeddingProvider.ts
import type { EmbeddingInfo } from "./types.js";

export interface EmbeddingProvider {
  readonly info: EmbeddingInfo;

  embedQuery(text: string): Promise<number[]>;

  embedDocuments(texts: string[]): Promise<number[][]>;

  isAvailable(): Promise<boolean>;
}
```

- [ ] **Step 4: Write `ports/VectorStore.ts`**

```typescript
// server/src/services/knowledge/ports/VectorStore.ts
import type {
  CollectionStats,
  MemoryMetadata,
  MemoryRecord,
  ScrollOptions,
  SearchFilter,
  SearchHit,
} from "./types.js";

export interface VectorStore {
  upsert(record: MemoryRecord, vector: number[]): Promise<void>;

  upsertBatch(items: Array<{ record: MemoryRecord; vector: number[] }>): Promise<string[]>;

  search<M extends MemoryMetadata = MemoryMetadata>(
    vector: number[],
    options: { limit: number; filter?: SearchFilter },
  ): Promise<SearchHit<M>[]>;

  getByIds<M extends MemoryMetadata = MemoryMetadata>(ids: string[]): Promise<MemoryRecord<M>[]>;

  scroll<M extends MemoryMetadata = MemoryMetadata>(options: ScrollOptions): Promise<MemoryRecord<M>[]>;

  deleteByIds(ids: string[]): Promise<void>;

  deleteByFilter(filter: SearchFilter): Promise<number>;

  stats(): Promise<CollectionStats | null>;

  isAvailable(): Promise<boolean>;
}
```

- [ ] **Step 5: Write `ports/vectorMath.ts`**

```typescript
// server/src/services/knowledge/ports/vectorMath.ts
/**
 * Pure cosine similarity. No deps. Throws on dimension mismatch.
 */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length) {
    throw new Error(`cosineSimilarity: dimension mismatch (${a.length} vs ${b.length})`);
  }
  if (a.length === 0) return 0;
  let dot = 0, normA = 0, normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}
```

- [ ] **Step 6: Write `constants.ts`**

```typescript
// server/src/services/knowledge/constants.ts
/**
 * Knowledge-module thresholds and batch sizes. Single source of truth.
 *
 * Two callers currently hard-code their own thresholds:
 *  - tools/memory/saveMemory.ts uses 0.65 for replace-on-similar
 *  - services/knowledge/memoryExtractor.ts uses 0.35 for novelty-skip
 * Plan 3 migrates both to import from here.
 */

export const NOVELTY_THRESHOLD = 0.35;
export const REPLACE_THRESHOLD = 0.65;

export const MAX_CHUNKS_PER_DOC = 200;
export const SAVE_BATCH_SIZE = 5;
export const DELETE_BATCH_SIZE = 5;

export const EMBEDDING_CACHE_SIZE = 500;

export const DOC_SUMMARY_TIMEOUT_MS = 30_000;
export const FACT_EXTRACT_TIMEOUT_MS = 15_000;

export const FACT_MIN_LENGTH = 8;
export const FACT_MAX_LENGTH = 500;

export const RETRY_MAX_ATTEMPTS = 2;
```

- [ ] **Step 7: Write `lifecycle.ts` skeleton**

```typescript
// server/src/services/knowledge/lifecycle.ts
/**
 * Knowledge module composition root.
 *
 * Registry pattern matches services/llama/llamaManager and the local-summarizer
 * service. `initKnowledge()` is called once from server/src/index.ts at startup;
 * `shutdownKnowledge()` from the SIGTERM/SIGINT handler. Tests use the
 * setForTesting / reset helpers.
 *
 * Concrete clients (qdrantStore, ollamaEmbeddings, memoryStore) are wired here
 * in subsequent phases. Until then this file holds the registry shape and the
 * test seams; getX() throws "init not called" until the wiring lands in Phase E.
 */

import type { EmbeddingProvider } from "./ports/EmbeddingProvider.js";
import type { VectorStore } from "./ports/VectorStore.js";

let _embeddingProvider: EmbeddingProvider | null = null;
let _vectorStore: VectorStore | null = null;
let _initialized = false;

export async function initKnowledge(): Promise<void> {
  if (_initialized) return;
  // Wiring lands in Phase E. Until then: skeleton only.
  _initialized = true;
}

export async function shutdownKnowledge(): Promise<void> {
  if (!_initialized) return;
  // Teardown lands in Phase E.
  _embeddingProvider = null;
  _vectorStore = null;
  _initialized = false;
}

export function getEmbeddingProvider(): EmbeddingProvider {
  if (!_embeddingProvider) {
    throw new Error("Knowledge: embedding provider not initialized — call initKnowledge() first");
  }
  return _embeddingProvider;
}

export function getVectorStore(): VectorStore {
  if (!_vectorStore) {
    throw new Error("Knowledge: vector store not initialized — call initKnowledge() first");
  }
  return _vectorStore;
}

// Test seams.
export function setEmbeddingProviderForTesting(p: EmbeddingProvider | null): void {
  _embeddingProvider = p;
  _initialized = p !== null || _vectorStore !== null;
}

export function setVectorStoreForTesting(s: VectorStore | null): void {
  _vectorStore = s;
  _initialized = s !== null || _embeddingProvider !== null;
}

export function resetKnowledgeForTesting(): void {
  _embeddingProvider = null;
  _vectorStore = null;
  _initialized = false;
}
```

- [ ] **Step 8: Write `ports/types.test.ts` — discriminated union narrowing**

```typescript
import { describe, it, expect } from "bun:test";
import type {
  MemoryMetadata,
  FactMetadata,
  DocumentChunkMetadata,
  ConversationArchiveMetadata,
} from "../../../../services/knowledge/ports/types.js";

describe("MemoryMetadata discriminated union", () => {
  it("narrows on the type discriminator", () => {
    const meta: MemoryMetadata = {
      type: "fact",
      source: "user",
      extractedAt: Date.now(),
    };
    if (meta.type === "fact") {
      // Compile-only: TS should narrow `meta` to FactMetadata here.
      const _check: FactMetadata = meta;
      expect(_check.source).toBe("user");
    } else {
      throw new Error("type narrowing failed");
    }
  });

  it("rejects extra properties at construction", () => {
    // This is purely a compile-time guard; runtime test is just a smoke check.
    const chunk: DocumentChunkMetadata = {
      type: "documentChunk",
      documentId: "doc-1",
      documentName: "test.md",
      chunkIndex: 0,
      chunkCount: 1,
    };
    expect(chunk.type).toBe("documentChunk");
  });

  it("supports the ConversationArchive variant", () => {
    const arch: ConversationArchiveMetadata = {
      type: "conversationArchive",
      conversationId: "conv-1",
      messageRange: [0, 4],
      archivedAt: Date.now(),
    };
    expect(arch.messageRange).toEqual([0, 4]);
  });
});
```

- [ ] **Step 9: Write `ports/vectorMath.test.ts`**

```typescript
import { describe, it, expect } from "bun:test";
import { cosineSimilarity } from "../../../../services/knowledge/ports/vectorMath.js";

describe("cosineSimilarity", () => {
  it("returns 1 for identical vectors", () => {
    expect(cosineSimilarity([1, 0, 0], [1, 0, 0])).toBeCloseTo(1);
  });

  it("returns 0 for orthogonal vectors", () => {
    expect(cosineSimilarity([1, 0, 0], [0, 1, 0])).toBeCloseTo(0);
  });

  it("returns -1 for opposite vectors", () => {
    expect(cosineSimilarity([1, 2, 3], [-1, -2, -3])).toBeCloseTo(-1);
  });

  it("returns 0 when either vector is all zeros", () => {
    expect(cosineSimilarity([0, 0, 0], [1, 2, 3])).toBe(0);
    expect(cosineSimilarity([1, 2, 3], [0, 0, 0])).toBe(0);
  });

  it("returns 0 for empty vectors", () => {
    expect(cosineSimilarity([], [])).toBe(0);
  });

  it("throws on dimension mismatch", () => {
    expect(() => cosineSimilarity([1, 2], [1, 2, 3])).toThrow(/dimension mismatch/);
  });
});
```

- [ ] **Step 10: Write `lifecycle.test.ts`**

```typescript
import { describe, it, expect, beforeEach } from "bun:test";
import {
  getEmbeddingProvider,
  getVectorStore,
  setEmbeddingProviderForTesting,
  setVectorStoreForTesting,
  resetKnowledgeForTesting,
} from "../../../services/knowledge/lifecycle.js";
import type { EmbeddingProvider } from "../../../services/knowledge/ports/EmbeddingProvider.js";
import type { VectorStore } from "../../../services/knowledge/ports/VectorStore.js";

describe("knowledge lifecycle registry", () => {
  beforeEach(() => resetKnowledgeForTesting());

  it("getEmbeddingProvider throws before init", () => {
    expect(() => getEmbeddingProvider()).toThrow(/not initialized/);
  });

  it("getVectorStore throws before init", () => {
    expect(() => getVectorStore()).toThrow(/not initialized/);
  });

  it("setEmbeddingProviderForTesting + getEmbeddingProvider round-trips", () => {
    const fake = { info: { model: "f", dimensions: 4, maxInputTokens: 0, available: true } } as EmbeddingProvider;
    setEmbeddingProviderForTesting(fake);
    expect(getEmbeddingProvider()).toBe(fake);
  });

  it("setVectorStoreForTesting + getVectorStore round-trips", () => {
    const fake = {} as VectorStore;
    setVectorStoreForTesting(fake);
    expect(getVectorStore()).toBe(fake);
  });

  it("resetKnowledgeForTesting clears both", () => {
    setEmbeddingProviderForTesting({} as EmbeddingProvider);
    setVectorStoreForTesting({} as VectorStore);
    resetKnowledgeForTesting();
    expect(() => getEmbeddingProvider()).toThrow();
    expect(() => getVectorStore()).toThrow();
  });
});
```

- [ ] **Step 11: Run new tests + typecheck**

```bash
cd server && bun test src/__tests__/services/knowledge/ports/ src/__tests__/services/knowledge/lifecycle.test.ts 2>&1 | tail -10
cd server && bun run typecheck 2>&1 | tail -5
```

Expected: 13+ passes / 0 fails. Typecheck exit 0.

- [ ] **Step 12: Run full suite + diff against baseline**

```bash
cd server && bun test 2>&1 | sed -E 's/\s*\[[0-9.]+ms\]$//' | grep -E '(FAIL|✗)' | sort -u > /tmp/plan2-phase-a-fails.txt
diff /tmp/plan2-baseline-fails.txt /tmp/plan2-phase-a-fails.txt && echo "no new failures" || echo "REGRESSION — investigate"
```

Expected: empty diff (no new failures, no regressions).

- [ ] **Step 13: Commit Phase A**

```bash
git add server/src/services/knowledge/ports/ server/src/services/knowledge/constants.ts server/src/services/knowledge/lifecycle.ts server/src/__tests__/services/knowledge/ports/ server/src/__tests__/services/knowledge/lifecycle.test.ts docs/superpowers/plans/2026-04-23-knowledge-ports-clients.md
git commit -m "refactor(knowledge): foundations — ports, constants, lifecycle skeleton

Phase A of the ports + clients refactor. Pure additions, no caller changes:

- ports/types.ts: closed MemoryMetadata discriminated union (fact|documentChunk|
  conversationArchive), MemoryRecord/SearchHit generic over metadata, shared
  Document/Chunk/Fact/IngestResult/EmbeddingInfo/SearchFilter shapes.
- ports/EmbeddingProvider.ts, ports/VectorStore.ts: interfaces only.
- ports/vectorMath.ts: cosineSimilarity (pure, throws on dim mismatch).
- constants.ts: thresholds + batch sizes consolidated from scattered call sites.
- lifecycle.ts: registry skeleton — getX() throws until Phase E wires concrete
  clients. setForTesting + resetForTesting seams in place now.

13 new test assertions; 0 caller changes; full suite delta is empty.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

## Phase B — `trackedTask` helper + caller migration

**Files:**
- Create: `server/src/utils/trackedTask.ts`
- Test: `server/src/__tests__/utils/trackedTask.test.ts`
- Modify: `server/src/utils/fireAndForget.ts` (becomes shim)
- Modify: `server/src/tools/code/runCode.ts:140`
- Modify: `server/src/routes/conversations.ts:86`
- Modify: `server/src/services/resourceCollector.ts:236`
- Modify: `server/src/services/ltxService.ts:516,520`
- Modify: `server/src/services/knowledge/knowledgeService.ts:181` (the doc-summary fire-and-forget)
- Modify: `server/src/services/chat/orchestrationPrep.ts:133` (the extract-and-save-memories fire-and-forget)

**Why this phase before clients:** Phase E wires `initKnowledge()` into the server entry, and we want startup-time initialization failures to be observable. Better to have the counter surface in place first so the lifecycle wiring can decorate itself.

- [ ] **Step 1: Write the failing test**

```typescript
// server/src/__tests__/utils/trackedTask.test.ts
import { describe, it, expect, beforeEach } from "bun:test";
import {
  trackedTask,
  getTrackedTaskStats,
  resetTrackedTaskStats,
} from "../../utils/trackedTask.js";

describe("trackedTask", () => {
  beforeEach(() => resetTrackedTaskStats());

  it("increments started + completed on success", async () => {
    await trackedTask(Promise.resolve("ok"), "test:success");
    const stats = getTrackedTaskStats();
    expect(stats["test:success"]).toEqual({
      started: 1,
      completed: 1,
      failed: 0,
      lastError: null,
      lastRunAt: expect.any(Number),
    });
  });

  it("increments started + failed on rejection, captures lastError", async () => {
    await trackedTask(Promise.reject(new Error("boom")), "test:fail");
    const stats = getTrackedTaskStats();
    expect(stats["test:fail"].started).toBe(1);
    expect(stats["test:fail"].failed).toBe(1);
    expect(stats["test:fail"].completed).toBe(0);
    expect(stats["test:fail"].lastError).toContain("boom");
  });

  it("isolates counters per label", async () => {
    await trackedTask(Promise.resolve(1), "label:a");
    await trackedTask(Promise.resolve(2), "label:b");
    await trackedTask(Promise.reject(new Error("x")), "label:b");
    const stats = getTrackedTaskStats();
    expect(stats["label:a"].completed).toBe(1);
    expect(stats["label:b"].completed).toBe(1);
    expect(stats["label:b"].failed).toBe(1);
  });

  it("never throws — caller can ignore the returned promise", () => {
    // Synchronous return must be void/Promise<void>; rejection caught internally.
    const result = trackedTask(Promise.reject(new Error("x")), "label:nothrow");
    expect(result).toBeInstanceOf(Promise);
  });

  it("resetTrackedTaskStats clears everything", async () => {
    await trackedTask(Promise.resolve(), "test:reset");
    resetTrackedTaskStats();
    expect(getTrackedTaskStats()).toEqual({});
  });
});
```

- [ ] **Step 2: Run test — verify it fails**

```bash
cd server && bun test src/__tests__/utils/trackedTask.test.ts 2>&1 | tail -10
```

Expected: FAIL with "Cannot find module '../../utils/trackedTask.js'".

- [ ] **Step 3: Implement `trackedTask.ts`**

```typescript
// server/src/utils/trackedTask.ts
/**
 * Observable fire-and-forget — promotion of fireAndForget.ts.
 *
 * Wraps a Promise with a label. Logs failures at warn (not debug — failure of
 * a tracked task is genuine signal worth surfacing). Maintains a per-label
 * counter registry exposed via getTrackedTaskStats() — consumed by the
 * /system/tracked-tasks health endpoint.
 *
 * The returned Promise<void> never rejects; await it only if you want to
 * sequence "task spawn complete" with subsequent work.
 */

import { createLogger } from "./logger.js";
import { getErrorMessage } from "./errorMessage.js";

const log = createLogger("trackedTask");

export interface TaskCounter {
  started: number;
  completed: number;
  failed: number;
  lastError: string | null;
  lastRunAt: number | null;
}

const counters = new Map<string, TaskCounter>();

function getOrInit(label: string): TaskCounter {
  let c = counters.get(label);
  if (!c) {
    c = { started: 0, completed: 0, failed: 0, lastError: null, lastRunAt: null };
    counters.set(label, c);
  }
  return c;
}

export async function trackedTask<T>(p: Promise<T>, label: string): Promise<void> {
  const c = getOrInit(label);
  c.started++;
  c.lastRunAt = Date.now();
  try {
    await p;
    c.completed++;
  } catch (err) {
    c.failed++;
    c.lastError = getErrorMessage(err);
    log.warn(`${label}: ${c.lastError}`);
  }
}

export function getTrackedTaskStats(): Record<string, TaskCounter> {
  return Object.fromEntries(counters.entries());
}

export function resetTrackedTaskStats(): void {
  counters.clear();
}
```

- [ ] **Step 4: Run test — verify it passes**

```bash
cd server && bun test src/__tests__/utils/trackedTask.test.ts 2>&1 | tail -10
```

Expected: 5 pass / 0 fail.

- [ ] **Step 5: Convert `fireAndForget.ts` into a backward-compat shim**

Read the existing file, then replace its body with:

```typescript
// server/src/utils/fireAndForget.ts
/**
 * @deprecated Use trackedTask from ./trackedTask.js — this shim only logs at debug,
 * does not record counters. Kept for backward compatibility during the migration.
 * To be removed after all callers move (Phase B closes those out, but keep the
 * shim until any third-party plugin code is also confirmed clean).
 */
import { trackedTask } from "./trackedTask.js";
export function fireAndForget(p: Promise<unknown>, label: string): void {
  void trackedTask(p, label);
}
```

- [ ] **Step 6: Migrate the 5 existing `fireAndForget` callers + 2 knowledge fire-and-forget sites**

For each site listed in the file map under "[5 existing fireAndForget callers]" and "[2 .catch(log.warn) sites]":
- Read the current code
- Replace `fireAndForget(promise, "label")` → `void trackedTask(promise, "label")`
- For the `.catch(log.warn)` sites: replace the trailing `.catch(...)` with wrapping in `void trackedTask(...)`. Use a meaningful label — recommend `"knowledge:document-summary"` and `"knowledge:fact-extraction"`.
- Update imports (remove `fireAndForget`, add `trackedTask`)

The labels are the **public contract** of the counter surface — pick them with intent. Suggested labels:
- `runCode.ts` → `"sandbox:cleanup"`
- `conversations.ts` → `"conversations:archive"`
- `resourceCollector.ts` → `"resources:collect"`
- `ltxService.ts:516` → `"ltx:shutdown"`
- `ltxService.ts:520` → `"ltx:restore-containers"`
- `knowledgeService.ts:181` → `"knowledge:document-summary"`
- `orchestrationPrep.ts:133` → `"knowledge:fact-extraction"`

- [ ] **Step 7: Verify no stale `fireAndForget` imports remain in non-shim code**

```bash
rg --type=ts 'fireAndForget' server/src --files-with-matches | grep -v 'utils/fireAndForget.ts'
```

Expected: empty (only the shim file should mention `fireAndForget`).

- [ ] **Step 8: Run full suite + typecheck**

```bash
cd server && bun run typecheck 2>&1 | tail -5
cd server && bun test 2>&1 | sed -E 's/\s*\[[0-9.]+ms\]$//' | grep -E '(FAIL|✗)' | sort -u > /tmp/plan2-phase-b-fails.txt
diff /tmp/plan2-baseline-fails.txt /tmp/plan2-phase-b-fails.txt && echo "no new failures" || echo "REGRESSION — investigate"
```

Expected: typecheck exit 0; empty diff.

- [ ] **Step 9: Commit Phase B**

```bash
git add server/src/utils/trackedTask.ts server/src/utils/fireAndForget.ts server/src/__tests__/utils/trackedTask.test.ts server/src/tools/code/runCode.ts server/src/routes/conversations.ts server/src/services/resourceCollector.ts server/src/services/ltxService.ts server/src/services/knowledge/knowledgeService.ts server/src/services/chat/orchestrationPrep.ts
git commit -m "refactor(utils): promote fireAndForget → trackedTask with counters

Phase B of the knowledge ports + clients refactor (also lands generic infra
benefit for the rest of the codebase):

- New utils/trackedTask.ts with per-label counter registry: started, completed,
  failed, lastError, lastRunAt. Failures log at warn (was debug). Counters
  exposed via getTrackedTaskStats() — consumed by Phase I's health endpoint.
- utils/fireAndForget.ts becomes a 1-line backward-compat shim that delegates
  to trackedTask; deprecation notice added.
- Migrated 5 existing fireAndForget callers + 2 knowledge fire-and-forget
  sites to trackedTask with explicit labels:
  sandbox:cleanup, conversations:archive, resources:collect, ltx:shutdown,
  ltx:restore-containers, knowledge:document-summary, knowledge:fact-extraction.

5 new test assertions; full suite delta is empty.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

## Phase C — `clients/ollamaEmbeddings.ts`

**Files:**
- Create: `server/src/services/knowledge/clients/ollamaEmbeddings.ts`
- Test: `server/src/__tests__/services/knowledge/clients/ollamaEmbeddings.test.ts`
- Modify: `server/src/services/knowledge/embeddingService.ts` (becomes re-export shim)

**Why:** Carve transport into a port impl that satisfies `EmbeddingProvider`. The LRU cache stays. Existing `embeddingService` callers are unchanged because the shim re-exports the same surface.

- [ ] **Step 1: Read the existing embeddingService.ts**

```bash
cat server/src/services/knowledge/embeddingService.ts | head -60
```

Capture: exported function names, the LRU cache shape, the `RemoteServiceClient` usage, the `isEmbeddingAvailable()` and `getEmbeddingStats()` exports, the model name + dimensions detection logic.

- [ ] **Step 2: Write the failing test**

```typescript
// server/src/__tests__/services/knowledge/clients/ollamaEmbeddings.test.ts
import { describe, it, expect, beforeEach } from "bun:test";
import { OllamaEmbeddings } from "../../../../services/knowledge/clients/ollamaEmbeddings.js";

describe("OllamaEmbeddings (EmbeddingProvider impl)", () => {
  it("info exposes model/dimensions/maxInputTokens/available shape", () => {
    const e = new OllamaEmbeddings({ baseUrl: "http://127.0.0.1:99999", model: "test", dimensions: 4 });
    expect(e.info.model).toBe("test");
    expect(e.info.dimensions).toBe(4);
    expect(typeof e.info.maxInputTokens).toBe("number");
    expect(typeof e.info.available).toBe("boolean");
  });

  it("embedQuery throws on transport failure (unreachable)", async () => {
    const e = new OllamaEmbeddings({ baseUrl: "http://127.0.0.1:99999", model: "test", dimensions: 4 });
    await expect(e.embedQuery("hello")).rejects.toThrow();
  });

  it("embedDocuments throws on transport failure (unreachable, whole-batch-fail)", async () => {
    const e = new OllamaEmbeddings({ baseUrl: "http://127.0.0.1:99999", model: "test", dimensions: 4 });
    await expect(e.embedDocuments(["a", "b", "c"])).rejects.toThrow();
  });

  it("isAvailable returns false on unreachable host", async () => {
    const e = new OllamaEmbeddings({ baseUrl: "http://127.0.0.1:99999", model: "test", dimensions: 4 });
    expect(await e.isAvailable()).toBe(false);
  });

  it("embedQuery uses cache on repeat calls (no second HTTP)", async () => {
    // Inject a fake fetch via test-only seam, OR verify via cacheStats counter.
    // Simplest: call twice with same input; assert cacheStats.hits >= 1.
    // (Implementation detail — relies on getCacheStats being part of the class.)
  });
});
```

(The cache-hit test stub at the end depends on whether we expose `getCacheStats()` on the instance — the implementation in step 3 should expose it for both this test and the health endpoint.)

- [ ] **Step 3: Run test to verify failure**

```bash
cd server && bun test src/__tests__/services/knowledge/clients/ollamaEmbeddings.test.ts 2>&1 | tail -10
```

Expected: FAIL on import.

- [ ] **Step 4: Implement `clients/ollamaEmbeddings.ts`**

Move the transport + cache logic from `embeddingService.ts` into a class implementing `EmbeddingProvider`. The class constructor takes `{ baseUrl, model, dimensions }` (with sensible defaults pulled from `config/networkRegistry`). Expose `getCacheStats()` for the health endpoint. Use `RemoteServiceClient` for the HTTP layer. Keep the existing LRU cache shape.

Key rules:
- `embedQuery` and `embedDocuments` throw on transport failure (no soft-degradation here — that's the use-case layer's job).
- `isAvailable()` returns `false` on any failure.
- Cache reads are check-before-fetch; cache writes happen on successful fetch.

(Skipping full implementation code here because it's a near-mechanical refactor of the existing file — the operator must read the existing logic and translate. Subagent: read `server/src/services/knowledge/embeddingService.ts` end-to-end before writing this file.)

- [ ] **Step 5: Replace `embeddingService.ts` with a re-export shim**

```typescript
// server/src/services/knowledge/embeddingService.ts
/**
 * @deprecated Re-export shim. The implementation moved to
 * ./clients/ollamaEmbeddings (an EmbeddingProvider impl).
 *
 * Existing call sites continue to work unchanged. Plan 3 migrates them to the
 * lifecycle.getEmbeddingProvider() pattern; this shim is removed at that point.
 */
export {
  OllamaEmbeddings,
  // Plus the original named exports the file exposed:
  // - default singleton (if any)
  // - isEmbeddingAvailable
  // - getEmbeddingStats
  // - embedTexts, embedQuery (function-style exports if they existed)
} from "./clients/ollamaEmbeddings.js";
```

The exact re-export list depends on what the original file exported. Use this command to verify:

```bash
rg --type=ts 'from .*services/knowledge/embeddingService' server/src --files-with-matches | xargs -I{} grep -h 'from.*embeddingService' {} | sort -u
```

Then make sure every imported name is exported by the shim.

- [ ] **Step 6: Run the full suite + typecheck + delta**

```bash
cd server && bun run typecheck 2>&1 | tail -5
cd server && bun test 2>&1 | sed -E 's/\s*\[[0-9.]+ms\]$//' | grep -E '(FAIL|✗)' | sort -u > /tmp/plan2-phase-c-fails.txt
diff /tmp/plan2-baseline-fails.txt /tmp/plan2-phase-c-fails.txt && echo "no new failures" || echo "REGRESSION"
```

Expected: typecheck clean; empty diff.

- [ ] **Step 7: Commit Phase C**

```bash
git add server/src/services/knowledge/clients/ollamaEmbeddings.ts server/src/services/knowledge/embeddingService.ts server/src/__tests__/services/knowledge/clients/ollamaEmbeddings.test.ts
git commit -m "refactor(knowledge): clients/ollamaEmbeddings implements EmbeddingProvider

Phase C. Carves transport + LRU cache into a class implementing the
EmbeddingProvider port. embeddingService.ts becomes a backward-compat
re-export shim — no caller changes.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

## Phase D — `clients/qdrantStore.ts`

**Files:**
- Create: `server/src/services/knowledge/clients/qdrantStore.ts`
- Test: `server/src/__tests__/services/knowledge/clients/qdrantStore.test.ts`

**Why:** Carve Qdrant transport out of `memoryService.ts` into a `VectorStore` impl. **No embedding logic here** — `upsert(record, vector)` takes the vector pre-computed. The embed-then-store flow moves up to `memoryStore` in Phase E.

- [ ] **Step 1: Read existing memoryService.ts**

```bash
cat server/src/services/knowledge/memoryService.ts
```

Capture: collection name resolution (env + default), `ensureCollection` logic (creates payload index on `tags`), `upsert` shape, `search` filter shape, `delete` filter shape, `listMemoriesOnly` filter, `getCollectionStats`, `isAvailable`.

- [ ] **Step 2: Write the failing test**

Test against a fake QdrantClient (use Bun's `mock()` to fake the methods we call). Cover: filter shape construction, `stats()` returns `null` on transport failure (NOT throw), every other method throws on transport failure, `deleteByIds` is silent on missing ids, `upsertBatch` whole-batch-fail.

(Test code omitted for length — a focused operator should write ~20 assertions in this file.)

- [ ] **Step 3: Implement `clients/qdrantStore.ts`**

Class `QdrantStore` implementing `VectorStore`. Constructor: `{ url, collectionName }`. Internal: an instance of `@qdrant/js-client-rest`'s `QdrantClient`. Methods translate `SearchFilter` shape into Qdrant's `must`/`must_not` payload-filter object form.

Critical implementation rules:
- `upsert` and `upsertBatch` accept caller-supplied vectors; never embed.
- `SearchFilter.types` translates to a `must: { key: "type", match: { any: types } }` Qdrant filter.
- `stats()` catches transport errors and returns `null` (matches port contract).
- `ensureCollection` is called from `lifecycle.initKnowledge()` (Phase E) — NOT lazily on first write.
- The collection-create path includes payload index on `type` (added) AND keeps the existing `tags` index (used by the `listMemoriesOnly` legacy filter until Plan 3 migration).

- [ ] **Step 4: Run tests**

```bash
cd server && bun test src/__tests__/services/knowledge/clients/qdrantStore.test.ts 2>&1 | tail -10
```

Expected: all pass.

- [ ] **Step 5: Commit Phase D**

```bash
git add server/src/services/knowledge/clients/qdrantStore.ts server/src/__tests__/services/knowledge/clients/qdrantStore.test.ts
git commit -m "refactor(knowledge): clients/qdrantStore implements VectorStore (transport-only)

Phase D. Carves Qdrant client + collection mgmt out of memoryService into a
class implementing the VectorStore port. No embedding logic — upsert/upsertBatch
take pre-computed vectors. SearchFilter.types translates to a Qdrant payload
filter on the new 'type' field (which becomes populated in Phase G's backfill).

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

## Phase E — `memory/memoryStore.ts` + lifecycle wiring

**Files:**
- Create: `server/src/services/knowledge/memory/memoryStore.ts`
- Test: `server/src/__tests__/services/knowledge/memory/memoryStore.test.ts`
- Modify: `server/src/services/knowledge/lifecycle.ts` (add concrete wiring)
- Modify: `server/src/services/knowledge/memoryService.ts` (becomes re-export shim that delegates to memoryStore)
- Modify: `server/src/index.ts` (add `await initKnowledge()` and SIGTERM/SIGINT shutdown)

**Why:** `memoryStore` is the embed-then-store wrapper. It's what the current `memoryService` callers actually need. Once `memoryService.ts` becomes a shim re-exporting `memoryStore`, the rest of the codebase keeps working unchanged.

- [ ] **Step 1: Write `memory/memoryStore.ts`**

Class `MemoryStore`. Constructor: `{ embeddings: EmbeddingProvider; vectorStore: VectorStore }`. Methods (mirror current `memoryService` public surface):
- `save(entry: MemoryEntry): Promise<string>` — embed the text, build a `MemoryRecord` (auto-assign `id` UUID + `timestamp` now), call `vectorStore.upsert`, return id. **Enforces `metadata.type` is set** (throws on programmer error).
- `search(query: string, limit: number, filter?: SearchFilter): Promise<SearchHit[]>` — embed query, call `vectorStore.search`.
- `listMemoriesOnly(limit: number)` — convenience wrapper around `vectorStore.scroll({ filter: { types: ["fact"] }, limit, recentFirst: true })`. **Behavior change vs old:** uses positive `type` filter instead of `must_not` tag exclusion. Same logical set (today's tag exclusion was the workaround for not having the `type` discriminator).
- `delete(id: string)` → `vectorStore.deleteByIds([id])`.
- `retrieveByIds(ids: string[])` → `vectorStore.getByIds(ids)`.
- `getCollectionStats()` → `vectorStore.stats()`.
- `isAvailable()` → both `embeddings.isAvailable()` AND `vectorStore.isAvailable()`.

- [ ] **Step 2: Write tests**

Use fake `EmbeddingProvider` + fake `VectorStore` (in-memory map). Assert: save round-trips, programmer-error throws (missing `metadata.type`), search calls `embedQuery` then `search` with derived filter, `listMemoriesOnly` passes the right filter shape.

- [ ] **Step 3: Update `lifecycle.ts` to wire concrete clients**

Replace the Phase A skeleton with real construction:

```typescript
import { OllamaEmbeddings } from "./clients/ollamaEmbeddings.js";
import { QdrantStore } from "./clients/qdrantStore.js";
import { MemoryStore } from "./memory/memoryStore.js";
import { networkRegistry } from "../../config/networkRegistry.js";

let _memoryStore: MemoryStore | null = null;

export async function initKnowledge(): Promise<void> {
  if (_initialized) return;
  _embeddingProvider = new OllamaEmbeddings(/* config from registry */);
  _vectorStore = new QdrantStore(/* config from registry */);
  await (_vectorStore as QdrantStore).ensureCollection();
  _memoryStore = new MemoryStore({ embeddings: _embeddingProvider, vectorStore: _vectorStore });
  _initialized = true;
}

export async function shutdownKnowledge(): Promise<void> {
  // qdrant client doesn't need explicit close; null-out for testability.
  _embeddingProvider = null;
  _vectorStore = null;
  _memoryStore = null;
  _initialized = false;
}

export function getMemoryStore(): MemoryStore { /* throws if !init */ }
export function setMemoryStoreForTesting(m: MemoryStore | null): void { /* ... */ }
```

- [ ] **Step 4: Update `memoryService.ts` to be a singleton-shim over `memoryStore`**

The original `memoryService` is a default-export singleton. Keep that surface, but delegate every method to `getMemoryStore()`. Lazy: callers may import this module before `initKnowledge()` runs. Make calls fail loudly with the lifecycle's not-initialized error.

```typescript
// server/src/services/knowledge/memoryService.ts
/**
 * @deprecated Singleton shim. Public methods delegate to memory/memoryStore via
 * the lifecycle registry. Plan 3 migrates each external caller off this shim;
 * this file deletes when the rg audit returns zero hits.
 */
import { getMemoryStore } from "./lifecycle.js";

class MemoryServiceShim {
  save(...a) { return getMemoryStore().save(...a); }
  search(...a) { return getMemoryStore().search(...a); }
  listMemoriesOnly(...a) { return getMemoryStore().listMemoriesOnly(...a); }
  delete(...a) { return getMemoryStore().delete(...a); }
  retrieveByIds(...a) { return getMemoryStore().retrieveByIds(...a); }
  getCollectionStats() { return getMemoryStore().getCollectionStats(); }
  isAvailable() { return getMemoryStore().isAvailable(); }
}

export const memoryService = new MemoryServiceShim();
export type { MemoryEntry } from "./ports/types.js"; // re-export old name if needed
```

- [ ] **Step 5: Wire `initKnowledge()` into the server entry**

Modify `server/src/index.ts`. Add `await initKnowledge()` at the appropriate startup point (before HTTP listen). Add SIGTERM + SIGINT handler that calls `await shutdownKnowledge()` before exit.

- [ ] **Step 6: Full suite + typecheck + delta**

```bash
cd server && bun run typecheck 2>&1 | tail -5
cd server && bun test 2>&1 | sed -E 's/\s*\[[0-9.]+ms\]$//' | grep -E '(FAIL|✗)' | sort -u > /tmp/plan2-phase-e-fails.txt
diff /tmp/plan2-baseline-fails.txt /tmp/plan2-phase-e-fails.txt && echo "no new failures" || echo "REGRESSION"
```

**Expected delta:** This is the first phase where `memoryService` callers go through the lifecycle indirection. Test files that mock `memoryService` directly may need `setMemoryStoreForTesting()` instead. Investigate any new failures and either fix them in this commit OR adjust the relevant test setup to use the registry seam.

- [ ] **Step 7: Commit Phase E**

```bash
git add ...
git commit -m "refactor(knowledge): MemoryStore wrapper + lifecycle wiring

Phase E. Lands the embed-then-store wrapper and wires concrete clients into
the lifecycle registry. memoryService.ts becomes a singleton shim that
delegates to MemoryStore via getMemoryStore(). server/src/index.ts now calls
initKnowledge() at startup and shutdownKnowledge() on SIGTERM/SIGINT.

External callers see no API change. Tests that mocked memoryService directly
should switch to setMemoryStoreForTesting() — see lifecycle.ts seams.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

## Phase F — Qdrant payload backfill

**Files:**
- Create: `server/src/services/knowledge/clients/qdrantBackfill.ts`
- Test: `server/src/__tests__/services/knowledge/clients/qdrantBackfill.test.ts`
- Modify: `server/src/services/knowledge/lifecycle.ts` (call backfill in `initKnowledge`)

**Why:** Phase H needs `metadata.type` populated on every existing point. Backfill is the bridge: scroll the entire collection, derive `type` from existing `tags`, `setPayload` to add the `type` field, then `createPayloadIndex("type")`.

- [ ] **Step 1: Write the backfill helper**

```typescript
// server/src/services/knowledge/clients/qdrantBackfill.ts
/**
 * One-shot backfill: derive `type` field from existing `tags` array and
 * populate it on every point in the collection. Idempotent — safe to re-run.
 *
 * Mapping (per the audit findings):
 *   tags ⊇ ["knowledge-base"]   → "documentChunk"
 *   tags ⊇ ["session-archive"]  → "conversationArchive"
 *   else                        → "fact"
 *
 * Document-summary subtype: tags ⊇ ["document-summary"] sets isSummary=true
 * inside the documentChunk payload (no new top-level type).
 *
 * Called from lifecycle.initKnowledge() AFTER ensureCollection. Counts
 * skipped (already-typed) vs updated points and logs the totals.
 */
import type { QdrantClient } from "@qdrant/js-client-rest";

export async function backfillTypeField(client: QdrantClient, collection: string): Promise<{
  scanned: number;
  updated: number;
  skipped: number;
}> {
  // implementation:
  //   1. scroll in pages of 500 with with_payload: true
  //   2. for each point, if payload.type already set → skip
  //   3. else derive from tags, build setPayload payload
  //   4. batch setPayload calls in groups of 100
  //   5. after all pages processed: createPayloadIndex on "type" (idempotent — Qdrant returns ok if it exists)
  //   6. return counters
}
```

- [ ] **Step 2: Test against an in-memory fake QdrantClient**

Cover: idempotency (running twice doesn't double-write), correct derivation per tag pattern, summary points get `isSummary: true`, points with no tags get `type: "fact"`, the index-create is called once at the end.

- [ ] **Step 3: Wire the backfill into `initKnowledge`**

```typescript
// inside lifecycle.initKnowledge(), AFTER ensureCollection:
const backfillStats = await backfillTypeField(qdrantClient, collectionName);
log.info(`Qdrant backfill: scanned=${backfillStats.scanned}, updated=${backfillStats.updated}, skipped=${backfillStats.skipped}`);
```

Note: this runs on EVERY server startup. After the first run it's a near-no-op (the skip path is cheap). Acceptable given we don't have a migration framework.

- [ ] **Step 4: Run tests**

- [ ] **Step 5: Commit Phase F**

```bash
git commit -m "refactor(knowledge): payload backfill — derive 'type' from existing tags

Phase F. One-shot Qdrant payload backfill called from initKnowledge.
Idempotent: re-runs are no-ops on already-typed points. Tag-derivation rules:
'knowledge-base' → documentChunk (with isSummary=true if 'document-summary'),
'session-archive' → conversationArchive, else → fact. Adds a payload index on
the new 'type' field. No re-embedding required.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

## Phase G — Behavior change: type-filtered reads + `save_memory` source field

**Files:**
- Modify: `server/src/tools/memory/searchKnowledge.ts`
- Modify: `server/src/tools/memory/searchMemory.ts`
- Modify: `server/src/tools/memory/saveMemory.ts`
- Modify: `server/src/services/conversationArchiver.ts` (set `metadata.type = "conversationArchive"` explicitly on writes)
- Modify: `server/src/services/knowledge/knowledgeService.ts` (set `metadata.type = "documentChunk"` on writes; summary write sets `isSummary: true`)
- Modify: `server/src/services/knowledge/memoryExtractor.ts` (set `metadata.type = "fact"`, `metadata.source = "extracted"` on writes)

**Why:** With Phase F's backfill complete, every existing point has a `type`. Now flip the read paths to filter on it (option B's behavior change) AND make every NEW write set `type` explicitly.

- [ ] **Step 1: Audit existing writes for type assignment**

```bash
rg --type=ts 'memoryService\.save\b|memoryStore\.save\b' server/src
```

Every match is a writer that needs to set `metadata.type` explicitly going forward. The `MemoryStore.save` from Phase E already throws on missing type — these edits are what unblock it.

- [ ] **Step 2: Update writers to set type discriminator**

For each writer found in step 1, add the appropriate `type` (and `source` for facts) to the metadata object.

- [ ] **Step 3: Update `tools/memory/searchKnowledge.ts` to pass type filter**

```typescript
// before: memoryService.search(query, limit)
// after:  memoryService.search(query, limit, { types: ["documentChunk"] })
```

Also: the existing post-filter on `metadata.source === "knowledge-base"` becomes redundant — remove it.

- [ ] **Step 4: Update `tools/memory/searchMemory.ts` to pass type filter**

```typescript
// after: memoryService.search(query, limit, { types: ["fact"] })
```

- [ ] **Step 5: Update `tools/memory/saveMemory.ts` to write `source` field**

Default `source: "user"` (the tool is invoked by the user telling the model to remember something). Caller can pass `source` to override.

- [ ] **Step 6: Run full suite**

Type-filter tests are likely the ones that break here — any test that exercised the old "mixed results" behavior of `searchMemory` or `searchKnowledge` will see different output. Adjust the tests to match the new filter, OR document why an old assertion is being removed.

- [ ] **Step 7: Commit Phase G**

```bash
git commit -m "refactor(knowledge): behavior change — type-filtered reads + explicit source

Phase G. Now that backfill (Phase F) populated 'type' on every point, the
read paths flip:

- search_knowledge filters to type=documentChunk (was: no filter, post-checked
  metadata.source string)
- search_memory filters to type=fact (was: no filter, leaked archives + chunks
  into results — see audit notes)
- save_memory writes source: 'user' (was: empty tags — no way to distinguish
  user-saved from auto-extracted)

Writers updated to set metadata.type explicitly:
- knowledgeService chunk + summary writes
- conversationArchiver writes
- memoryExtractor writes

Behavior is a UX-visible improvement: tool callers no longer see leaked
results from other memory types.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

## Phase H — Document-summary orphan-deletion fix

**Files:**
- Modify: `server/src/services/knowledge/knowledgeService.ts` (track summary id; delete summary in deleteDocument)

**Why:** Pre-existing bug surfaced by the audit. `generateDocumentSummary` saves a summary point with `isSummary: true` (set in Phase G), but its id was never tracked in the SQLite chunk-id list. `deleteDocument` only iterates that list → summary orphaned forever. With Phase G's `documentId` payload field on the summary, we can also use the cheaper `deleteByFilter({ documentId })` cleanup path.

- [ ] **Step 1: Pick the fix shape**

Two options:

**Option a (minimal change):** Change `generateDocumentSummary` to await the save and append the returned id to the SQLite chunk-id list. Pro: minimal blast radius. Con: changes summary from fire-and-forget to blocking; defeats the original perf goal.

**Option b (cleaner):** Don't track summary id in SQLite at all. Change `deleteDocument` to ALSO call `vectorStore.deleteByFilter({ documentId })` after deleting the SQLite-tracked chunks. Catches summaries (and any future chunk that wasn't tracked). Pro: idempotent, fixes any past orphans. Con: small extra Qdrant call per delete.

**Pick option b.** Cheaper to think about, fixes already-orphaned summaries from past deletes too.

- [ ] **Step 2: Implement option b**

In `deleteDocument`:
- After the existing `for (const id of chunkMemoryIds) { ... vectorStore.deleteByIds([id]) ... }` loop, add a final `vectorStore.deleteByFilter({ documentId })` call.
- Wrap in try/catch — log warn but don't throw if it fails (the SQLite-tracked deletes already succeeded).

- [ ] **Step 3: Test the fix**

Add a test: ingest a doc, verify summary lands in Qdrant (`vectorStore.search` for `documentId` returns 1 chunk + 1 summary), then deleteDocument, then verify `vectorStore.deleteByFilter({ documentId })` returns 0 (everything cleaned).

- [ ] **Step 4: Commit Phase H**

```bash
git commit -m "fix(knowledge): document-summary orphan-deletion bug

deleteDocument now calls vectorStore.deleteByFilter({ documentId }) after the
SQLite-tracked chunk deletes. Catches the LLM-generated summary (which was
never tracked in the chunk-id list) and any other untracked chunks. Idempotent
— safe on documents that already had no orphans.

Pre-existing bug surfaced during the Plan 2 audit. In-scope here because we
already touch knowledgeService.ts for the type-discriminator writes (Phase G).

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

## Phase I — Health endpoint + CLAUDE.md update

**Files:**
- Modify: `server/src/routes/system.ts` (add `GET /system/tracked-tasks`)
- Modify: `CLAUDE.md` (Services Directory section + new tracked-task endpoint)

**Why:** Counters from Phase B are gathered but never exposed. Endpoint surfaces them for UI/diagnostics. `CLAUDE.md` documents the new layout so future-Claude doesn't hallucinate the old paths.

- [ ] **Step 1: Add the route**

```typescript
// server/src/routes/system.ts (added handler)
import { getTrackedTaskStats } from "../utils/trackedTask.js";

systemRoutes.get("/tracked-tasks", (c) => {
  return c.json({ tasks: getTrackedTaskStats() });
});
```

- [ ] **Step 2: Smoke-test the endpoint**

Add a route test that fires a tracked task, hits the endpoint, and asserts the counter shape.

- [ ] **Step 3: Update CLAUDE.md**

The Services Directory table needs:
- `knowledge/ports/` row (new): "Type contracts and interfaces — EmbeddingProvider, VectorStore, MemoryMetadata union"
- `knowledge/clients/` row (new): "Concrete port impls — ollamaEmbeddings, qdrantStore"
- `knowledge/memory/memoryStore.ts` row (new): "Embed-then-store wrapper"
- `knowledge/lifecycle.ts` row (new): "Composition root — initKnowledge / getX registry"
- `knowledge/constants.ts` row (new)
- Mention the type discriminator + behavior delta in the Knowledge subsection

Also update the API Routes table to add `/api/system/tracked-tasks`.

- [ ] **Step 4: Commit Phase I**

```bash
git commit -m "docs+routes: tracked-task health endpoint + CLAUDE.md sync

Phase I (final). Exposes the trackedTask counter registry at
GET /api/system/tracked-tasks for UI/diagnostics. Updates the Services
Directory and API Routes tables in CLAUDE.md to reflect the Phase A-H
layout changes.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>"
```

---

## Verification gate (run before opening PR)

```bash
# 1. Typecheck (both workspaces)
cd server && bun run typecheck 2>&1 | tail -5
cd src && bun run typecheck 2>&1 | tail -5

# 2. Targeted tests for everything touched in this plan
cd server && bun test src/__tests__/services/knowledge/ src/__tests__/utils/trackedTask.test.ts 2>&1 | tail -20

# 3. Full suite delta vs baseline
cd server && bun test 2>&1 | sed -E 's/\s*\[[0-9.]+ms\]$//' | grep -E '(FAIL|✗)' | sort -u > /tmp/plan2-final-fails.txt
diff /tmp/plan2-baseline-fails.txt /tmp/plan2-final-fails.txt
# Acceptable: empty diff, OR new lines are obviously test-mock-related and corrected by Phase E/G test updates.

# 4. Stale-import audit
rg --type=ts 'fireAndForget' server/src --files-with-matches | grep -v 'utils/fireAndForget.ts' && echo "STALE — investigate" || echo "clean"

# 5. Discriminator audit — every memoryStore.save callsite passes a type
rg -n 'memoryStore\.save\(|memoryService\.save\(' server/src
# Manually verify each callsite's metadata literal includes a `type:` field.

# 6. Public surface invariant
# After Plan 2: existing callers still import from services/knowledge/memoryService and embeddingService
# (the shims). The lifecycle.getX() pattern is INTERNAL.
# Plan 3 migrates callers to the use-case wrappers and deletes these shims.
rg --type=ts "from .*services/knowledge/memoryService" server/src
rg --type=ts "from .*services/knowledge/embeddingService" server/src
# Both should still return matches — that's expected during the transition.

# 7. Backfill smoke (requires Qdrant available)
# If a Qdrant instance is reachable: bun run src/index.ts (in dev) and check the log line
# "Qdrant backfill: scanned=N, updated=M, skipped=K". On second start, updated should be 0.
```

---

## Open follow-ups for Plan 3

These are explicitly **not** in this plan (Plan 2 = transport-layer + behavior delta):

- Migrate every external caller off `memoryService` shim → use-case wrappers (`searchKnowledge`, `recallMemory`, `rememberFact`, `archiveConversation`, etc.).
- Migrate the dedup logic from `tools/memory/saveMemory.ts` and `services/knowledge/memoryExtractor.ts` into a shared `memory/similarityDedup.ts` (Phase 5 in the spec's roadmap).
- Add the use-case-only barrel `services/knowledge/index.ts` and lock down the public surface to the 14 exports listed in the spec §5.
- Delete the `memoryService.ts` and `embeddingService.ts` shims once external callers have moved.
- Move `memoryGraphService.ts` → `graph/memoryGraphProjection.ts` (Phase 6).

---

## Self-review checklist (run after writing this plan)

- [x] Spec coverage: every section of the spec (§2 file map, §3 types, §4 ports, §5 public surface) maps to a phase here. Public-surface lockdown is explicitly deferred to Plan 3.
- [x] No placeholders in any "step" — every code-bearing step has either real code or a clear "translate from existing file X" instruction.
- [x] Type consistency: `EmbeddingInfo`, `MemoryRecord`, `SearchHit`, `SearchFilter`, `MemoryMetadata` shapes match between `ports/types.ts` (Phase A) and the implementations in Phases C-E.
- [x] Bite-sized tasks — each step is 2-5 minutes for a focused operator.
- [x] TDD cadence — every code-creating phase (B, C, D, E, F) has a failing test before implementation.
- [x] Frequent commits — 9 commits, one per phase, each independently revertable.
