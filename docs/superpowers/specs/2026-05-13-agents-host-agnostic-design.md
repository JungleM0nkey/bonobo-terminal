# Agents → Host-Agnostic Capability Providers

**Status:** Design (pre-implementation)
**Date:** 2026-05-13
**Author:** brainstorming session, reviewed by expert critique panel
**Scope:** Full host-agnostic pass — remove every hardcoded melmbox surface from the application before release.

---

## 1. Problem

Today the application has hardcoded references to a specific operator's inference server ("melmbox"). The most visible instance is the Settings → Agents panel, which renders a "melmbox" section automatically regardless of whether such a host exists. The same coupling leaks through summarization, embeddings, vector store, full-text search, web crawling, video generation, and media download surfaces — totaling 22 production files plus `MELMBOX_HOST` itself.

As we prepare the app for release on other machines, environments, and networks, every "is melmbox up?" assumption must become a user-managed, capability-shaped configuration that:

- starts empty on a fresh install (no melmbox, no IPs, no labels);
- lets the operator add hosts and discover services on them;
- binds capabilities (vision, summarize, embed, etc.) to (host, service, resource) tuples chosen by the user;
- migrates the existing dev setup one time without operator action;
- never lets a literal `melmbox` or `192.168.30.50` regress into production paths (CI-enforced).

## 2. Conceptual model

Three layers:

```
Consumers (visionAgent, summarizer, embeddings, qdrant, …)
   │
   ▼ getClient("vision")
Capability Registry — declares capabilities + bindings
   │
   ▼
Providers (ollama, qdrant, meilisearch, crawl4ai, comfyui, metube, openai-compat, …)
   │
   ▼ ServiceHandle
Host Store — user-managed hosts and their enabled services
```

**Vocabulary:**

- **Provider** — a plug for a service kind (e.g. "Ollama HTTP API"). Knows how to probe, list resources, and make typed requests.
- **Capability** — a verb the app needs (e.g. "vision"). Declared once in code, satisfied by zero-or-more providers.
- **Host** — a user-added machine (`hostname` + label). Carries one or more **Service** records — a `(providerId, port, auth)` triple.
- **Binding** — explicit user choice mapping one capability to one `(hostId, providerId, resource)`.

Relationships: 1 capability ↔ N compatible providers; 1 provider ↔ M capabilities (e.g. Ollama offers `summarize`, `embed`, `vision`).

### Capability list

| Capability id     | Description                              | Probe SLO | Request SLO | Freshness window |
|-------------------|------------------------------------------|-----------|-------------|------------------|
| `vision`          | Image analysis                           | 3 s       | 60 s        | 60 s             |
| `summarize`       | Full conversation compaction             | 3 s       | 30 s        | 60 s             |
| `summarize.fast`  | Tool-result aging / fast compaction      | 2 s       | 5 s         | 60 s             |
| `embed`           | Vector embeddings                        | 3 s       | 10 s        | 60 s             |
| `research`        | Multi-turn research agent                | 3 s       | 90 s        | 60 s             |
| `vector-store`    | Vector database operations               | 3 s       | 5 s         | 60 s             |
| `search-index`    | Full-text search index                   | 3 s       | 5 s         | 60 s             |
| `web-fetch`       | Web scraping                             | 3 s       | 30 s        | 60 s             |
| `video-gen`       | Video generation                         | 5 s       | 600 s       | 120 s            |
| `media-download`  | Media download                           | 3 s       | 30 s        | 60 s             |

**Probe SLO:** maximum wall-clock for a single probe. Past this it is "unreachable."
**Request SLO:** default request deadline at the resolver layer; provider clients may shorten but not extend.
**Freshness window:** if `now - lastProbe.at > window` and the value is consulted by the UI status pulse, the pulse renders as "stale" (yellow) until the next probe completes.

### Single binding, no implicit fallback (v1 behavior change)

Each capability binds to exactly one `(hostId, providerId, resource)`. The data model has no `fallback` field. If the bound service is offline, the capability is offline; the orchestrator surfaces a typed error and the user reconfigures in Settings.

