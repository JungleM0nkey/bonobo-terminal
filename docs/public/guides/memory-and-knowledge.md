---
id: public.guides.memory-and-knowledge
title: Memory and knowledge
summary: Semantic memory, knowledge ingestion, and graph views.
description: Semantic memory, knowledge ingestion, and graph views.
kind: guide
classification: public
status: published
owners:
  - product-docs
  - runtime
authorship: authored
profiles:
  - public
  - engineering
public_path: /docs/guides/memory-and-knowledge/
source_paths:
  - server/src/services/knowledge/**
reviewed_at: 2026-07-10
reviewed_by: legitm0nkey
review_after_days: 90
critical: false
nav:
  section: guides
  order: 40
---

Bonobo Terminal keeps two separate stores of things it can look up: memory
(facts it or you choose to save mid-conversation) and knowledge (documents
you feed it). Both are vector-searched through Qdrant, one of the four
containers in the Docker bundle, and both need an embedding model bound
before they'll work. See
[Connect a model](/docs/getting-started/connect-a-model/) for the host-side
Ollama setup that powers this.

## Memory

`save_memory` stores a piece of text as a `fact`, optionally tagged, and
attributed to `source: "user"`. Before writing, it searches existing facts
and, if one scores at or above a 0.65 cosine-similarity threshold, deletes
and replaces it instead of creating a duplicate. Telling the assistant the
same thing twice updates one memory rather than piling up copies.

`search_memory` runs the reverse query, returning matches with a relevance
percentage, tags, and source. If no embedding model is bound, both tools
return a plain "memory is unavailable" message rather than failing
silently.

## Knowledge

Uploaded documents go through a separate ingestion path: SHA-256 deduped,
chunked, embedded, and stored in Qdrant as `documentChunk` entries with a
companion SQLite index. `search_knowledge` queries that index and returns
results with the source document's name and section.

Knowledge is a distinct type from memory facts, so a `search_memory` call
won't surface knowledge-base content, and vice versa.

## Search backends

| Container | Backs |
|---|---|
| Qdrant | Vector search for memory facts and knowledge chunks (this page) |
| Meilisearch | Full-text search over crawled web pages (`search_web_index`), a separate tool |

Both ship in the same Docker Compose bundle; only Qdrant is used by the
memory and knowledge tools above.

## 3D graph

The chat's right panel has three sub-tabs:

- **System Map** is a 2D React Flow view of knowledge and memory sources.
- **3D Context** is `MemoryGraphView`, a WebGL force-directed graph built
  on `react-force-graph-3d`. It plots the active conversation's messages
  alongside related memory nodes, sized by token count and colored by node
  type (message vs. memory), with nodes dimmed when they aren't currently
  kept in context. Relevance is shown as a percentage in the node's hover
  card. The tab is disabled with no active conversation.
- **Network Map** is unrelated: it renders in-chat infrastructure
  diagrams, not memory.

Source: [`server/src/tools/memory/`](https://github.com/legitm0nkey/bonobo-terminal/tree/main/server/src/tools/memory), [`server/src/config/knowledgeConfig.ts`](https://github.com/legitm0nkey/bonobo-terminal/blob/main/server/src/config/knowledgeConfig.ts)
