# Knowledge Service Refactor Plan

**Date:** 2026-04-22
**Scope:** `server/src/services/knowledge/` (8 files, 2091 lines) and its callers
**Status:** Draft — awaiting approval before any code changes

---

## 1. Why now

The `knowledge/` module accreted three independent concerns in one folder:

1. **Document RAG** — ingest → chunk → embed → store → retrieve
2. **Persistent memory** — LLM-extracted facts with similarity-based dedup/upsert
3. **Memory graph** — entity/group projection for the 3D viz

It also carries a thin Meilisearch client (`searchService.ts`) that no knowledge code consumes — only `tools/web/*` does. The combined surface has begun to drift:

- The `knowledgeService` facade has grown to **431 lines / 14 public exports**, mixing route-layer constants, ingest orchestration, async fire-and-forget summaries, and pass-through delete helpers.
- `tools/memory/saveMemory.ts` reimplements similarity-dedup with its own threshold (`0.65`) while `memoryExtractor.ts` uses a different one (`0.35`) — no shared constant or utility.
- Module-level singletons (`memoryService`, `searchService`, `client`, `store`) initialize on import with no shared lifecycle/shutdown contract.
- Two fire-and-forget paths (summary generation, memory extraction) silently swallow failures.
- All metadata is `Record<string, unknown>`, so callers like `searchKnowledge` cast `r.metadata?.documentName as string | undefined` at call sites.

A focused refactor now is cheaper than after the next major feature lands on top of these seams.

## 2. Current layout (as-is)

```
server/src/services/knowledge/
├── knowledgeService.ts     431  ingest facade + chat export + route constants
├── memoryService.ts        352  Qdrant client + collection mgmt + embed-on-write
├── memoryGraphService.ts   334  3D-viz projection
├── embeddingService.ts     277  Ollama embeddings + LRU cache
├── memoryExtractor.ts      246  LLM fact distillation + novelty dedup
├── searchService.ts        164  Meilisearch client (only used by tools/web/)
├── documentChunker.ts      148  pure chunking
└── knowledgeIndex.ts       139  SQLite metadata + dedup hash index
```

External callers:

| Caller | Imports |
|---|---|
| `routes/knowledge.ts` | `knowledgeService.*`, `memoryService.*` |
| `routes/system.ts` | `memoryGraphService`, `memoryService`, `embeddingService` |
| `tools/memory/searchKnowledge.ts` | `memoryService.search` (direct, casts metadata) |
| `tools/memory/saveMemory.ts` | `memoryService.search`/`save`/`delete` (own dedup) |
| `tools/memory/searchMemory.ts` | `memoryService.search` |
| `tools/web/searchWebIndex.ts` | `searchService` (only knowledge file used here) |
| `services/chat/orchestrationPrep.ts` | `extractAndSaveMemories` (fire-and-forget) |
| `services/chat/contextBuilders.ts` | `memoryService.search` |
| `services/conversationArchiver.ts` | `memoryService.save` |

## 3. Findings (from audit)

Top debt items, ranked by impact:

1. **Hidden dedup logic split across two callers** — `saveMemory` tool reimplements similarity-replace at `0.65`; `memoryExtractor` runs novelty-dedup at `0.35`; `knowledgeService` deduplicates by SHA-256. Three semantics, three thresholds, no shared utility.
2. **`knowledgeService` is becoming a god facade** — 431 lines, 14 exports, mixes file-validation constants (route concern), ingestion orchestration, async summary scheduling, and pass-through delete helpers.
3. **Singletons with no lifecycle** — `memoryService`, `searchService`, embedding client, SQLite store all self-initialize at import. Hard to test (8-thing mocking), no graceful shutdown order, no health roll-up.
4. **Fire-and-forget tasks are unobservable** — `generateDocumentSummary` and `extractAndSaveMemories` swallow errors at debug level; no metric, no retry queue.
5. **Untyped metadata** — `MemoryEntry.metadata: { [key: string]: unknown }` forces unsafe casts at every read site (`searchKnowledge.ts`, `routes/system.ts`).
6. **Tools bypass the facade** — `tools/memory/*` go straight to `memoryService` instead of through a knowledge API. Acceptable when the facade is deliberately thin, but the current facade isn't thin AND the tools still bypass it.
7. **`searchService.ts` lives in the wrong folder** — exclusively consumed by `tools/web/`; nothing in `knowledge/` imports it.

