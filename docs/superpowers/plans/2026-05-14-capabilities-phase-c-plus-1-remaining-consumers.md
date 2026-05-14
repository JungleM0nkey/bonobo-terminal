# Capabilities — Phase C+1 Remaining Consumer Migrations Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Migrate the remaining production consumers off `MELMBOX_HOST` and onto the Phase B+1 providers + resolver. After Phase C+1, only periphery (resource metrics, mermaid agent, MCP server config defaults) still reference `MELMBOX_HOST` — those are handled in Phase F's deletion sweep.

**Architecture:** Same behavior-preservation invariant as Phase C: dev box (env vars set) gets the migrated consumers using the resolver via env-bootstrap; fresh installs degrade gracefully. The knowledge subsystem (`knowledgeConfig.ts` → `qdrantStore` → `ollamaEmbeddings`) is tightly coupled, so it migrates in one task. Web/video/media tools each migrate independently as they have distinct upstream APIs.

**Tech Stack:** Bun + TypeScript + `bun:test`. All 5 Phase B+1 providers are on main (last commit `818c23e`).

**Spec:** [`docs/superpowers/specs/2026-05-13-agents-host-agnostic-design.md`](../specs/2026-05-13-agents-host-agnostic-design.md) — §5 consumer migration table (qdrantStore, meilisearchClient, web tools, video tools, media tools).

---

## Conventions

- **Runtime:** Bun. ESM `.js` extensions.
- **Test framework:** `bun:test`.
- **Commits:** one per task. `refactor(caps): <subject>` for behavior-preserving migrations.
- **No emojis in user-facing strings**.
- **TDD cycle per task:** test first (or update existing), then implement, then run, then commit.
- **Pre-existing baseline:** main HEAD `818c23e`. Targeted Phase A+B+C+D+B+1 suite: 258 green.
- **Behavior preservation invariant:** dev box with env vars set continues working identically. Fresh installs gracefully degrade.

---

## Migration pattern

Each consumer follows one of two patterns:

**Pattern A — URL source migration (qdrantStore, ollamaEmbeddings, meilisearchClient, LTX):** Consumer class keeps its existing rich interface; only the source of its base URL changes. Was:

```ts
import { MELMBOX_HOST } from "../../config/networkRegistry.js";
const DEFAULT_URL = process.env.QDRANT_URL ?? `http://${MELMBOX_HOST}:6333`;
const client = new QdrantClient({ url: DEFAULT_URL });
```

Becomes:

```ts
import { getCapabilitiesRuntime } from "../../bootstrap/initCapabilities.js";