**This is a behavior change from today.** `visionAgent.ts` currently has an implicit chain `melmbox → remote-vision-preset → null`. After this work the chain disappears; a missing vision binding produces a clear error message instead of silently trying a remote preset. We accept this trade — predictability beats hidden fallback. Release notes must call this out.

> NOTE (deferred): if user feedback shows operators routinely want primary+fallback, add `fallback?: BindingRecord` to bindings in a follow-up. Not v1.

## 3. Data model & storage

Three JSON files plus an in-memory capability declaration. JSON-file backing via `jsonFileStore.ts` (consistent with `agent-config.json`, `preset-overrides.json`, `mcp-servers.json`). SQLite considered and deferred — same file-watcher invalidation, same `.list()/.get()/.upsert()` API; swap later if churn warrants.

### `server/data/hosts.json`

```jsonc
{
  "$schema": "./schemas/hosts.schema.json",
  "version": 1,
  "hosts": [
    {
      "id": "host_01HX...",
      "label": "NAS",
      "hostname": "192.168.1.50",
      "createdAt": "2026-05-13T10:00:00Z",
      "bootstrappedFromEnv": false,
      "services": [
        {
          "providerId": "ollama",
          "port": 11434,
          "enabled": true,
          "auth": null,
          "lastProbe": { "at": "...", "ok": true, "latencyMs": 12, "discovered": { ... } }
        }
      ]
    }
  ]
}
```

`host_local` is a reserved id auto-seeded on first boot with hostname `127.0.0.1` (see §7 N5 resolution). It appears in the store like any other host; the resolver and UI treat it uniformly.

### `server/data/capability-bindings.json`

```jsonc
{
  "$schema": "./schemas/capability-bindings.schema.json",
  "version": 1,
  "bindings": {
    "vision":         { "hostId": "host_01HX...", "providerId": "ollama", "model": "qwen2.5-vl:7b" },
    "summarize":      { "hostId": "host_01HX...", "providerId": "ollama", "model": "qwen3:8b-q4_K_M" },
    "summarize.fast": { "hostId": "host_local",   "providerId": "ollama", "model": "granite4:350m" },
    "embed":          { "hostId": "host_01HX...", "providerId": "ollama", "model": "pplx-embed:0.6b" },
    "research":       { "hostId": "host_local",   "providerId": "ollama", "model": "qwen3:1.7b" },
    "vector-store":   { "hostId": "host_01HX...", "providerId": "qdrant" },
    "search-index":   { "hostId": "host_01HX...", "providerId": "meilisearch" },
    "web-fetch":      { "hostId": "host_01HX...", "providerId": "crawl4ai" },
    "video-gen":      { "hostId": "host_01HX...", "providerId": "comfyui" },
    "media-download": { "hostId": "host_01HX...", "providerId": "metube" }
  }
}
```

Unbound capabilities are absent from the object.

### `server/data/binding-history.json`

Audit log of binding changes, last 50 events:

```jsonc
{
  "events": [
    { "at": "2026-05-13T10:00:00Z", "capability": "vision", "from": null,
      "to": { "hostId": "host_01HX...", "providerId": "ollama", "model": "qwen2.5-vl:7b" } }
  ]
}
```

Trivial to add; pays off in debugging when a production-critical capability silently rebound to an offline host.

### Auth shape (per service)

```jsonc
"auth": null
// or
"auth": { "kind": "bearer", "tokenEnv": "NAS_OLLAMA_TOKEN" }
// or
"auth": { "kind": "bearer", "token": "plaintext-for-quick-testing" }
// or
"auth": { "kind": "header", "name": "X-API-Key", "valueEnv": "..." }
```

Plaintext is allowed; Settings UI renders a one-line warning chip next to plaintext-storing hosts (matches existing `.auth-token` posture).

### In-memory capability declaration

`server/src/services/capabilities/registry.ts`:

```ts
export const CAPABILITIES: CapabilityDef[] = [
  { id: "vision",         label: "Image analysis",      requires: ["chat", "vision-input"],
    slo: { probeMs: 3000,  requestMs: 60000,  freshnessMs: 60000 } },
  { id: "summarize",      label: "Conversation summary", requires: ["chat"],
    slo: { probeMs: 3000,  requestMs: 30000,  freshnessMs: 60000 } },
  { id: "summarize.fast", label: "Fast summary",         requires: ["chat"], optional: true,
    slo: { probeMs: 2000,  requestMs: 5000,   freshnessMs: 60000 } },
  // … remaining capabilities …
];
```