## 4. Research summary (2026 RAG-module conventions)

From LlamaIndex.TS, mem0, Mastra, Cognee, LangChain.js — the patterns this plan adopts:

- **Ingestion, retrieval, memory, graph are siblings**, not nested. (LlamaIndex.TS, Cognee, Mastra all do this.)
- **Memory facts and document chunks live in separate collections**, even on the same Qdrant instance — different lifecycle, different relevance distributions, different update semantics. (mem0 paper, arXiv 2504.19413.)
- **Vector store and embedding behind interfaces** even with one provider — forces you to confront which ops are core vs vendor-specific, and makes tests trivial. mem0's `EmbeddingBase` + `VectorStoreBase` is the canonical reference.
- **Chunking is always pluggable.** Recursive token-aware (~512 tokens, 10-20% overlap) is the 2026 default; semantic is opt-in per document type.
- **LLM-driven extraction is its own enrichment layer**, not part of ingestion. mem0's two-phase Extraction → Update pipeline is the canonical reference.
- **Facade health test**: ≤7 methods, no state beyond owned collaborators, never bypasses its own collaborators. Above that → break into per-use-case classes.

What we're explicitly **not** adopting (YAGNI for this codebase):

- Multi-provider adapter farms (we have one provider per port — Ollama, Qdrant, Meilisearch). We'll keep the **interface** (so tests can swap them) but skip the per-provider folder explosion until we actually have a second provider.
- Cognee-style three-tier `infrastructure/`/`modules/`/`pipelines/` split — overkill for 2k lines.
- Graph triplet extraction (`Mem0ᵍ`, KARMA) — out of scope; current memory graph is a viz projection, not a knowledge graph.

## 5. Target layout (to-be)

```
server/src/services/knowledge/
├── ports/                          # Interfaces only — testable seams
│   ├── EmbeddingProvider.ts        #   embed(text), embedBatch(texts), info
│   ├── VectorStore.ts              #   upsert/search/delete/scroll/stats
│   └── types.ts                    #   shared Document/Chunk/Memory/Fact + discriminated metadata union
│
├── clients/                        # Single-provider implementations of ports
│   ├── ollamaEmbeddings.ts         # ← embeddingService.ts (LRU cache stays here)
│   └── qdrantStore.ts              # ← memoryService.ts (Qdrant ops only — no embed-on-write)
│
├── ingestion/                      # Document RAG write-path
│   ├── chunker.ts                  # ← documentChunker.ts
│   ├── ingestPipeline.ts           # orchestrates: hash → chunk → embed → store → index
│   ├── chatExport.ts               # ← chat-export logic from knowledgeService
│   └── summaryEnrichment.ts        # ← async summary fire-and-forget (now observable)
│
├── retrieval/                      # Document RAG read-path
│   ├── documentRepo.ts             # SQLite metadata read/list/delete (← knowledgeIndex.ts)
│   └── documentReader.ts           # getContent + Qdrant fallback reassembly
│
├── memory/                         # Persistent fact memory (mem0-style)
│   ├── memoryStore.ts              # ADD/UPDATE/DELETE/NOOP semantics
│   ├── factExtractor.ts            # ← memoryExtractor.ts
│   └── similarityDedup.ts          # NEW — single source for cosine-replace + novelty thresholds
│
├── graph/                          # 3D-viz projection (own concern)
│   └── memoryGraphProjection.ts    # ← memoryGraphService.ts
│
├── lifecycle.ts                    # NEW — single init/shutdown entry; routes/index.ts calls this
├── constants.ts                    # NEW — shared thresholds (NOVELTY=0.35, REPLACE=0.65, batch sizes)
└── index.ts                        # Public surface — re-exports use-case functions only

server/src/services/search/         # MOVED OUT of knowledge/
└── meilisearchClient.ts            # ← searchService.ts (callers updated)

server/src/routes/_shared/
└── knowledgeUploadRules.ts         # ← MAX_FILE_SIZE, ALLOWED_EXTENSIONS, ALLOWED_NO_EXT, getExtension
```