function resolveBaseUrl(): string {
  // 1. Explicit env var override (operator escape hatch)
  if (process.env.QDRANT_URL) return process.env.QDRANT_URL;
  // 2. Bound capability — read the resolver
  try {
    const rt = getCapabilitiesRuntime();
    const binding = rt.bindings.get("vector-store");
    if (binding) {
      const host = rt.hosts.get(binding.hostId);
      const service = host?.services.find((s) => s.providerId === binding.providerId);
      if (host && service) return `http://${host.hostname}:${service.port}`;
    }
  } catch { /* subsystem not initialized */ }
  // 3. No binding, no env var → null (consumer degrades gracefully)
  return "";
}
```

Or, where the consumer prefers to throw on unconfigured:

```ts
function resolveBaseUrl(): string {
  if (process.env.QDRANT_URL) return process.env.QDRANT_URL;
  const rt = getCapabilitiesRuntime();
  const binding = rt.bindings.get("vector-store");
  if (!binding) throw new Error("vector-store capability is unbound");
  const host = rt.hosts.get(binding.hostId)!;
  const service = host.services.find((s) => s.providerId === binding.providerId)!;
  return `http://${host.hostname}:${service.port}`;
}
```

**Pattern B — Resolver client migration (web tools, video tools, youtubeDispatch):** Consumer uses `tryGetClient("web-fetch") / tryGetClient("video-gen") / tryGetClient("media-download")` to access the typed client; falls back to existing path (MCP, direct HTTP) when unbound.

```ts
async function fetchUrl(url: string): Promise<string | null> {
  // Phase C+1: prefer resolver client when bound
  try {
    const rt = getCapabilitiesRuntime();
    const client = rt.resolver.tryGetClient("web-fetch");
    if (client) {
      const result = await client.fetch(url);
      return result.markdown;
    }
  } catch { /* subsystem not initialized */ }
  // Fallback to existing MCP path
  if (mcpClient.isConnected("crawl4ai")) {
    return await mcpClient.callTool("crawl4ai", "md", { url });
  }
  return null;
}
```

Both patterns keep the consumer's PUBLIC API unchanged — only the implementation changes.

---

## Task layout

6 tasks. Each maps to one consumer (or tight cluster). Final regression at the end.

| # | Task | Files touched | Pattern |
|---|------|---------------|---------|
| 1 | knowledgeConfig + qdrantStore + ollamaEmbeddings | 3 files | A |
| 2 | meilisearchClient | 1 file | A |
| 3 | web tools (web_crawl + web_scrape + web_search) | 3 files | B |
| 4 | video tools (LTX + generateVideo + comfyuiProgress) | 4 files | B |
| 5 | youtubeDispatch MeTube fallback | 1 file | B |
| 6 | Final regression sweep | — | — |

---

## Task 1: knowledgeConfig + qdrantStore + ollamaEmbeddings (Pattern A)

The knowledge subsystem has tight coupling: `knowledgeConfig.ts` exports `KNOWLEDGE_CONFIG` containing both the Qdrant URL and the embedding URL, which `qdrantStore.ts` and `ollamaEmbeddings.ts` consume respectively. Migrate `knowledgeConfig.ts` to source both URLs from bindings; the downstream files inherit the migration automatically.

**Files:**
- Modify: `server/src/config/knowledgeConfig.ts` — drop `MELMBOX_HOST` import; URLs from bindings
- Modify: `server/src/services/knowledge/clients/qdrantStore.ts` — drop `MELMBOX_HOST` import (now via knowledgeConfig)
- Modify: `server/src/services/knowledge/clients/ollamaEmbeddings.ts` — drop `MELMBOX_HOST` import
- Test: existing tests in `server/src/__tests__/services/knowledge/` should still pass

### Steps

- [ ] **Step 1: Read the current knowledgeConfig**

```bash
cat server/src/config/knowledgeConfig.ts | head -100
```

Identify:
- What `KNOWLEDGE_CONFIG.vectorStore.url` is set from
- What `KNOWLEDGE_CONFIG.embedder.baseUrl` is set from
- What env vars override these (likely `QDRANT_URL` and `EMBEDDING_BASE_URL`)

- [ ] **Step 2: Add a `resolveCapabilityBaseUrl` helper**

In `services/capabilities/index.ts` (or a new `services/capabilities/resolveUrl.ts`), add a helper that other consumers can reuse:

```ts
import { getCapabilitiesRuntime } from "../../bootstrap/initCapabilities.js";
import type { CapabilityId } from "./types.js";

/**
 * Resolve the HTTP base URL for a bound capability via the runtime stores.
 * Returns null when:
 *   - subsystem not initialized
 *   - capability is unbound
 *   - bound host or service is missing
 *
 * Consumers fall back to env vars / defaults when this returns null.
 */
export function resolveCapabilityBaseUrl(capability: CapabilityId): string | null {
  try {
    const rt = getCapabilitiesRuntime();
    const binding = rt.bindings.get(capability);
    if (!binding) return null;
    const host = rt.hosts.get(binding.hostId);
    if (!host) return null;
    const service = host.services.find((s) => s.providerId === binding.providerId);
    if (!service) return null;
    return `http://${host.hostname}:${service.port}`;
  } catch {
    return null;
  }
}
```

Add a small unit test at `server/src/__tests__/services/capabilities/resolveUrl.test.ts` covering bound + unbound + uninitialized cases.

- [ ] **Step 3: Update `knowledgeConfig.ts`**

Replace the `MELMBOX_HOST`-based URL construction with a layered resolution:

```ts
// Before:
import { MELMBOX_HOST } from "./networkRegistry.js";
// ...
url: process.env.QDRANT_URL ?? `http://${MELMBOX_HOST}:6333`,
baseUrl: process.env.EMBEDDING_BASE_URL ?? `http://${MELMBOX_HOST}:11434`,