`requires` names abstract `ProviderOffer` values; a provider matches a capability if its declared `offers` ⊇ the required set.

### What this replaces

| Today                                    | After                                            |
|-----------------------------------------|--------------------------------------------------|
| `server/data/network-hosts.json`        | `server/data/hosts.json`                         |
| `server/data/agent-config.json`         | rolled into `capability-bindings.json`           |
| `MELMBOX_HOST` constant                  | deleted                                          |
| `services/agents/agentConfigService.ts` | deleted; AGENT_DEFS derived from registry × bindings |
| `MELMBOX_OLLAMA_URL` etc. env vars       | honored as bootstrap seeds (§7), not primary path |

## 4. Provider interface & lifecycle

Providers register themselves on import via `registerProvider()` in `server/src/services/providers/index.ts` (side-effect symmetric with `tools/index.ts`). In-tree only for v1; no plugin loader.

`server/src/services/providers/types.ts`:

```ts
export interface CapabilityProvider {
  readonly id: string;                        // "ollama", "qdrant", …
  readonly label: string;
  readonly defaultPort: number;
  readonly offers: ProviderOffer[];
  readonly meta: { docsUrl?: string; iconKey?: string };

  probe(host: ServiceHandle, signal: AbortSignal): Promise<ProbeResult | null>;
  listResources(host: ServiceHandle, capability: CapabilityId): Promise<ResourceDescriptor[]>;
  client<C extends CapabilityId>(host: ServiceHandle, capability: C, binding: BindingRecord): CapabilityClient<C>;
}

export interface ServiceHandle {
  hostId: string;
  hostname: string;
  port: number;
  auth: AuthSpec | null;
  baseUrl: string;
  /** Builds Authorization / custom headers on demand. Env-var auth resolves
   *  at call time so token rotation in the shell takes effect without restart. */
  getHeaders(): Record<string, string>;
}
```

> NOTE (F-2 from panel): `CapabilityClient<C>` is a discriminated union keyed by string literal. Call sites MUST pass literals (`getClient("vision")`) to get a narrowed client type. Avoid passing a `CapabilityId` variable.

> NOTE (F-3 from panel): `probe` + `listResources` + `client` share `ServiceHandle` state, so the SRP smell of one interface doing three jobs is acceptable for v1. If the hot path needs a leaner contract later, split `ProviderIntrospection` from `ProviderClientFactory`.

### Provider directory layout

```
server/src/services/providers/
├── index.ts                  (barrel, side-effects)
├── types.ts
├── registry.ts               (Map<id, provider>; throws on duplicate id)
├── ollama/
│   ├── index.ts
│   ├── probe.ts              (GET /api/tags)
│   ├── modelTags.ts          (vision/embed detection)
│   ├── clients/{vision,summarize,embed,chat}.ts
│   ├── localRuntime.ts       (auto-start local ollama on first call to host_local)
│   └── auth.ts
├── qdrant/
├── meilisearch/
├── crawl4ai/
├── comfyui/
├── metube/
├── searxng-mcp/
├── openai-compat/            (Synthetic, Deepinfra, etc.)
└── llama-server/             (deferred — local presets keep their existing path)
```

### Boot-time drift assertions

In `assertCapabilityCoverage()`:

1. Every `provider.offers` value must be in the declared `ProviderOffer` enum.
2. Every `CapabilityDef.requires` value must be satisfied by ≥ 1 registered provider.
3. `registerProvider` throws on duplicate `providerId`.
4. Drift → `process.exit(78)` (matches `assertNoToolTierDrift` convention).

### Probe lifecycle

```
User adds host → hostStore.upsertDraft({hostname})
  → hostProbeService.probeAll(host)   (parallel, 5s total, 3s per probe)
  → ProbeResult[] surfaces in wizard as a checkbox list
  → user confirms → hostStore.commit(host, enabledServices)
  → Capabilities tab invites the user to pick bindings (no auto-bind)
```

