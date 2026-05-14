# Capabilities — Phase B+1 Remaining Providers Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the five providers that were declared optional in Phase B's `_test-stub` removal (PB-13) but never implemented: **Qdrant** (vector-store), **Meilisearch** (search-index), **Crawl4AI** (web-fetch), **ComfyUI** (video-gen), **MeTube** (media-download). Define the missing capability client contracts (`VectorStoreClient`, `SearchIndexClient`, `WebFetchClient`, `VideoGenClient`, `MediaDownloadClient`). Flip the five capabilities back to NON-optional. Add conformance tests for each.

**Architecture:** Same shape as Phase B (Ollama, OpenAI-compat). Each provider lives at `services/providers/<id>/{index,provider,probe,clients/*}.ts` with a side-effect `registerProvider` import. All five providers talk directly to their backends' HTTP APIs (no MCP layer — the existing MCP-based consumers in `tools/web` and `tools/download` stay unchanged for now; capability-aware consumers migrate in Phase C+1). Contracts are minimal: just the methods consumers actually use today.

**Tech Stack:** Bun + TypeScript + `bun:test`. No new npm deps (Qdrant client stays on `@qdrant/js-client-rest` if it's already installed; otherwise raw fetch). Phase A+B+C+D merged on main (last commit `dc68c59`).

**Spec:** [`docs/superpowers/specs/2026-05-13-agents-host-agnostic-design.md`](../specs/2026-05-13-agents-host-agnostic-design.md) — §4 provider directory layout. Phase B+1 fills in the "Provider directory layout" entries marked "Phase B+1" in the spec.

---

## Conventions

- **Runtime:** Bun. ESM `.js` extensions for local imports.
- **Test framework:** `bun:test`. Per-provider conformance test follows the pattern from `services/providers/ollama/conformance.test.ts`.
- **Commits:** one per task. `feat(caps): <subject>` for new providers/contracts; `chore(caps): ...` for capability optional/required flips.
- **No emojis in user-facing strings**.
- **TDD cycle per task:** write the failing test → run it (verify fail) → implement → run again (verify pass) → commit.
- **Pre-existing baseline:** main HEAD `dc68c59`. Targeted Phase A+B+C+D suite: 188 green.
- **Bearer auth:** the qdrant, meilisearch, crawl4ai, comfyui, metube providers all support optional `Authorization` headers via the existing `ServiceHandle.getHeaders()` mechanism. Default deployments don't require auth on these services, so most operators will leave auth null.

---

## Task layout

8 tasks. Contract-first (1 commit), then 5 providers (5 commits, one per provider), then capability flip (1 commit), then final regression (no commit).

| # | Task | Effort |
|---|---|---|
| 1 | Capability client contracts — VectorStore + SearchIndex + WebFetch + VideoGen + MediaDownload | medium (one big commit, all 5 contracts in `contracts.ts`) |
| 2 | Update `CapabilityClient<C>` mapped type to use the new contracts | small |
| 3 | Qdrant provider | medium |
| 4 | Meilisearch provider | medium |
| 5 | Crawl4AI provider | small |
| 6 | ComfyUI provider | medium (workflow + polling) |
| 7 | MeTube provider | small |
| 8 | Flip 5 capabilities back to required; switch providers/index.ts to import the 5 new providers; final regression sweep | small |

---

## Task 1: Capability client contracts

Add the five missing contracts to `services/capabilities/contracts.ts`. Define MINIMUM viable surfaces — only the methods consumers actually use today. Richer methods (e.g. bulk-delete, paginated scroll) can land in future phases.

**Files:**
- Modify: `server/src/services/capabilities/contracts.ts`
- Modify: `server/src/services/capabilities/index.ts` (re-export new types)
- Test: `server/src/__tests__/services/capabilities/contracts.test.ts` (extend existing tests)

### Contract design

```ts
// === Vector store ===
export interface VectorStoreClient {
  /** Idempotent collection creation. Existing collection with same vector
   *  size is a no-op. Different vector size throws. */
  ensureCollection(name: string, vectorSize: number, distance?: "Cosine" | "Dot" | "Euclid"): Promise<void>;

  upsert(collection: string, points: Array<{
    id: string;
    vector: number[];
    payload?: Record<string, unknown>;
  }>): Promise<void>;

  search(collection: string, vector: number[], options: {
    limit: number;
    filter?: { must?: Array<{ key: string; match: { value: unknown } }> };
  }): Promise<Array<{ id: string; score: number; payload?: Record<string, unknown> }>>;

  delete(collection: string, ids: string[]): Promise<void>;

  /** Optional read; returns null on any failure. Stat shape matches today's
   *  CollectionStats (vectorsCount). */
  stats(collection: string): Promise<{ vectorsCount: number } | null>;
}

// === Full-text search ===
export interface SearchIndexClient {
  /** Idempotent index creation; returns the existing index unchanged. */
  ensureIndex(name: string, primaryKey?: string): Promise<void>;

  upsertDocuments(index: string, documents: Array<Record<string, unknown>>): Promise<void>;

  search(index: string, query: string, options?: {
    limit?: number;
    attributesToHighlight?: string[];
  }): Promise<Array<{ id: string; score: number; document: Record<string, unknown>; highlights?: Record<string, string> }>>;

  delete(index: string, ids: string[]): Promise<void>;
}

// === Web fetch ===
export interface WebFetchResult {
  url: string;
  markdown: string;
  html?: string;
  title?: string;
  metadata?: Record<string, unknown>;
}

export interface WebFetchClient {
  /** Single-URL fetch returning extracted markdown + metadata. */
  fetch(url: string, options?: { timeoutMs?: number }): Promise<WebFetchResult>;

  /** Multi-page crawl. depth + maxPages bound the walk. Returns one result
   *  per page successfully fetched. */
  crawl(startUrl: string, options: { depth: number; maxPages: number }): Promise<WebFetchResult[]>;
}

// === Video generation ===
export interface VideoGenJob {
  id: string;
  status: "queued" | "running" | "completed" | "failed";
  progress?: { current: number; total: number; stage?: string };
  output?: { url: string; format: string };
  error?: string;
}

export interface VideoGenClient {
  /** Submit a generation job. Returns immediately with the job id; caller
   *  polls via getJob(id) for completion. */
  submit(workflow: Record<string, unknown>): Promise<{ jobId: string }>;

  /** Poll job status. */
  getJob(jobId: string): Promise<VideoGenJob>;

  /** Cancel a running job (best effort). */
  cancel?(jobId: string): Promise<void>;
}

// === Media download ===
export interface MediaDownloadClient {
  /** Submit a URL for download. The server queues the job; returns the
   *  queue entry id. Use getJob(id) to poll status; the file lands on
   *  the configured download host's filesystem, not the local one. */
  submit(url: string, options?: { format?: string; quality?: string }): Promise<{ jobId: string }>;

  getJob(jobId: string): Promise<{
    id: string;
    status: "pending" | "downloading" | "completed" | "failed";
    filename?: string;
    error?: string;
  }>;
}
```

### Steps

- [ ] **Step 1: Append contracts to `contracts.ts`**

Add the 5 interfaces + supporting types after the existing ChatClient definition.

- [ ] **Step 2: Re-export from `capabilities/index.ts`**

Append to the existing `export type` block:

```ts
export type {
  VectorStoreClient, SearchIndexClient, WebFetchClient,
  VideoGenClient, MediaDownloadClient,
  WebFetchResult, VideoGenJob,
} from "./contracts.js";
```

- [ ] **Step 3: Extend contracts test**

Append minimal type-shape tests (one per contract):

```ts
it("VectorStoreClient.upsert accepts points + vector", () => {
  const stub: VectorStoreClient = {
    async ensureCollection() {},
    async upsert() {},
    async search() { return []; },
    async delete() {},
    async stats() { return null; },
  };
  expect(typeof stub.upsert).toBe("function");
});
// ... one per contract
```

- [ ] **Step 4: Run + commit**

```bash
cd server && bun test src/__tests__/services/capabilities/contracts.test.ts
git add server/src/services/capabilities/contracts.ts server/src/services/capabilities/index.ts server/src/__tests__/services/capabilities/contracts.test.ts
git commit -m "$(cat <<'EOF'
feat(caps): capability client contracts for B+1 providers

VectorStoreClient, SearchIndexClient, WebFetchClient, VideoGenClient,
MediaDownloadClient. Minimum-viable surface: only the methods existing
consumers use today (Phase C+1 migrates them). Richer methods (bulk
delete, paginated scroll, etc.) land in future phases as needed.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 2: Update `CapabilityClient<C>` mapped type

The mapped type in `providers/types.ts` currently has `unknown` for the 5 capabilities without contracts. Replace with the actual interface references.

**Files:**
- Modify: `server/src/services/providers/types.ts`

### Steps

- [ ] **Step 1: Update the conditional type**

Replace:

```ts
export type CapabilityClient<C extends CapabilityId> =
  C extends "vision"          ? import("../capabilities/contracts.js").VisionClient :
  C extends "summarize"       ? import("../capabilities/contracts.js").SummarizeClient :
  C extends "summarize.fast"  ? import("../capabilities/contracts.js").SummarizeClient :
  C extends "embed"           ? import("../capabilities/contracts.js").EmbedClient :
  C extends "research"        ? import("../capabilities/contracts.js").ChatClient :
  C extends "vector-store"    ? unknown :
  C extends "search-index"    ? unknown :
  C extends "web-fetch"       ? unknown :
  C extends "video-gen"       ? unknown :
  C extends "media-download"  ? unknown :
  never;
```

with:

```ts
export type CapabilityClient<C extends CapabilityId> =
  C extends "vision"          ? import("../capabilities/contracts.js").VisionClient :
  C extends "summarize"       ? import("../capabilities/contracts.js").SummarizeClient :
  C extends "summarize.fast"  ? import("../capabilities/contracts.js").SummarizeClient :
  C extends "embed"           ? import("../capabilities/contracts.js").EmbedClient :
  C extends "research"        ? import("../capabilities/contracts.js").ChatClient :
  C extends "vector-store"    ? import("../capabilities/contracts.js").VectorStoreClient :
  C extends "search-index"    ? import("../capabilities/contracts.js").SearchIndexClient :
  C extends "web-fetch"       ? import("../capabilities/contracts.js").WebFetchClient :
  C extends "video-gen"       ? import("../capabilities/contracts.js").VideoGenClient :
  C extends "media-download"  ? import("../capabilities/contracts.js").MediaDownloadClient :
  never;
```

- [ ] **Step 2: Verify**

```bash
cd server && bun test src/__tests__/services/capabilities/
```

All existing tests should still pass; the resolver test in particular uses `as unknown` sentinels so the type change shouldn't break it.

- [ ] **Step 3: Commit**

```bash
git add server/src/services/providers/types.ts
git commit -m "$(cat <<'EOF'
feat(caps): CapabilityClient<C> maps all 10 capabilities to real types

Removes the `unknown` placeholders for vector-store, search-index,
web-fetch, video-gen, media-download. Each now maps to its contract
from Task 1.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 3: Qdrant provider

Qdrant's REST API: `PUT /collections/{name}` (create), `PUT /collections/{name}/points` (upsert), `POST /collections/{name}/points/search` (search), `POST /collections/{name}/points/delete` (delete), `GET /collections/{name}` (stats).

Implementation uses raw fetch via `providerFetch` from PB-3. The existing `@qdrant/js-client-rest` dep stays for `qdrantStore.ts`'s use (until Phase C+1 migrates it).

**Files:**
- Create: `server/src/services/providers/qdrant/index.ts`
- Create: `server/src/services/providers/qdrant/provider.ts`
- Create: `server/src/services/providers/qdrant/probe.ts`
- Create: `server/src/services/providers/qdrant/clients/vectorStore.ts`
- Test: `server/src/__tests__/services/providers/qdrant/probe.test.ts`
- Test: `server/src/__tests__/services/providers/qdrant/clients/vectorStore.test.ts`
- Test: `server/src/__tests__/services/providers/qdrant/conformance.test.ts`

### Steps

- [ ] **Step 1: Probe**

`GET /healthz` returns 200 when up; `/livez` and `/readyz` are also options. Use `/healthz`. Returns `{ok, latencyMs}` on success.

```ts
// probe.ts
import { providerFetch, ProviderRequestError } from "../_shared/fetchUtil.js";

export async function probeQdrant(handle, signal) {
  if (signal.aborted) return null;
  const start = performance.now();
  try {
    await providerFetch(handle, "/healthz", { method: "GET", signal }, { timeoutMs: 3000 });
    return { ok: true, latencyMs: Math.round(performance.now() - start) };
  } catch {
    return null;
  }
}
```

Probe test: 2 cases (reachable + 502).

- [ ] **Step 2: VectorStoreClient implementation**

```ts
// clients/vectorStore.ts
import type { VectorStoreClient } from "../../../capabilities/contracts.js";
import { providerFetch, ProviderRequestError } from "../../_shared/fetchUtil.js";

const REQUEST_TIMEOUT_MS = 10_000;

export function qdrantVectorStoreClient(handle, options?: { defaultDistance?: "Cosine" | "Dot" | "Euclid" }): VectorStoreClient {
  const distance = options?.defaultDistance ?? "Cosine";

  return {
    async ensureCollection(name, vectorSize, dist) {
      const body = { vectors: { size: vectorSize, distance: dist ?? distance } };
      try {
        await providerFetch(handle, `/collections/${encodeURIComponent(name)}`,
          { method: "PUT", body: JSON.stringify(body) },
          { timeoutMs: REQUEST_TIMEOUT_MS });
      } catch (err) {
        // 400 with "already exists" — Qdrant returns conflict-with-different-config
        // as 400 OR 409 depending on version. If existing matches, no-op.
        if (err instanceof ProviderRequestError && (err.status === 400 || err.status === 409)) {
          // Verify config matches by fetching the existing collection
          const existing = await providerFetch(handle, `/collections/${encodeURIComponent(name)}`,
            { method: "GET" }, { timeoutMs: REQUEST_TIMEOUT_MS });
          // Best-effort check — if shape differs, propagate
          const existingSize = (existing as { result?: { config?: { params?: { vectors?: { size?: number } } } } })
            ?.result?.config?.params?.vectors?.size;
          if (existingSize !== undefined && existingSize !== vectorSize) {
            throw new Error(`Qdrant collection ${name} exists with vectorSize=${existingSize}, requested ${vectorSize}`);
          }
          return;
        }
        throw err;
      }
    },

    async upsert(collection, points) {
      await providerFetch(handle, `/collections/${encodeURIComponent(collection)}/points`,
        {
          method: "PUT",
          body: JSON.stringify({
            points: points.map((p) => ({ id: p.id, vector: p.vector, payload: p.payload ?? {} })),
          }),
        },
        { timeoutMs: REQUEST_TIMEOUT_MS });
    },

    async search(collection, vector, options) {
      type SearchResp = {
        result?: Array<{ id: string | number; score: number; payload?: Record<string, unknown> }>;
      };
      const body: Record<string, unknown> = { vector, limit: options.limit };
      if (options.filter) body.filter = options.filter;
      const resp = await providerFetch<SearchResp>(handle,
        `/collections/${encodeURIComponent(collection)}/points/search`,
        { method: "POST", body: JSON.stringify(body) },
        { timeoutMs: REQUEST_TIMEOUT_MS });
      return (resp.result ?? []).map((r) => ({
        id: String(r.id),
        score: r.score,
        payload: r.payload,
      }));
    },

    async delete(collection, ids) {
      await providerFetch(handle, `/collections/${encodeURIComponent(collection)}/points/delete`,
        {
          method: "POST",
          body: JSON.stringify({ points: ids }),
        },
        { timeoutMs: REQUEST_TIMEOUT_MS });
    },

    async stats(collection) {
      try {
        type CollResp = { result?: { vectors_count?: number; points_count?: number } };
        const resp = await providerFetch<CollResp>(handle, `/collections/${encodeURIComponent(collection)}`,
          { method: "GET" }, { timeoutMs: REQUEST_TIMEOUT_MS });
        const count = resp.result?.points_count ?? resp.result?.vectors_count ?? 0;
        return { vectorsCount: count };
      } catch {
        return null;
      }
    },
  };
}
```

Test: 5 methods exercised against a Bun.serve fixture. The fixture should handle:
- `PUT /collections/test_coll` → 200 ok
- `PUT /collections/test_coll/points` → 200 ok with `{result: {operation_id: 1, status: "acknowledged"}}`
- `POST /collections/test_coll/points/search` → 200 `{result: [{id: 1, score: 0.9, payload: {...}}]}`
- `POST /collections/test_coll/points/delete` → 200 ok
- `GET /collections/test_coll` → 200 `{result: {points_count: 42, config: {params: {vectors: {size: 384}}}}}`

- [ ] **Step 3: Provider + index**

```ts
// provider.ts
export const qdrantProvider: CapabilityProvider = {
  id: "qdrant",
  label: "Qdrant",
  defaultPort: 6333,
  offers: ["vector-search"],
  meta: { docsUrl: "https://qdrant.tech/documentation/" },
  probe: probeQdrant,
  async listResources() { return []; }, // collection picker handled by Phase D+ UI
  client<C extends CapabilityId>(handle, capability: C, binding) {
    if (capability !== "vector-store") {
      throw new Error(`Qdrant provider does not implement capability "${capability}"`);
    }
    return qdrantVectorStoreClient(handle) as CapabilityClient<C>;
  },
};
```

```ts
// index.ts
import { registerProvider, getProvider } from "../registry.js";
import { qdrantProvider } from "./provider.js";
if (!getProvider(qdrantProvider.id)) registerProvider(qdrantProvider);
```

(Idempotent registration follows the PD-12 fix.)

- [ ] **Step 4: Conformance test**

Mirror `ollama/conformance.test.ts`. Fixture serves the 5 endpoints. Scenarios exercise each method.

- [ ] **Step 5: Run + commit**

```bash
cd server && bun test src/__tests__/services/providers/qdrant/
git add server/src/services/providers/qdrant server/src/__tests__/services/providers/qdrant
git commit -m "$(cat <<'EOF'
feat(caps): qdrant provider — vector-store capability

VectorStoreClient implements ensureCollection / upsert / search /
delete / stats against Qdrant's REST API. Idempotent collection
creation handles existing-collection 400/409 with vectorSize check.
ensureCollection throws when an existing collection has a different
vector size. Phase C+1 migrates qdrantStore.ts to consume this.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 4: Meilisearch provider

Meilisearch REST API: `POST /indexes` (create), `POST /indexes/{uid}/documents` (upsert), `POST /indexes/{uid}/search` (search), `POST /indexes/{uid}/documents/delete-batch` (delete).

**Files:**
- Create: `server/src/services/providers/meilisearch/{index,provider,probe}.ts`
- Create: `server/src/services/providers/meilisearch/clients/searchIndex.ts`
- Test: per-endpoint + conformance

### Steps

- [ ] **Step 1: Probe**

`GET /health` returns `{status: "available"}` when up.

- [ ] **Step 2: SearchIndexClient**

```ts
export function meilisearchSearchIndexClient(handle): SearchIndexClient {
  return {
    async ensureIndex(name, primaryKey) {
      try {
        await providerFetch(handle, "/indexes",
          { method: "POST", body: JSON.stringify({ uid: name, primaryKey: primaryKey ?? "id" }) },
          { timeoutMs: 10_000 });
      } catch (err) {
        // Meilisearch returns 409 if the index exists, or 200 with the existing index.
        if (err instanceof ProviderRequestError && err.status === 409) return;
        throw err;
      }
    },

    async upsertDocuments(index, documents) {
      await providerFetch(handle, `/indexes/${encodeURIComponent(index)}/documents`,
        { method: "POST", body: JSON.stringify(documents) },
        { timeoutMs: 10_000 });
    },

    async search(index, query, options) {
      type SearchResp = {
        hits?: Array<Record<string, unknown> & { _formatted?: Record<string, string>; _rankingScore?: number }>;
      };
      const body: Record<string, unknown> = { q: query };
      if (options?.limit !== undefined) body.limit = options.limit;
      if (options?.attributesToHighlight) body.attributesToHighlight = options.attributesToHighlight;
      const resp = await providerFetch<SearchResp>(handle,
        `/indexes/${encodeURIComponent(index)}/search`,
        { method: "POST", body: JSON.stringify(body) },
        { timeoutMs: 5_000 });
      return (resp.hits ?? []).map((h, idx) => ({
        id: String(h.id ?? idx),
        score: typeof h._rankingScore === "number" ? h._rankingScore : 1.0 - idx * 0.01,
        document: h,
        highlights: h._formatted as Record<string, string> | undefined,
      }));
    },

    async delete(index, ids) {
      await providerFetch(handle, `/indexes/${encodeURIComponent(index)}/documents/delete-batch`,
        { method: "POST", body: JSON.stringify(ids) },
        { timeoutMs: 10_000 });
    },
  };
}
```

- [ ] **Step 3: Provider + conformance + commit**

```ts
export const meilisearchProvider: CapabilityProvider = {
  id: "meilisearch",
  label: "Meilisearch",
  defaultPort: 7700,
  offers: ["text-search"],
  meta: { docsUrl: "https://www.meilisearch.com/docs/reference/api" },
  probe: probeMeilisearch,
  async listResources() { return []; },
  client(handle, capability, binding) {
    if (capability !== "search-index") {
      throw new Error(`Meilisearch provider does not implement capability "${capability}"`);
    }
    return meilisearchSearchIndexClient(handle) as never;
  },
};
```

Conformance: 4 scenarios covering each method against a fixture.

```bash
git commit -m "feat(caps): meilisearch provider — search-index capability ..."
```

---

## Task 5: Crawl4AI provider

Crawl4AI exposes REST endpoints at `:11235`. Primary: `POST /md` (extract markdown for a URL), `POST /crawl` (multi-page crawl with depth).

**Files:**
- Create: `server/src/services/providers/crawl4ai/{index,provider,probe}.ts`
- Create: `server/src/services/providers/crawl4ai/clients/webFetch.ts`
- Test: per-endpoint + conformance

### Steps

- [ ] **Step 1: Probe**

`GET /health` returns 200 when up.

- [ ] **Step 2: WebFetchClient**

```ts
export function crawl4aiWebFetchClient(handle): WebFetchClient {
  return {
    async fetch(url, options) {
      type MdResp = { markdown?: string; html?: string; title?: string; meta?: Record<string, unknown> };
      const resp = await providerFetch<MdResp>(handle, "/md",
        { method: "POST", body: JSON.stringify({ url, only_text: false }) },
        { timeoutMs: options?.timeoutMs ?? 30_000 });
      return {
        url,
        markdown: resp.markdown ?? "",
        html: resp.html,
        title: resp.title,
        metadata: resp.meta,
      };
    },

    async crawl(startUrl, options) {
      type CrawlResp = { pages?: Array<{ url: string; markdown?: string; title?: string }> };
      const resp = await providerFetch<CrawlResp>(handle, "/crawl",
        { method: "POST", body: JSON.stringify({
          url: startUrl,
          max_depth: options.depth,
          max_pages: options.maxPages,
        }) },
        { timeoutMs: 60_000 });
      return (resp.pages ?? []).map((p) => ({ url: p.url, markdown: p.markdown ?? "", title: p.title }));
    },
  };
}
```

- [ ] **Step 3: Provider + conformance + commit**

```ts
export const crawl4aiProvider: CapabilityProvider = {
  id: "crawl4ai",
  label: "Crawl4AI",
  defaultPort: 11235,
  offers: ["url-fetch"],
  meta: { docsUrl: "https://github.com/unclecode/crawl4ai" },
  probe: probeCrawl4ai,
  async listResources() { return []; },
  client(handle, capability, binding) {
    if (capability !== "web-fetch") throw new Error(`crawl4ai does not implement "${capability}"`);
    return crawl4aiWebFetchClient(handle) as never;
  },
};
```

---

## Task 6: ComfyUI provider

More complex: workflow submission is async. Submit returns a `prompt_id`; client polls `/history/{id}` until completion.

**Files:**
- Create: `server/src/services/providers/comfyui/{index,provider,probe}.ts`
- Create: `server/src/services/providers/comfyui/clients/videoGen.ts`
- Test: per-endpoint + conformance

### Steps

- [ ] **Step 1: Probe**

`GET /system_stats` returns 200 with GPU info when up. Use `/system_stats` as the probe.

- [ ] **Step 2: VideoGenClient — submit + poll**

```ts
export function comfyuiVideoGenClient(handle): VideoGenClient {
  return {
    async submit(workflow) {
      type SubmitResp = { prompt_id: string; number?: number };
      const resp = await providerFetch<SubmitResp>(handle, "/prompt",
        { method: "POST", body: JSON.stringify({ prompt: workflow }) },
        { timeoutMs: 10_000 });
      return { jobId: resp.prompt_id };
    },

    async getJob(jobId) {
      type HistoryResp = Record<string, {
        status?: { completed?: boolean; status_str?: string; messages?: Array<unknown> };
        outputs?: Record<string, { videos?: Array<{ filename: string; subfolder?: string }>; images?: Array<{ filename: string }> }>;
      }>;
      const resp = await providerFetch<HistoryResp>(handle, `/history/${encodeURIComponent(jobId)}`,
        { method: "GET" }, { timeoutMs: 10_000 });
      const entry = resp[jobId];
      if (!entry) return { id: jobId, status: "queued" };
      if (entry.status?.completed) {
        // Find the first video output across nodes
        let output: VideoGenJob["output"] = undefined;
        for (const node of Object.values(entry.outputs ?? {})) {
          if (node.videos?.[0]) {
            output = { url: node.videos[0].filename, format: "mp4" };
            break;
          }
        }
        return { id: jobId, status: "completed", output };
      }
      const statusStr = entry.status?.status_str ?? "running";
      if (statusStr === "error") return { id: jobId, status: "failed", error: "ComfyUI reported error" };
      return { id: jobId, status: "running" };
    },
  };
}
```

NOTE: ComfyUI has a WebSocket channel for real-time progress. For Phase B+1, polling is sufficient. The richer WS-based progress can land in a follow-up when the UI wants live updates.

- [ ] **Step 3: Provider + conformance + commit**

Conformance test: fixture handles `/system_stats`, `/prompt`, `/history/<id>`. Two scenarios — submit + getJob.

```ts
export const comfyuiProvider: CapabilityProvider = {
  id: "comfyui",
  label: "ComfyUI",
  defaultPort: 8188,
  offers: ["video-gen"],
  meta: { docsUrl: "https://github.com/comfyanonymous/ComfyUI" },
  probe: probeComfyUi,
  async listResources() { return []; },
  client(handle, capability) {
    if (capability !== "video-gen") throw new Error(`comfyui does not implement "${capability}"`);
    return comfyuiVideoGenClient(handle) as never;
  },
};
```

---

## Task 7: MeTube provider

MeTube REST API: `POST /add` (queue), `GET /history` (list).

**Files:**
- Create: `server/src/services/providers/metube/{index,provider,probe}.ts`
- Create: `server/src/services/providers/metube/clients/mediaDownload.ts`
- Test: per-endpoint + conformance

### Steps

- [ ] **Step 1: Probe**

`GET /version` or `GET /history` (returns array, also works as a probe). Pick the simpler one — `/history`.

- [ ] **Step 2: MediaDownloadClient**

```ts
export function metubeMediaDownloadClient(handle): MediaDownloadClient {
  return {
    async submit(url, options) {
      type AddResp = { status?: string; msg?: string };
      const body = {
        url,
        quality: options?.quality ?? "best",
        format: options?.format ?? "any",
        folder: "",
        custom_name_prefix: "",
        playlist_strict_mode: false,
        playlist_item_limit: 0,
        auto_start: true,
      };
      const resp = await providerFetch<AddResp>(handle, "/add",
        { method: "POST", body: JSON.stringify(body) },
        { timeoutMs: 10_000 });
      if (resp.status !== "ok") {
        throw new Error(`MeTube rejected: ${resp.msg ?? "unknown"}`);
      }
      // MeTube doesn't return a job id; treat the URL itself as the identifier
      return { jobId: url };
    },

    async getJob(jobId) {
      // The "history" endpoint returns { queue: [...], done: [...] }.
      type HistoryResp = {
        queue?: Array<{ url: string; status?: string; filename?: string; error?: string }>;
        done?:  Array<{ url: string; status?: string; filename?: string; error?: string }>;
      };
      const resp = await providerFetch<HistoryResp>(handle, "/history",
        { method: "GET" }, { timeoutMs: 5_000 });
      const entry = resp.queue?.find((e) => e.url === jobId) ?? resp.done?.find((e) => e.url === jobId);
      if (!entry) return { id: jobId, status: "pending" };
      const status = entry.status === "finished" ? "completed" : entry.status === "error" ? "failed" : "downloading";
      return {
        id: jobId,
        status,
        filename: entry.filename,
        error: entry.error,
      };
    },
  };
}
```

- [ ] **Step 3: Provider + conformance + commit**

---

## Task 8: Flip capabilities to required + switch barrel + final regression

After all 5 providers are registered, the capabilities can graduate from `optional` back to required. The providers barrel imports them. `assertCapabilityCoverage` should pass with the full provider set.

**Files:**
- Modify: `server/src/services/capabilities/registry.ts` — remove `optional: true` from the 5 capabilities
- Modify: `server/src/services/providers/index.ts` — add 5 new imports
- Modify: `server/src/__tests__/services/capabilities/registry.test.ts` — update the "summarize.fast is the only optional" test (it's now no longer the only one... wait, `summarize.fast` stays optional per Phase A design; the other 5 graduate. Let me re-check.)

WAIT — looking back at Phase A: `summarize.fast` was the original "optional" capability (PB-1 marked it). The other 5 were marked optional in PB-13 to allow `_test-stub` removal without breaking coverage. After Phase B+1, those 5 graduate back to non-optional, while `summarize.fast` stays optional (it has a legitimate graceful-degrade path via head/tail truncation).

So after Task 8:
- `summarize.fast` → still `optional: true` (Phase A design)
- `vector-store`, `search-index`, `web-fetch`, `video-gen`, `media-download` → no longer optional

### Steps

- [ ] **Step 1: Remove optional from the 5 caps**

Edit `server/src/services/capabilities/registry.ts`. For each of the 5 capabilities, remove the `optional: true` line:

```ts
// Before:
{
  id: "vector-store",
  label: "Vector database",
  requires: ["vector-search"],
  optional: true,  // ← remove this line
  slo: { ... },
},
// After:
{
  id: "vector-store",
  label: "Vector database",
  requires: ["vector-search"],
  slo: { ... },
},
```

Apply to all 5: `vector-store`, `search-index`, `web-fetch`, `video-gen`, `media-download`. Leave `summarize.fast` unchanged (stays optional).

- [ ] **Step 2: Add providers to the barrel**

Edit `server/src/services/providers/index.ts`. Add 5 imports:

```ts
import "./ollama/index.js";
import "./openai-compat/index.js";
import "./qdrant/index.js";
import "./meilisearch/index.js";
import "./crawl4ai/index.js";
import "./comfyui/index.js";
import "./metube/index.js";
```

- [ ] **Step 3: Update the registry test**

The existing "summarize.fast is marked optional" test should still pass. Add a new test asserting the 5 caps are NOT optional:

```ts
it("vector-store / search-index / web-fetch / video-gen / media-download are NOT optional", () => {
  for (const id of ["vector-store", "search-index", "web-fetch", "video-gen", "media-download"] as const) {
    expect(getCapability(id)?.optional).toBeFalsy();
  }
});
```

Also update the "real providers cover non-optional capabilities" integration test — after PB+1-3 through PB+1-7, the providers barrel registers 7 providers (ollama, openai-compat + 5 new). `assertCapabilityCoverage` should pass because each capability's `requires` is satisfied by one of the registered providers.

- [ ] **Step 4: Run regression**

```bash
cd server && bun test src/__tests__/services/capabilities/ src/__tests__/services/hosts/ src/__tests__/services/providers/ src/__tests__/services/agents/ src/__tests__/services/summarizer/ src/__tests__/bootstrap/ src/__tests__/routes/agents.test.ts src/__tests__/routes/hosts.test.ts src/__tests__/routes/capabilities.test.ts src/__tests__/routes/hostHealthSse.test.ts src/services/hosts/__tests__/ 2>&1 | tail -7
```

Expected: 188 (pre-Phase B+1) + new tests from Tasks 1-7. Let's call it ~210 tests / 0 fail.

- [ ] **Step 5: Boot smoke test**

```bash
cd server && CAPABILITIES_BOOT_GATE=1 PORT=3098 timeout 5s bun src/index.ts 2>&1 | head -15
```

Expected: `Capabilities subsystem initialized` — no errors. The 7 providers register cleanly; `assertCapabilityCoverage` passes.

- [ ] **Step 6: Commit**

```bash
git add server/src/services/capabilities/registry.ts server/src/services/providers/index.ts server/src/__tests__/services/capabilities/registry.test.ts
git commit -m "$(cat <<'EOF'
feat(caps): graduate 5 capabilities back to required; barrel imports all 7 providers

After Phase B+1's Qdrant + Meilisearch + Crawl4AI + ComfyUI + MeTube
providers register on boot, vector-store / search-index / web-fetch
/ video-gen / media-download are no longer at risk of being unsatisfied
— remove `optional: true`. summarize.fast stays optional per Phase A
design (legitimate graceful-degrade via head/tail truncation).

assertCapabilityCoverage now passes with the complete 7-provider set.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Exit Criteria

When all 8 tasks complete:

1. `services/capabilities/contracts.ts` defines `VectorStoreClient`, `SearchIndexClient`, `WebFetchClient`, `VideoGenClient`, `MediaDownloadClient`.
2. `services/providers/{qdrant,meilisearch,crawl4ai,comfyui,metube}/` each ship probe + client + conformance test.
3. `CapabilityClient<C>` no longer has `unknown` for any of the 10 capabilities.
4. The 5 capabilities are no longer `optional: true`.
5. `services/providers/index.ts` imports all 7 providers.
6. Targeted Phase A+B+C+D+B+1 suite passes (no regressions, ~25 new tests added).
7. Boot path with `CAPABILITIES_BOOT_GATE=1` shows "Capabilities subsystem initialized" with no errors.

Phase C+1 — migrating `qdrantStore.ts`, `meilisearchClient.ts`, and the web-fetch/video-gen/media-download tools to the resolver — can start immediately after Phase B+1 merges.