// After:
import { resolveCapabilityBaseUrl } from "../services/capabilities/index.js";

// Hoisted helper because the config is read at boot (before runtime init in some paths)
function vectorStoreUrl(): string {
  // 1. Explicit env override
  if (process.env.QDRANT_URL) return process.env.QDRANT_URL;
  // 2. Bound capability
  const fromBinding = resolveCapabilityBaseUrl("vector-store");
  if (fromBinding) return fromBinding;
  // 3. Fallback — unconfigured. Empty string forces qdrantStore.isAvailable() false.
  return "";
}

function embedderBaseUrl(): string {
  if (process.env.EMBEDDING_BASE_URL) return process.env.EMBEDDING_BASE_URL;
  const fromBinding = resolveCapabilityBaseUrl("embed");
  if (fromBinding) return fromBinding;
  return "";
}

// In the config object:
vectorStore: { url: vectorStoreUrl(), /* ... */ },
embedder: { baseUrl: embedderBaseUrl(), /* ... */ },
```

NOTE: There's a CIRCULAR ORDERING risk. `knowledgeConfig.ts` is read at module load; the capabilities runtime is initialized later in `initCapabilities()`. If `knowledgeConfig` is imported during boot before `initCapabilities` has run, `resolveCapabilityBaseUrl` returns null and the URLs are empty.

Read where `knowledgeConfig` is consumed:

```bash
grep -RnE "knowledgeConfig" server/src --include='*.ts' | grep -v __tests__ | head
```

If consumers read `KNOWLEDGE_CONFIG.vectorStore.url` at request-time (not module-load time), the timing issue resolves itself — by then `initCapabilities` has run.

Verify this by reading 2-3 of the consumers. If they read the URL eagerly at module load, the resolution needs to be deferred — turn `KNOWLEDGE_CONFIG` into getter functions (each call re-resolves) OR add a `refreshKnowledgeConfig()` function called from `initCapabilities` after stores are loaded.

The cleanest fix is to make `vectorStoreUrl()` and `embedderBaseUrl()` return the LATEST resolved URL on each call — by making `KNOWLEDGE_CONFIG.vectorStore` a getter:

```ts
export const KNOWLEDGE_CONFIG = {
  vectorStore: {
    get url(): string { return vectorStoreUrl(); },
    // ... other fields stay
  },
  embedder: {
    get baseUrl(): string { return embedderBaseUrl(); },
    // ...
  },
};
```

Getter pattern lets consumers read `KNOWLEDGE_CONFIG.vectorStore.url` at any time and always get the current binding.

- [ ] **Step 4: Update qdrantStore.ts**

Remove the `MELMBOX_HOST` import. The `DEFAULT_URL` constant was its only usage. If `qdrantStore.ts` consumes `KNOWLEDGE_CONFIG.vectorStore.url` directly (instead of building its own URL), this is just a delete. If it has its own `DEFAULT_URL` independent of knowledgeConfig, replace with `resolveCapabilityBaseUrl("vector-store")`.

```bash
grep -n "DEFAULT_URL\|MELMBOX_HOST\|new QdrantClient" server/src/services/knowledge/clients/qdrantStore.ts
```

Replace the URL source. Drop the `MELMBOX_HOST` import + the docstring reference to `MELMBOX_HOST`.

- [ ] **Step 5: Update ollamaEmbeddings.ts**

Same as qdrantStore — remove `MELMBOX_HOST` import; source URL from `KNOWLEDGE_CONFIG.embedder.baseUrl` (which now returns from binding).

- [ ] **Step 6: Run tests**

```bash
cd server && bun test src/__tests__/services/knowledge/ src/__tests__/services/capabilities/ 2>&1 | tail -10
```

Expected: existing knowledge tests still pass (the URL source change is invisible at request time when env-bootstrap synthesizes a host).

- [ ] **Step 7: Commit**

```bash
git add server/src/config/knowledgeConfig.ts server/src/services/knowledge/clients/qdrantStore.ts server/src/services/knowledge/clients/ollamaEmbeddings.ts server/src/services/capabilities/resolveUrl.ts server/src/services/capabilities/index.ts server/src/__tests__/services/capabilities/resolveUrl.test.ts
git commit -m "$(cat <<'EOF'
refactor(caps): migrate knowledgeConfig + qdrantStore + ollamaEmbeddings to resolver