After commit, `serviceHealthMonitor` polls each enabled service every 30 s. With ≤ 2 hosts (the realistic upper bound for self-hosted users) this is < 0.5 req/s of probe traffic. Spec ceiling: 1 probe / host / 15 s; round-robin if > 2 hosts.

> NOTE (N-3 from panel): `fs.watch` is unreliable on NFS, certain overlay FSes, and some macOS configs. The store invalidates clients on every `hosts.json` / `capability-bindings.json` write — `fs.watch` is treated as a best-effort optimization, with a 5 s polled mtime check as backup. Correctness MUST NOT depend on the watcher.

## 5. Capability resolution & consumer migration

`server/src/services/capabilities/resolver.ts`:

```ts
export function getClient<C extends CapabilityId>(capability: C): CapabilityClient<C>;
export function tryGetClient<C extends CapabilityId>(capability: C): CapabilityClient<C> | null;
export function describeBinding(capability: CapabilityId): BindingDescription;
```

Resolver behavior:

1. Look up binding for `capability`.
2. Look up host + service in `hosts.json`.
3. Look up provider in the registry.
4. Build a `ServiceHandle` (env-var auth resolves later, via `getHeaders()`).
5. Check the circuit breaker (§ Circuit breaker below).
6. Call `provider.client(handle, capability, binding)` — provider caches clients, this is cheap.

Errors are typed:

```ts
export class CapabilityUnboundError extends Error { constructor(public capability: CapabilityId); }
export class CapabilityOfflineError extends Error { constructor(public capability: CapabilityId, public hostId: string); }
export class CapabilityCircuitOpenError extends Error { constructor(public capability: CapabilityId, public retryAt: Date); }
```

### Circuit breaker (P0)

Per `(hostId, providerId)` tuple:

- 5 consecutive failures within 60 s → **open** for 30 s.
- After 30 s → **half-open**: next request is a probe; on success → **closed**, on failure → **open** another 30 s.
- `getClient` returns a client that throws `CapabilityCircuitOpenError` immediately while open (no network call).
- `tryGetClient` returns `null` while open — silent-degrade-friendly consumers (toolResultAger) treat this identically to "unbound."
- Emits SSE `circuit-state` for UI status pulses.

This is the difference between "chat continues to work" and "every tool call hangs for 30 s because Qdrant is down."

### Consumer migration table

| Consumer (today)                                  | After                                                         |
|---------------------------------------------------|---------------------------------------------------------------|
| `services/agents/visionAgent.ts`                  | `tryGetClient("vision")?.analyze(...)`; ~30 lines             |
| `services/agents/researchAgentService.ts`         | `tryGetClient("research")?.chat(...)`; fallback chain deleted |
| `services/agents/agentConfigService.ts`           | **deleted**                                                   |
| `services/summarizer/index.ts` + `melmboxQwen.ts` | `getClient("summarize")`; file renamed into ollama provider   |
| `services/localSummarizerService.ts`              | folded into `providers/ollama/localRuntime.ts`                |
| `services/knowledge/clients/qdrantStore.ts`       | `getClient("vector-store")`                                   |
| `services/search/meilisearchClient.ts`            | `getClient("search-index")`                                   |
| `tools/web/web_crawl.ts` etc.                     | `getClient("web-fetch")`                                      |
| `tools/video/*` (ComfyUI/LTX)                     | `tryGetClient("video-gen")`                                   |
| `tools/download/youtubeDispatch.ts` MeTube path   | `tryGetClient("media-download")`                              |
| `routes/system/system.ts` health endpoint         | iterates capabilities                                         |
| `config/networkRegistry.ts`, `data/network-hosts.json` | **deleted** after migration                              |
| `MELMBOX_HOST` constant + 13 import sites         | **deleted**                                                   |

### What stays the same

- `model-presets.json` and the llama-server lifecycle (`llamaManager`).
- `services/remoteModels/*` — already a clean abstraction; registers as a provider under `openai-compat/`.
- Tool routing, the chat orchestrator, and the per-round loop. They consume capabilities; they do not know about hosts.

### Error UX contract

Tool layer:

```
analyze_image error: Capability "vision" is not configured.
Open Settings → Capabilities to bind a vision provider, or pick a model
with native vision support.
```

Settings panel:

```
🟡 Vision · NAS (Ollama) — last probe failed 14 s ago    [Re-probe] [Reconfigure]
```