**Invariants** (enforced via review, not tooling for now):

1. `clients/*` may import `ports/*`; never the reverse.
2. `ingestion/`, `retrieval/`, `memory/`, `graph/` import `ports/*` and shared types — never `clients/*` directly. The `lifecycle.ts` wires concrete clients into use-case modules at boot.
3. **Memory facts and document chunks use distinct Qdrant collections** (or a strict `type` payload filter, configured in `clients/qdrantStore.ts`).
4. The top-level `index.ts` exports use-case functions (`ingestDocument`, `searchKnowledge`, `rememberFact`, `recallMemory`, `buildMemoryGraph`), **not** raw service objects. No more `import { memoryService }` from outside `knowledge/`.
5. `extractAndSaveMemories` and `generateDocumentSummary` go through a tracked task helper that logs failures at `warn` and surfaces metrics.

## 6. File migration map (old → new)

| Old | New | Notes |
|---|---|---|
| `knowledgeService.ts` (lines 39-88, validation constants + `getExtension`) | `routes/_shared/knowledgeUploadRules.ts` | Pure route concern; out of services entirely. |
| `knowledgeService.ts` (ingest, chunk, save) | `ingestion/ingestPipeline.ts` | Becomes a single `ingestDocument(doc, opts)` use case. |
| `knowledgeService.ts` (`ingestChatExport`) | `ingestion/chatExport.ts` | Same orchestrator under the hood, named entry. |
| `knowledgeService.ts` (`generateDocumentSummary` fire-and-forget) | `ingestion/summaryEnrichment.ts` | Wrapped in tracked-task helper. |
| `knowledgeService.ts` (list/delete/getContent pass-throughs) | `retrieval/documentRepo.ts` + `retrieval/documentReader.ts` | Split read-only listing from content reassembly. |
| `knowledgeService.ts` (memory pass-throughs `listMemories`, `deleteMemory`) | DELETE | Callers move to `memory/*` directly via `index.ts`. |
| `memoryService.ts` (Qdrant transport + collection mgmt) | `clients/qdrantStore.ts` | Implements `ports/VectorStore`. **Stops embedding on save**; embeddings become explicit caller args. |
| `memoryService.ts` (high-level `save`/`search`/`listMemories`) | `memory/memoryStore.ts` | New layer that owns the embed-then-store flow + ADD/UPDATE/NOOP semantics. |
| `memoryGraphService.ts` | `graph/memoryGraphProjection.ts` | One-file move; readability cleanup only. |
| `embeddingService.ts` | `clients/ollamaEmbeddings.ts` | Implements `ports/EmbeddingProvider`. LRU cache and `cosineSimilarity` stay. |
| `memoryExtractor.ts` | `memory/factExtractor.ts` | Uses new `similarityDedup` instead of inline threshold. |
| `documentChunker.ts` | `ingestion/chunker.ts` | Pure-function move. |
| `knowledgeIndex.ts` | `retrieval/documentRepo.ts` | Renamed for clarity (it's a SQLite metadata repository). |
| `searchService.ts` | `services/search/meilisearchClient.ts` | Out of knowledge module. Update `tools/web/searchWebIndex.ts`, `tools/web/internetSearch.ts`. |
| _NEW_ | `memory/similarityDedup.ts` | Extract from `saveMemory.ts` (0.65) + `memoryExtractor.ts` (0.35). Thresholds become named exports. |
| _NEW_ | `lifecycle.ts` | Single `initKnowledge()` / `shutdownKnowledge()` entrypoints. |
| _NEW_ | `constants.ts` | All magic numbers (thresholds, batch sizes, max chunks). |
| _NEW_ | `ports/types.ts` | Discriminated `MemoryMetadata` union: `DocumentChunkMeta | ConversationMeta | FactMeta`. |

## 7. Caller migration

| File | Change |
|---|---|
| `routes/knowledge.ts` | Import `getExtension`/upload constants from `routes/_shared/knowledgeUploadRules.ts`. Other imports become use-case functions from `services/knowledge` (no more raw `memoryService`). |
| `routes/system.ts` | Import `buildMemoryGraph` and stat helpers from `services/knowledge`. |
| `tools/memory/saveMemory.ts` | Replace inline dedup with `import { rememberFact } from "services/knowledge"`. Remove the local `REPLACE_THRESHOLD`. |
| `tools/memory/searchKnowledge.ts` | Switch to `searchKnowledge` use case; types become safe (no `as string | undefined` casts). |
| `tools/memory/searchMemory.ts` | Switch to `recallMemory` use case. |
| `tools/web/searchWebIndex.ts`, `tools/web/internetSearch.ts` | Update import path to `services/search/meilisearchClient`. |
| `services/chat/orchestrationPrep.ts` | `extractAndSaveMemories` import unchanged in name; resolves to `memory/factExtractor` re-export. Internal change only. |
| `services/chat/contextBuilders.ts` | Switch from `memoryService.search` to `recallMemory` use case. |
| `services/conversationArchiver.ts` | Switch from `memoryService.save` to `rememberFact`. |
| `index.ts` (server entry) | Replace `closeKnowledgeIndex()` and any other piecemeal teardown with `shutdownKnowledge()`. |

## 8. Phased execution

The phases are sequenced so each lands as an independently reviewable PR with passing tests. Tests in `server/src/__tests__/services/knowledge/` move with their subjects.

### Phase 0 — Foundations (low risk)
- Add `ports/`, `constants.ts`, `lifecycle.ts` skeletons.
- Define `EmbeddingProvider`, `VectorStore`, discriminated `MemoryMetadata` union.
- Create `tracked-task` helper (or reuse if one exists) for fire-and-forget observability.
- **Acceptance:** `bun test` green, `bun run typecheck` green, no behavior change.

### Phase 1 — Lift `searchService` out
- Move file to `services/search/meilisearchClient.ts`.
- Update 2 callers in `tools/web/`.
- Move `searchService.test.ts` alongside.
- **Acceptance:** unrelated to knowledge module; cleanest possible PR; smoke-test web search.

### Phase 2 — Split route-layer constants
- Move file-validation constants + `getExtension` to `routes/_shared/knowledgeUploadRules.ts`.
- Update `routes/knowledge.ts` import.
- **Acceptance:** route tests green; no semantic change.

### Phase 3 — Extract `clients/` (transport-only)
- Move `embeddingService.ts` → `clients/ollamaEmbeddings.ts`, implementing `EmbeddingProvider`.
- Carve Qdrant transport out of `memoryService.ts` → `clients/qdrantStore.ts`, implementing `VectorStore`. **Embedding is removed from this layer** — it returns/accepts vectors only.
- Add `memory/memoryStore.ts` as the embed-then-store wrapper (initially a thin port over `qdrantStore` + `ollamaEmbeddings`, preserving current public API).
- **Acceptance:** all existing `memoryService.*` tests still pass via re-export shim during migration.

### Phase 4 — Break up `knowledgeService.ts`
- Split into `ingestion/ingestPipeline.ts`, `ingestion/chatExport.ts`, `ingestion/summaryEnrichment.ts`, `retrieval/documentRepo.ts`, `retrieval/documentReader.ts`.
- Move `documentChunker.ts` → `ingestion/chunker.ts`, `knowledgeIndex.ts` → `retrieval/documentRepo.ts`.
- Update `routes/knowledge.ts` to call use-case functions from `services/knowledge` index.
- **Acceptance:** `routes/knowledge.ts` and `knowledgeService.test.ts` exercise the new entry points; ingest happy path + dedup case + delete cascade still pass.

### Phase 5 — Consolidate dedup into `memory/`
- Create `memory/similarityDedup.ts` with `dedupReplace(threshold)` and `dedupSkipIfSimilar(threshold)`.
- Move `memoryExtractor.ts` → `memory/factExtractor.ts` and rewire to use the shared util.
- Move `tools/memory/saveMemory.ts` dedup into the new `rememberFact` use case; tool becomes a one-liner that calls it.
- **Acceptance:** new unit tests for `similarityDedup`; existing `memoryExtractor` tests pass; saveMemory integration test added if one is missing.

### Phase 6 — Move graph + finalize public surface
- Move `memoryGraphService.ts` → `graph/memoryGraphProjection.ts`.
- Lock down `index.ts` to use-case exports only. Audit external imports — any raw `memoryService` import outside the module is a regression.
- Replace the migration shim from Phase 3 with a deletion.
- **Acceptance:** `rg "from.*services/knowledge/memoryService" server/src` returns zero hits; full `bun test` + `bun run typecheck` green.

### Phase 7 — Observability + types pass
- Wire fire-and-forget paths through the tracked-task helper; surface counters at `GET /api/system/health`.
- Tighten metadata types — replace remaining `as` casts with discriminated checks.
- Update `CLAUDE.md` Services Directory table to reflect the new layout.
- **Acceptance:** zero `as ... unknown` in knowledge module; `CLAUDE.md` updated.

## 9. Risks & mitigations

| Risk | Mitigation |
|---|---|
| Memory-fact + document-chunk collection split is a runtime data migration | Confirm with caller audit whether they're already segregated by `type` payload. If not, write a one-shot migration script before flipping the read filter. **Open question — verify before Phase 3.** |
| `memoryService` re-export shim drifts during the long migration | Cap the shim lifetime at one PR (Phase 6 deletes it). Don't add new imports to it. |
| Tool-call sites that rely on raw `memoryService` semantics break subtly | Phase 4-6 PRs each include a `rg` audit in the PR description. Tool integration tests run against real Qdrant in CI (already do). |
| Ollama/Qdrant downtime exposes new failure surfaces during refactor | All write paths preserve current "throw on write fail, empty on read fail" contract. Add explicit assertions in Phase 3 tests. |
| Effort blows past one sprint | Phases 1-2 are independently shippable in a day each. Stop after Phase 4 if higher-priority work pre-empts; the module is already meaningfully cleaner. |

## 10. Out of scope

- Adding a second embedding/vector provider. Ports exist so we *can*, not because we will.
- Hybrid retrieval (vector + keyword + RRF). Worth a separate plan if/when web index merges with knowledge.
- Reranking. Same as above.
- Knowledge-graph (entity extraction, triplet store). The current `memoryGraph` is a viz projection — keep it that way.
- Decay/TTL on memories. Mentioned in research as common, but no current product driver.

## 11. Open questions for review

1. **Collection split:** are document chunks and fact memories already in separate Qdrant collections, or sharing one with a `type` filter? The audit didn't conclusively answer; needs a quick check before Phase 3.
2. **`searchService` move:** OK to land Phase 1 immediately as a standalone cleanup, decoupled from the rest? (Recommend yes.)
3. **Public surface naming:** `rememberFact` / `recallMemory` / `searchKnowledge` / `ingestDocument` — fine, or prefer different verbs?
4. **Shim policy:** ok to keep a one-PR shim for `memoryService` during migration, or do we want zero shims (more disruptive single PR)?
5. **Test parallelism:** the existing `knowledgeService.test.ts` was expanded on Apr 21 — anything in flight that should land before this refactor starts?

---

**Next step:** review this plan; pick which phases to greenlight; answer open questions in §11. No code changes until then.