knowledgeConfig.vectorStore.url and .embedder.baseUrl are now getters
that resolve at read-time:
  1. Env var override (QDRANT_URL / EMBEDDING_BASE_URL)
  2. resolveCapabilityBaseUrl(capability) → bound host
  3. empty string → consumer's isAvailable() returns false

qdrantStore and ollamaEmbeddings consume the config getters
unchanged, so they inherit the migration without modification. The
MELMBOX_HOST imports are dropped from all three files.

Behavior on the dev box (env vars set OR env-bootstrap synthesizing
a binding) is identical. Fresh installs with no env vars and no
bindings get empty URLs → isAvailable() false → consumers degrade.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 2: meilisearchClient (Pattern A)

Single file. Same URL-source migration pattern.

**Files:**
- Modify: `server/src/services/search/meilisearchClient.ts`
- Test: existing test (or smoke) — no new test needed if the migration preserves all public methods

### Steps

- [ ] **Step 1: Read current meilisearchClient.ts**

```bash
cat server/src/services/search/meilisearchClient.ts | head -50
```

Find the `baseUrl` construction and the `MELMBOX_HOST` import.

- [ ] **Step 2: Update URL source**

Replace:

```ts
import { MELMBOX_HOST } from "../../config/networkRegistry.js";
// ...
baseUrl: process.env.MEILISEARCH_URL ?? `http://${MELMBOX_HOST}:7700`,
```

with:

```ts
import { resolveCapabilityBaseUrl } from "../capabilities/resolveUrl.js";

function meilisearchBaseUrl(): string {
  if (process.env.MEILISEARCH_URL) return process.env.MEILISEARCH_URL;
  return resolveCapabilityBaseUrl("search-index") ?? "";
}
```

If the client is constructed at module load (via `new MeilisearchClient(meilisearchBaseUrl())`), this may freeze the URL at boot. Either:
- Lazy-construct the client on first use, OR
- Make the URL field a getter on the client class (read at every request)

Read how the client is constructed:

```bash
grep -n "new MeilisearchClient\|export const meilisearchClient" server/src/services/search/meilisearchClient.ts
```

If it's `export const meilisearchClient = new MeilisearchClient(...)`, switch to a lazy getter or refactor.

- [ ] **Step 3: Run tests**

```bash
cd server && bun test src/__tests__/services/search/ 2>&1 | tail -5
```

Or if no such test, run a broader smoke:

```bash
cd server && bun test src/__tests__/tools/ 2>&1 | tail -5
```

- [ ] **Step 4: Commit**

```bash
git add server/src/services/search/meilisearchClient.ts
git commit -m "$(cat <<'EOF'
refactor(caps): migrate meilisearchClient to resolver

baseUrl resolution order:
  1. MEILISEARCH_URL env var
  2. resolveCapabilityBaseUrl("search-index") via binding
  3. empty string → client.isAvailable() false

Drops the MELMBOX_HOST import.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 3: Web tools (Pattern B)

Web tools — `webCrawl`, `webScrape`, `webSearch` — currently use the MCP gateway path (`mcpClient.callTool("crawl4ai", ...)`). Phase C+1 prefers the resolver-typed `WebFetchClient` when bound, falls back to MCP otherwise.