No banner spam in chat; problems surface only at the moment a tool tries to use a capability.

### `summarize.fast` graceful degrade contract

If `tryGetClient("summarize.fast")` returns `null`, callers MUST fall back to head/tail truncation (the existing fallback in `toolResultAger`). The orchestrator MUST flip `health.degraded.summarize_fast = true` so `/api/system/health` reports it. The UI surfaces a non-blocking status chip; chat continues.

Capabilities that **degrade silently when unbound**: `summarize.fast`, `summarize`, `embed` (memory recall disabled, `save_memory` returns a friendly error).

Capabilities that **surface a tool-level error when invoked unbound**: `vision`, `research`, `vector-store`, `search-index`, `web-fetch`, `video-gen`, `media-download`.

Capabilities **strictly required for the app to boot**: none. Local llama-server chat keeps working regardless.

## 6. Settings UI

Two tabs in the drawer:

```
Settings
├── General
├── Hosts          ← user-managed machines
├── Capabilities   ← capability → service bindings
├── Models
├── Tools
└── …
```

"Agents" disappears as a name.

### Hosts tab

Empty state offers two paths: `[ + Add host ]` (wizard) or quick-paste URL + `[ Probe ]`.

Wizard is a Mantine `<Stepper>`:

```
Step 1 — Identity          Step 2 — Probe              Step 3 — Bind (optional)
Label / Hostname           Concurrent probe of         Per-capability picker
                           known ports; checkbox       limited to compatible
                           list of discovered          (host, provider, resource).
                           services; manual port       Skip → bind later.
                           override.
```

Populated state shows one `<ConfigSection>` per host (reusing the existing `AgentHostSection` styles) with per-service rows: `name`, port, count of discovered resources, latency, status pulse. `[⋮]` menu: Disable, Delete, View JSON. Deleting a host cascades to bindings; affected capabilities show "was: NAS · Ollama · …" with a Rebind action.

### Capabilities tab

One row per capability:

- 🟢 bound + last probe within freshness window
- 🟡 bound + last probe stale or failed
- 🔴 bound but circuit breaker open
- ⚪ unbound

Each row's `<Select>` lists every `(host × provider × resource)` tuple compatible with the capability. The model picker stays inline (reuse from existing AgentRow). Above the list: `9/10 capabilities bound · 8 online · 1 circuit open`.

### Required `@bonobo/ui` work

None blocking. Existing primitives (`ConfigSection`, `TreeServiceRow`, `StatusPulse`, `Select`) cover the design. New host-side components (`<HostsPanel>`, `<AddHostWizard>`, `<CapabilitiesPanel>`) live in `src/components/settings/`. Promote to library only after we use them twice.

### Discoverable from chat?

Out of scope. Hosts and bindings are operator-level. The model learns about capabilities through tool availability and error messages; it never edits hosts.

## 7. Boot order, migration, env-var bootstrap

### Boot sequence

```ts
loadStaticConfig();
assertNoToolTierDrift();

await initProviders();          // register in-tree providers
await initHostStore();          // load hosts.json
await initCapabilityBindings(); // load capability-bindings.json
assertCapabilityCoverage();     // every requires satisfied by ≥1 provider
runOneShotMigration();          // translate legacy files
runBootstrapFromEnv();          // synthesize hosts from env vars if store empty
seedHostLocal();                // ensure host_local entry exists
startHealthMonitor();           // 30s background probes

app.route("/api", apiRoutes);
```

`seedHostLocal()`: on first boot, if the host store has no entry with id `host_local`, insert one with hostname `127.0.0.1`, services seeded by env vars (`LOCAL_OLLAMA_URL` etc.) or empty. From this point forward `host_local` is a regular store entry; the resolver and UI special-case nothing. (Resolves N5 from panel.)

### One-shot migration

`server/src/services/capabilities/migration.ts`, called once from boot:

1. If `hostStore.version >= 1 && hostStore.list().length > 0`, do nothing.
2. Read legacy `network-hosts.json` and `agent-config.json`. Missing or unparseable → skip step 3.
3. For each legacy host (excluding `local`), translate `services[]` to the new provider list (`Ollama` → `ollama`, etc.) and `upsert` into the host store. Per-host try/catch — bad entries are dropped with a warning.
4. Translate `AGENT_DEFS` + `agent-config.json` overrides to bindings; each binding only created if the target host/service is reachable in the new store.
5. Rename legacy files to `*.legacy.json` (not deleted; reversible for one release).
6. Log a one-line report: `[capabilities] migrated N hosts, M bindings`.

Migration is idempotent (re-runs are no-ops) and lossless for clean input.

> NOTE (A-2 from panel): three migration fixtures must exist as tests — (a) clean today's file, (b) missing `services[]` on one host, (c) unknown `providerId` reference. Each must produce a valid `hosts.json` with the bad parts dropped.

### Env-var bootstrap

If `hosts.json` is empty after migration:

```ts
const ENV_VAR_PROVIDER_MAP = [
  ["VISION_OLLAMA_URL",          "ollama"],
  ["RESEARCH_AGENT_URL",         "ollama"],
  ["RESEARCH_AGENT_MELMBOX_URL", "ollama"],
  ["LOCAL_OLLAMA_URL",           "ollama"],
  ["OLLAMA_URL",                 "ollama"],
  ["QDRANT_URL",                 "qdrant"],
  ["MEILISEARCH_URL",            "meilisearch"],
  ["CRAWL4AI_URL",               "crawl4ai"],
  ["COMFYUI_URL",                "comfyui"],
  ["LTX_URL",                    "comfyui"],
  ["METUBE_URL",                 "metube"],
];
```

For each set env var with a parseable URL, synthesize or extend a host by hostname. Hosts created this way carry `bootstrappedFromEnv: true` until the user edits/saves once. Bindings remain empty — the user picks in Settings.

### Local Ollama lifecycle

`providers/ollama/localRuntime.ts` owns "auto-start the local Ollama daemon on first call if any binding targets `host_local`." Idle-shutdown semantics from `localSummarizerService.ts` preserved.

### Auth resolution timing

`ServiceHandle.getHeaders()` reads env vars at every call. Tokens rotated in the shell take effect on the next request. Missing tokens at request time → request fires without the Authorization header; upstream 401/403 surfaces naturally. We do not pre-validate at boot.

### Health monitor

- Probes every enabled service every 30 s (configurable, `HEALTH_PROBE_INTERVAL_MS`).
- Updates in-memory `lastProbe`; persists to `hosts.json` ONLY on state transition.
- Emits SSE `host-health` for the frontend.
- Paused when `NODE_ENV === "test"`.

### Frontend boot

Settings drawer is lazy. On every page load the app subscribes once to `host-health` (+ `circuit-state`) SSE channels to keep status pulses live without per-component polling.

### Dev seeding without melmbox literals

A gitignored `server/data/hosts.local.json` may exist. On first boot only — same gate as the migration — if the host store is empty and the file exists, copy its contents into the store. Path added to `.gitignore`. This restores the developer's setup without leaking `melmbox` into source.

## 8. Acceptance scenarios

### Fresh install — no melmbox, no env vars

> **Given** `hosts.json` does not exist AND no `*_URL` env vars are set
> **When** the user starts the server for the first time
> **Then** the server boots without error; `assertCapabilityCoverage` passes; Settings → Hosts shows the empty state; chat with a local llama-server preset works; `analyze_image` returns "Capability 'vision' is not configured"; `toolResultAger` falls back to head/tail truncation and `/api/system/health` reports `degraded.summarize_fast = true`

### Upgrade — existing melmbox install

> **Given** the dev machine has the current `network-hosts.json` checked in with the melmbox host and the existing `agent-config.json`
> **When** the user starts the new server version for the first time
> **Then** the migration runs; `hosts.json` is created with one host labeled "Melmbox", hostname `192.168.30.50`, and 6 services; `capability-bindings.json` is created with 10 bindings; legacy files renamed to `*.legacy.json`; second boot is a no-op; chat features behave identically to the previous version

### User adds a new host via the wizard

> **Given** the user has at least one Ollama server reachable at `http://nas.local:11434`
> **When** they click `+ Add host`, enter label "NAS" and hostname "nas.local", and proceed through the wizard
> **Then** Step 2 probes the well-known ports concurrently and shows discovered services (Ollama with N models, other services as found); Step 3 lets them bind discovered services to capabilities; on Done, `hosts.json` contains the new host and `capability-bindings.json` is updated for any bindings they confirmed