**Files:**
- Modify: `server/src/tools/web/webCrawl.ts`
- Modify: `server/src/tools/web/webScrape.ts`
- Modify: `server/src/tools/web/webSearch.ts`
- Test: existing tests + new "uses resolver when bound" tests

### Steps

- [ ] **Step 1: Read the existing tools**

```bash
for f in server/src/tools/web/web{Crawl,Scrape,Search}.ts; do echo "=== $f ==="; head -60 "$f"; done
```

Identify the call site that does `mcpClient.callTool("crawl4ai", ...)`. Each tool has a similar shape: check MCP connection, call tool, extract markdown.

- [ ] **Step 2: Add resolver-first path**

For each of the 3 files, insert at the call-site:

```ts
import { getCapabilitiesRuntime } from "../../bootstrap/initCapabilities.js";

async function fetchViaResolver(url: string): Promise<string | null> {
  try {
    const rt = getCapabilitiesRuntime();
    const client = rt.resolver.tryGetClient("web-fetch");
    if (!client) return null;
    const result = await client.fetch(url);
    return result.markdown;
  } catch {
    return null;
  }
}

// At the existing call site:
const viaResolver = await fetchViaResolver(url);
if (viaResolver !== null) return viaResolver;
// Existing MCP path stays as the fallback:
if (mcpClient.isConnected("crawl4ai")) { /* existing code */ }
```

Similarly for `webCrawl` (uses `.crawl()` instead of `.fetch()`):

```ts
async function crawlViaResolver(startUrl: string, depth: number, maxPages: number): Promise<string | null> {
  try {
    const rt = getCapabilitiesRuntime();
    const client = rt.resolver.tryGetClient("web-fetch");
    if (!client) return null;
    const results = await client.crawl(startUrl, { depth, maxPages });
    return results.map((r) => r.markdown).join("\n\n---\n\n");
  } catch { return null; }
}
```

- [ ] **Step 3: Run tests**

```bash
cd server && bun test src/__tests__/tools/web/ 2>&1 | tail -5
```

If no existing tests cover the new resolver path, add a smoke test that mocks the resolver runtime + asserts the tool uses it when bound.

- [ ] **Step 4: Commit**

```bash
git add server/src/tools/web
git commit -m "$(cat <<'EOF'
refactor(caps): web tools prefer web-fetch capability when bound

webCrawl / webScrape / webSearch now try tryGetClient("web-fetch")
first; fall back to the existing MCP crawl4ai path when unbound.
This way operators configuring Crawl4AI through Hosts get typed
WebFetchClient access; legacy MCP-based deployments keep working.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 4: Video tools (Pattern B + Pattern A for LTX)

Video tools — `generateVideo`, `comfyuiProgress`, `comfyuiWorkflow` — currently use direct fetch to `http://192.168.30.50:8188` (hardcoded). LTX_HOST in `ltx/constants.ts` is `MELMBOX_HOST`.

**Files:**
- Modify: `server/src/services/ltx/constants.ts` — drop `MELMBOX_HOST`; derive `LTX_HOST` from video-gen binding
- Modify: `server/src/tools/video/generateVideo.ts` — use VideoGenClient when bound; fall back to direct fetch
- Modify: `server/src/tools/video/comfyuiProgress.ts` — same
- (Optional) Modify: `server/src/tools/video/comfyuiWorkflow.ts` — neutralize doc comments mentioning melmbox

### Steps

- [ ] **Step 1: Read existing video tools**

```bash
cat server/src/services/ltx/constants.ts
head -50 server/src/tools/video/generateVideo.ts
head -50 server/src/tools/video/comfyuiProgress.ts
```

Identify URL constructions.

- [ ] **Step 2: Update `ltx/constants.ts`**