### Bound host goes offline mid-session

> **Given** vision is bound to NAS Ollama and NAS becomes unreachable
> **When** the model calls `analyze_image` 5 times in a row
> **Then** the first 5 calls fail with `CapabilityOfflineError`; the circuit breaker opens; the 6th call short-circuits with `CapabilityCircuitOpenError` within milliseconds (no network wait); 30 s later a half-open probe runs; on success the breaker closes; on failure the breaker stays open another 30 s

## 9. Removal of melmbox literals

The following production files reference `melmbox`, `MELMBOX_HOST`, or `192.168.30.50` today. Each has a defined action in the migration phases (§10). The exact list is the source of truth for the CI grep guard:

| File                                                  | Action                                                        |
|-------------------------------------------------------|---------------------------------------------------------------|
| `server/src/config/networkRegistry.ts`                | delete                                                        |
| `server/src/config/knowledgeConfig.ts`                | drop `MELMBOX_HOST`; URL via resolver                         |
| `server/src/services/agents/visionAgent.ts`           | rewrite via `getClient("vision")`                             |
| `server/src/services/agents/researchAgentService.ts`  | rewrite via `getClient("research")`                           |
| `server/src/services/agents/agentConfigService.ts`    | delete                                                        |
| `server/src/routes/models/agents/agents.ts`           | rewrite as `/api/hosts` + `/api/capabilities`                 |
| `server/src/services/search/meilisearchClient.ts`     | drop `MELMBOX_HOST`                                           |
| `server/src/services/knowledge/clients/qdrantStore.ts`| drop `MELMBOX_HOST`                                           |
| `server/src/services/summarizer/melmboxQwen.ts`       | rename to `providers/ollama/clients/summarize.ts`             |
| `server/src/services/summarizer/index.ts`             | thin shim over `getClient("summarize{,.fast}")`               |
| `server/src/services/ltx/{service,ssh}.ts`            | hostname from `video-gen` binding                             |
| `server/src/tools/video/*`                            | URL via resolver; doc strings neutralized                     |
| `server/src/tools/download/youtubeDispatch.ts`        | host label dynamic                                            |
| `server/src/tools/agents/analyzeImage.ts`             | error string neutralized                                      |
| `server/src/routes/system/benchmarks.ts`              | whitelist sourced from host store                             |
| `server/src/benchmarks/lfm-benchmark.ts`              | unchanged; one-line comment marks intentional hardcode (research script, not shipped runtime) |
| `server/src/services/ssh/sshConfigParser.ts`          | comment-only change                                           |
| `server/data/mcp-servers.json`                        | rekey melmbox-suffixed entries to neutral names               |
| `shared/src/knowledgeMap.ts`                          | example labels neutralized                                    |
| `src/hooks/models/useMelmboxStatus.ts`                | rename to `useHostHealth.ts`, generalize                      |
| `src/components/knowledge-map/knowledgeMapData.ts`    | dynamic node per host                                         |
| `src/stores/uiStore.ts`                               | drop `melmbox`-keyed state                                    |

### CI grep guard

`server/scripts/check-no-melmbox.sh`:

```bash
set -e
hits=$(grep -RnE '\bmelmbox\b|192\.168\.30\.50' \
  server/src src shared/src \
  --include='*.ts' --include='*.tsx' --include='*.json' \
  --exclude-dir=__tests__ \
  --exclude='*.legacy.json' \
  --exclude='*.live.ts' \
  --exclude='hosts.json' \
  --exclude='lfm-benchmark.ts' || true)
if [ -n "$hits" ]; then
  echo "Melmbox literal found in production code:"
  echo "$hits"
  exit 1
fi
```

Wired into `bun run check` and pre-merge CI.

## 10. API changes