```ts
// Before:
import { MELMBOX_HOST } from "../../config/networkRegistry.js";
export const LTX_HOST = MELMBOX_HOST;

// After:
import { getCapabilitiesRuntime } from "../../bootstrap/initCapabilities.js";

/** Resolved at read-time so the binding can change without restart. */
export function getLtxHost(): string {
  try {
    const rt = getCapabilitiesRuntime();
    const binding = rt.bindings.get("video-gen");
    if (!binding) return "";
    const host = rt.hosts.get(binding.hostId);
    return host?.hostname ?? "";
  } catch { return ""; }
}

// Back-compat shim for callers that import LTX_HOST directly:
export const LTX_HOST = new Proxy({}, {
  get: () => getLtxHost(),
}) as unknown as string;
// Actually, simpler: just deprecate LTX_HOST and have all callers use getLtxHost().
// Update grep usages.
```

NOTE: `LTX_HOST` is `MELMBOX_HOST` so it's a hostname (no port). SSH operations use the bare hostname. Don't add `http://` here.

Use simple function form:

```ts
export function getLtxHost(): string { /* as above */ }
```

Then update callers:

```bash
grep -RnE "LTX_HOST" server/src --include='*.ts' | grep -v __tests__ | head
```

Replace `LTX_HOST` → `getLtxHost()` at each call site.

- [ ] **Step 3: Update video tools**

For `generateVideo.ts`:

```ts
import { getCapabilitiesRuntime } from "../../bootstrap/initCapabilities.js";

function resolveComfyuiBaseUrl(): string {
  try {
    const rt = getCapabilitiesRuntime();
    const binding = rt.bindings.get("video-gen");
    if (!binding) return "";
    const host = rt.hosts.get(binding.hostId);
    const service = host?.services.find((s) => s.providerId === binding.providerId);
    if (!host || !service) return "";
    return `http://${host.hostname}:${service.port}`;
  } catch { return ""; }
}

// Replace the hardcoded URL with: resolveComfyuiBaseUrl() (with empty-string fallback signaling unconfigured)
```

OR — preferably — use the resolver's typed `VideoGenClient`:

```ts
async function submitWorkflowViaResolver(workflow: unknown): Promise<{ jobId: string } | null> {
  try {
    const rt = getCapabilitiesRuntime();
    const client = rt.resolver.tryGetClient("video-gen");
    if (!client) return null;
    return await client.submit(workflow as Record<string, unknown>);
  } catch { return null; }
}
```

The `comfyuiProgress.ts` polling code can stay (it polls /history directly) — just needs its base URL from the resolver instead of hardcoded.

- [ ] **Step 4: Run tests**

```bash
cd server && bun test src/__tests__/tools/video/ src/__tests__/services/ltx/ 2>&1 | tail -5
```

- [ ] **Step 5: Commit**

```bash
git add server/src/services/ltx/constants.ts server/src/tools/video
git commit -m "$(cat <<'EOF'
refactor(caps): migrate video tools to video-gen capability

generateVideo + comfyuiProgress derive their ComfyUI base URL from
the video-gen binding (with hardcoded fallback removed when no env
var is set). LTX_HOST is replaced by a getLtxHost() function that
reads the binding at call-time, so SSH-based LTX operations work
against whatever host the operator configured.

Drops MELMBOX_HOST imports from services/ltx/constants.ts.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 5: youtubeDispatch MeTube fallback (Pattern B)

The existing `youtubeDispatch.ts` has a `tryMetube` fallback that uses MCP. Phase C+1 prefers the typed `MediaDownloadClient`.

**Files:**
- Modify: `server/src/tools/download/youtubeDispatch.ts`

### Steps

- [ ] **Step 1: Read existing dispatch**

```bash
head -100 server/src/tools/download/youtubeDispatch.ts
grep -n "tryMetube\|metube\|MeTube" server/src/tools/download/youtubeDispatch.ts | head
```

Find `tryMetube(url, format)` — it likely calls `mcpClient.callTool("metube", "metube_add_download", ...)`.

- [ ] **Step 2: Add resolver path**

Before the existing `tryMetube`:

```ts
async function tryMetubeViaResolver(url: string, format: string): Promise<string | null> {
  try {
    const rt = getCapabilitiesRuntime();
    const client = rt.resolver.tryGetClient("media-download");
    if (!client) return null;
    const { jobId } = await client.submit(url, { format });
    return `Submitted to MeTube (queue id: ${jobId})`;
  } catch { return null; }
}

// In the dispatch flow, before tryMetube:
const viaResolver = await tryMetubeViaResolver(url, format);
if (viaResolver) return viaResolver + " (note: file downloads to the configured media-download host)";
// Existing MCP path stays as fallback
```

The string about "file downloads to melmbox" becomes "file downloads to the configured media-download host" — neutralizing the melmbox literal in this file too.

- [ ] **Step 3: Run tests**

```bash
cd server && bun test src/__tests__/tools/download/ 2>&1 | tail -5
```

- [ ] **Step 4: Commit**

```bash
git add server/src/tools/download/youtubeDispatch.ts
git commit -m "$(cat <<'EOF'
refactor(caps): youtubeDispatch prefers media-download capability when bound

The MeTube fallback path now tries tryGetClient("media-download")
first; falls back to the existing MCP path when unbound. The user-
facing note about file location now says "the configured media-
download host" instead of "melmbox".

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 6: Final regression sweep

Verification only — no commits.

### Steps

- [ ] **Step 1: Full Phase A+B+C+D+B+1+C+1 targeted suite**

```bash
cd server && bun test src/__tests__/services/capabilities/ src/__tests__/services/hosts/ src/__tests__/services/providers/ src/__tests__/services/agents/ src/__tests__/services/summarizer/ src/__tests__/services/knowledge/ src/__tests__/services/search/ src/__tests__/services/ltx/ src/__tests__/bootstrap/ src/__tests__/routes/agents.test.ts src/__tests__/routes/hosts.test.ts src/__tests__/routes/capabilities.test.ts src/__tests__/routes/hostHealthSse.test.ts src/__tests__/tools/web/ src/__tests__/tools/video/ src/__tests__/tools/download/ src/services/hosts/__tests__/ 2>&1 | tail -10
```

Expected: 258 (Phase B+1 baseline) + ~5 new tests from resolveUrl helper = ~263. All green; no new failures.

- [ ] **Step 2: Inventory remaining `MELMBOX_HOST` consumers**

```bash
grep -RnE "MELMBOX_HOST" server/src --include='*.ts' | grep -v __tests__ | head -20
```

Expected: should now be down to:
- `config/networkRegistry.ts` — definition (deleted in Phase F)
- `config/mcpServersStore.ts` — MCP defaults (Phase F)
- `services/metrics/resourceCollector.ts` — observability (Phase F)
- `services/agents/mermaidAgentService.ts` — mermaid agent (separate phase)
- `services/skills/skillQdrant.ts` — skill metadata (Phase F)

All four are explicit deferrals to Phase F. Production hot-path consumers should be clean.

- [ ] **Step 3: Boot smoke (gated)**

```bash
cd server && CAPABILITIES_BOOT_GATE=1 PORT=3098 timeout 5s bun src/index.ts 2>&1 | head -15 || true
```

Expected: `Capabilities subsystem initialized` — no errors.

- [ ] **Step 4: No commit needed.** If anything fails, fix at the offending task.

---

## Phase C+1 Exit Criteria

When all 6 tasks complete:

1. `knowledgeConfig.ts`, `qdrantStore.ts`, `ollamaEmbeddings.ts`, `meilisearchClient.ts` no longer import `MELMBOX_HOST`.
2. Web tools (webCrawl/webScrape/webSearch) and youtubeDispatch prefer the resolver client when bound.
3. Video tools and LTX derive their URLs from the video-gen binding.
4. Phase A+B+C+D+B+1+C+1 targeted test suite passes (~263 tests).
5. Remaining `MELMBOX_HOST` references are confined to the 5 deferred files (network registry, MCP defaults, resource metrics, mermaid agent, skill metadata).

Phase F can now mechanically delete the remaining references + `MELMBOX_HOST` itself + `data/agent-config.json` + the `/api/agents` shape adapter + legacy AgentsPanel.