| Route                    | Status                                                                 |
|--------------------------|------------------------------------------------------------------------|
| `GET /api/agents`        | kept for ONE release as a shape adapter — reads new stores, renders old shape. Dropped next release. **No 308 redirect.** (Resolves N6 from panel.) |
| `GET /api/hosts`         | list                                                                   |
| `POST /api/hosts`        | create draft                                                           |
| `POST /api/hosts/probe`  | probe a draft (used by wizard step 2)                                  |
| `PATCH /api/hosts/:id`   | update                                                                 |
| `DELETE /api/hosts/:id`  | delete + cascade unbind                                                |
| `GET /api/capabilities`  | list with status + binding info                                        |
| `PUT /api/capabilities/:id/binding`   | set                                                       |
| `DELETE /api/capabilities/:id/binding`| unbind                                                    |
| `GET /api/system/health` | adds `degraded: { summarize_fast?, summarize?, embed? }` flags         |

SSE channels: `host-health` (probe state changes), `circuit-state` (breaker transitions).

## 11. Roadmap (phased)

Each phase ends with the app in a working state.

| Phase | Goal                                                                                  | Exit criteria                                                            |
|-------|---------------------------------------------------------------------------------------|--------------------------------------------------------------------------|
| **A** | Foundations: types, registry, stores, resolver, schemas. Gated behind `CAPABILITIES_BOOT_GATE=1`. | typecheck green; unit tests on stores + resolver green                   |
| **B** | First two providers (Ollama, openai-compat) + conformance harness                     | `scripts/resolver-demo.ts` round-trips vision/summarize/embed             |
| **C** | Migrate the four agent consumers (vision, research, summarizer, qdrant/meilisearch); circuit breaker shipped | per-consumer PR; `test:live` green                                       |
| **D** | Settings UI: Hosts tab + Add wizard + Capabilities tab; SSE wiring; `useHostHealth`   | wizard playwright e2e green                                              |
| **E** | Migration + env bootstrap + `seedHostLocal` + health monitor + grep guard             | clean checkout boots; `bun run check` green                              |
| **F** | Remove every melmbox literal per § 9 table; delete `networkRegistry.ts`, `agentConfigService.ts`, `network-hosts.json` | `bun run check` green; grep guard finds zero hits                        |
| **G** | Polish: docs links in wizard, quickstart presets, conformance test matrix per provider, deprecation cleanup of `/api/agents` adapter | follow-ups closed; deferred items documented                              |

### Risk register

| Risk                                                          | Likelihood | Mitigation                                                                     |
|---------------------------------------------------------------|------------|--------------------------------------------------------------------------------|
| Resolver-cache invalidation bugs                              | Medium     | `fs.watch` + 5 s polled mtime backup; integration test asserts new client after edit |
| Auth header leaks into chat logs                              | Low        | `RemoteServiceClient` already redacts `Authorization`; lint rule on providers   |
| Behavior change: implicit vision fallback disappears          | Medium     | Documented in release notes; deferred `fallback?` field if user feedback warrants |
| Migration runs on half-corrupted legacy file                  | Low        | `safeParseJson` + per-host try/catch; bad parts dropped with warning           |
| Probe storm against a slow host                               | Low        | `Promise.allSettled` + 3 s/5 s deadlines; round-robin if > 2 hosts             |
| `fs.watch` unreliable on NFS / overlay FS                     | Medium     | Polled mtime backup is correctness path; watcher is best-effort                |
| Circuit-breaker false positives during normal load            | Low        | 5-failure / 60 s threshold tuned generously; SSE makes state debuggable        |

### Explicitly deferred (follow-up specs)

- Third-party / external provider plugins (loader runtime).
- Per-host TLS / CA bundles.
- Per-binding fallback chains.
- OS keyring secret storage.
- Multi-network "I have two NASes, prefer the closer one based on RTT" auto-selection.
- Provider hot-reload without server restart.

## 12. Exit criteria

The work is "done" when all of:

1. `rg -i 'melmbox|192\.168\.30\.50' server/src src shared/src` returns zero hits outside tests, archives, and `lfm-benchmark.ts`.
2. Clean clone + `bun install` + `bun run dev` boots with no `hosts.json` and the Settings → Hosts tab shows the empty state.
3. `bun run check` (typecheck + tests + grep guard) green.
4. Wizard binds 10/10 capabilities; all chat features that depend on a remote host work without restart.
5. On the dev machine, after the migration runs once, the day-to-day chat experience is identical to today.
