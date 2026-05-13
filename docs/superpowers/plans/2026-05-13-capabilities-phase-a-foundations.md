# Capabilities — Phase A Foundations Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the type system, registry, JSON-backed stores, resolver, schemas, and boot wiring for the new host-agnostic capability/provider model — gated behind `CAPABILITIES_BOOT_GATE=1` so production behavior is unchanged. No provider implementations and no consumer migrations yet; those are Phases B and C.

**Architecture:** A new subsystem at `server/src/services/capabilities/` (capability registry, resolver, typed errors) and `server/src/services/hosts/` (host store, binding store, binding history). Stores back to JSON files via the existing `jsonFileStore.ts`. Provider plumbing lives at `server/src/services/providers/` but only the interface, registry, and one no-op stub provider land in this phase to prove drift assertions work. Boot integration goes through a new `bootstrap/initCapabilities.ts` called from `startup.ts`, gated by `CAPABILITIES_BOOT_GATE` env var.

**Tech Stack:** Bun 1.3 + TypeScript + `bun:test`. No new dependencies. Reuses `jsonFileStore.ts` for atomic writes and `createLogger` for logging.

**Spec:** [`docs/superpowers/specs/2026-05-13-agents-host-agnostic-design.md`](../specs/2026-05-13-agents-host-agnostic-design.md) (commit `5408607`). This plan implements **Phase A only** — §3 data model (types, schemas, stores), §4 provider interface skeleton, §5 resolver skeleton + circuit breaker scaffolding (full implementation in Phase C), §7 boot integration (gated).

---

## Conventions

- **Runtime:** Bun. ESM imports use `.js` extension for local files (e.g. `import { capabilityRegistry } from "./registry.js"`).
- **Test framework:** `bun:test`. Run a single file with `cd server && bun test src/__tests__/path/to/file.test.ts`. Run the server suite with `cd server && bun test`.
- **Test location:** mirror source under `server/src/__tests__/`. E.g. `services/capabilities/resolver.ts` → `__tests__/services/capabilities/resolver.test.ts`.
- **Determinism:** when behavior depends on time, accept an optional `now: () => number` parameter and pass a constant from the test. No `Date.now()` directly in production code paths that need testing.
- **Commits:** one commit per task. Use `feat(caps): <short subject>` for new behavior, `test(caps): …` for test-only commits. Co-author footer: `Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>`.
- **Barrel imports:** `services/capabilities/index.ts` and `services/hosts/index.ts` export the public surface. Outside-package code MUST import via a barrel. Tests may deep-import.
- **No emojis in user-facing strings** (per existing CLAUDE.md rule).
- **TDD cycle per task:** write the failing test → run it (verify fail) → implement → run again (verify pass) → commit. Never commit a red test.
- **Gating:** The boot integration MUST NOT run unless `process.env.CAPABILITIES_BOOT_GATE === "1"`. This way Phase A ships behind a flag and existing behavior is untouched until Phase C consumers are migrated.

---

## File Map

### Backend — create

| File | Responsibility |
|------|---------------|
| `server/src/services/capabilities/index.ts` | Barrel: re-exports `getClient`, `tryGetClient`, `describeBinding`, `CAPABILITIES`, errors, types |
| `server/src/services/capabilities/types.ts` | `CapabilityId`, `CapabilityDef`, `CapabilitySlo`, `ProviderOffer`, `BindingRecord`, `BindingDescription` |
| `server/src/services/capabilities/registry.ts` | `CAPABILITIES` array (10 entries) + `getCapability(id)` + `assertCapabilityCoverage()` |
| `server/src/services/capabilities/resolver.ts` | `getClient`, `tryGetClient`, `describeBinding` with circuit-breaker hook (breaker itself is a stub for Phase A) |
| `server/src/services/capabilities/errors.ts` | `CapabilityUnboundError`, `CapabilityOfflineError`, `CapabilityCircuitOpenError` |
| `server/src/services/capabilities/breaker.ts` | Per-`(hostId, providerId)` circuit breaker. Phase A: interface + naive always-closed impl + tests for the deterministic state machine |
| `server/src/services/providers/index.ts` | Side-effect-importing barrel. In Phase A imports only `./_test-stub/index.js` so coverage assertion has one provider to find |
| `server/src/services/providers/types.ts` | `CapabilityProvider`, `ServiceHandle`, `ProbeResult`, `ResourceDescriptor`, `CapabilityClient<C>` mapped type |
| `server/src/services/providers/registry.ts` | `registerProvider(p)`, `getProvider(id)`, `listProviders()`. Throws on duplicate id. |
| `server/src/services/providers/_test-stub/index.ts` | Minimal provider that registers itself and offers nothing. Lets coverage assertion pass with zero real providers shipped. Stripped in Phase B. |
| `server/src/services/hosts/index.ts` | Barrel: re-exports `hostStore`, `bindingStore`, `bindingHistory`, types |
| `server/src/services/hosts/types.ts` | `Host`, `HostService`, `AuthSpec`, `LastProbe`, `BindingsFile`, `BindingHistoryEvent` |
| `server/src/services/hosts/hostStore.ts` | JSON-backed store; `list()`, `get(id)`, `upsert(host)`, `delete(id)`, `getVersion()`. Atomic writes via `saveJson`. |
| `server/src/services/hosts/bindingStore.ts` | JSON-backed store; `getAll()`, `get(capId)`, `set(capId, binding)`, `delete(capId)`. Writes through to `bindingHistory` on change. |
| `server/src/services/hosts/bindingHistory.ts` | Append-only audit log capped at 50 events; `append(event)`, `list()`. |
| `server/src/services/hosts/seedHostLocal.ts` | Ensures a `host_local` entry exists in the host store (hostname `127.0.0.1`, empty services). Idempotent. |
| `server/src/bootstrap/initCapabilities.ts` | Gated boot init: load stores, register providers, run drift assertion, seed `host_local`. Called from `startup.ts`. |
| `server/data/schemas/hosts.schema.json` | JSON Schema for `hosts.json` |
| `server/data/schemas/capability-bindings.schema.json` | JSON Schema for `capability-bindings.json` |
| `server/data/schemas/binding-history.schema.json` | JSON Schema for `binding-history.json` |

### Backend — modify

| File | Change |
|------|--------|
| `server/src/index.ts` | Insert `await initCapabilities(log)` between `initEarlySubsystems()` and `startBackgroundTasks()`. No-op unless `CAPABILITIES_BOOT_GATE=1`. |
| `server/src/bootstrap/startup.ts` | Export `initCapabilities` from this module so `index.ts` stays composition-only. |

### Tests — create

| File | Covers |
|------|--------|
| `server/src/__tests__/services/capabilities/registry.test.ts` | `CAPABILITIES` shape, `getCapability`, `assertCapabilityCoverage` happy path + drift detection |
| `server/src/__tests__/services/capabilities/resolver.test.ts` | `getClient` unbound → throws; bound → returns provider's client; `tryGetClient` returns null when unbound |
| `server/src/__tests__/services/capabilities/breaker.test.ts` | State transitions: closed → open at 5/60s → half-open after 30s → closed on success; deterministic via injected clock |
| `server/src/__tests__/services/capabilities/errors.test.ts` | All three error subclasses carry the right fields |
| `server/src/__tests__/services/providers/registry.test.ts` | `registerProvider` duplicate id throws; `getProvider` returns registered instance |
| `server/src/__tests__/services/hosts/hostStore.test.ts` | Persist + reload roundtrip; `upsert` insert vs update; `delete`; version bump |
| `server/src/__tests__/services/hosts/bindingStore.test.ts` | Persist + reload; `set` writes to history; `delete` writes to history with `to: null` |
| `server/src/__tests__/services/hosts/bindingHistory.test.ts` | Append + cap at 50; chronological order |
| `server/src/__tests__/services/hosts/seedHostLocal.test.ts` | Idempotent: running twice produces one entry |
| `server/src/__tests__/bootstrap/initCapabilities.test.ts` | Gated: returns immediately when env not set; runs full init when set |

---

## Task 1: Scaffold the empty modules and barrels

This task only creates empty placeholder files so subsequent tasks can edit instead of create — keeps each subsequent commit a focused diff.

**Files:**
- Create: `server/src/services/capabilities/index.ts`
- Create: `server/src/services/capabilities/types.ts`
- Create: `server/src/services/capabilities/registry.ts`
- Create: `server/src/services/capabilities/resolver.ts`
- Create: `server/src/services/capabilities/errors.ts`
- Create: `server/src/services/capabilities/breaker.ts`
- Create: `server/src/services/providers/index.ts`
- Create: `server/src/services/providers/types.ts`
- Create: `server/src/services/providers/registry.ts`
- Create: `server/src/services/hosts/index.ts`
- Create: `server/src/services/hosts/types.ts`
- Create: `server/src/services/hosts/hostStore.ts`
- Create: `server/src/services/hosts/bindingStore.ts`
- Create: `server/src/services/hosts/bindingHistory.ts`
- Create: `server/src/services/hosts/seedHostLocal.ts`
- Create: `server/src/bootstrap/initCapabilities.ts`

- [ ] **Step 1: Create all files with a single line each**

Each file gets one line: `export {};` so it parses as an empty ESM module. Example:

```ts
export {};
```

Use the Bash tool to create them in one go:

```bash
mkdir -p server/src/services/capabilities server/src/services/providers server/src/services/hosts
for f in \
  server/src/services/capabilities/{index,types,registry,resolver,errors,breaker}.ts \
  server/src/services/providers/{index,types,registry}.ts \
  server/src/services/hosts/{index,types,hostStore,bindingStore,bindingHistory,seedHostLocal}.ts \
  server/src/bootstrap/initCapabilities.ts; do
  printf 'export {};\n' > "$f"
done
```

- [ ] **Step 2: Run typecheck to verify the scaffold parses**

Run: `cd server && bun run typecheck`
Expected: PASS (no errors)

- [ ] **Step 3: Commit**

```bash
git add server/src/services/capabilities server/src/services/providers server/src/services/hosts server/src/bootstrap/initCapabilities.ts
git commit -m "$(cat <<'EOF'
feat(caps): scaffold empty capability/provider/host modules

Empty stubs for the Phase A subsystem so each subsequent task is a
focused diff rather than a new-file commit.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 2: Define the type system

**Files:**
- Modify: `server/src/services/capabilities/types.ts`
- Modify: `server/src/services/providers/types.ts`
- Modify: `server/src/services/hosts/types.ts`

- [ ] **Step 1: Fill in capability types**

Replace the contents of `server/src/services/capabilities/types.ts` with:

```ts
// Capability-layer type system. These types are stable across providers.

export type CapabilityId =
  | "vision"
  | "summarize"
  | "summarize.fast"
  | "embed"
  | "research"
  | "vector-store"
  | "search-index"
  | "web-fetch"
  | "video-gen"
  | "media-download";

/** Abstract capabilities a provider claims to offer. A provider matches
 *  a CapabilityDef if its `offers` is a superset of the def's `requires`. */
export type ProviderOffer =
  | "chat"
  | "vision-input"
  | "embeddings"
  | "tool-loop"
  | "vector-search"
  | "text-search"
  | "url-fetch"
  | "video-gen"
  | "media-download";

export interface CapabilitySlo {
  /** Maximum wall-clock for a single probe in ms. */
  probeMs: number;
  /** Default request deadline in ms. Provider clients may shorten but not extend. */
  requestMs: number;
  /** Window after which the UI status pulse renders "stale". */
  freshnessMs: number;
}

export interface CapabilityDef {
  id: CapabilityId;
  label: string;
  requires: ProviderOffer[];
  slo: CapabilitySlo;
  /** When true, callers MUST tolerate `tryGetClient` returning null
   *  by falling back to a degraded mode instead of surfacing an error. */
  optional?: boolean;
}

export interface BindingRecord {
  hostId: string;
  providerId: string;
  /** Optional model/resource id within the provider (e.g. "qwen3:8b"). */
  model?: string;
}

export interface BindingDescription {
  capability: CapabilityId;
  bound: boolean;
  hostId?: string;
  hostLabel?: string;
  providerId?: string;
  model?: string;
  /** Most recent probe state for the bound service, if any. */
  status: "online" | "stale" | "offline" | "circuit-open" | "unbound";
  lastProbeAt?: string;
}
```

- [ ] **Step 2: Fill in provider types**

Replace the contents of `server/src/services/providers/types.ts` with:

```ts
import type { CapabilityId, ProviderOffer, BindingRecord } from "../capabilities/types.js";

/** Auth descriptor stored per-service in hosts.json. */
export type AuthSpec =
  | null
  | { kind: "bearer"; token: string }
  | { kind: "bearer"; tokenEnv: string }
  | { kind: "header"; name: string; value: string }
  | { kind: "header"; name: string; valueEnv: string };

/** Runtime handle passed to provider methods. Tokens resolve lazily on
 *  `getHeaders()` so env-var rotation takes effect without restart. */
export interface ServiceHandle {
  hostId: string;
  hostname: string;
  port: number;
  auth: AuthSpec;
  baseUrl: string;
  getHeaders(): Record<string, string>;
}

export interface ProbeResult {
  ok: true;
  latencyMs: number;
  discovered?: Record<string, unknown>;
}

export interface ResourceDescriptor {
  /** Identifier passed to the provider client (e.g. model name). */
  id: string;
  /** Optional human-readable label. */
  label?: string;
  /** Optional size hint in bytes for the UI. */
  sizeBytes?: number;
  /** Free-form metadata the picker may surface. */
  meta?: Record<string, unknown>;
}

/** Discriminated client union. Call sites MUST pass `C` as a string literal
 *  for TS to narrow to the concrete client type. Concrete client interfaces
 *  live in `services/capabilities/contracts.ts` (added in Phase B). For
 *  Phase A this is just `unknown` so the resolver can be built without
 *  committing to client shapes. */
export type CapabilityClient<_C extends CapabilityId> = unknown;

export interface CapabilityProvider {
  readonly id: string;
  readonly label: string;
  readonly defaultPort: number;
  readonly offers: ProviderOffer[];
  readonly meta: { docsUrl?: string; iconKey?: string };
  probe(host: ServiceHandle, signal: AbortSignal): Promise<ProbeResult | null>;
  listResources(host: ServiceHandle, capability: CapabilityId): Promise<ResourceDescriptor[]>;
  client<C extends CapabilityId>(host: ServiceHandle, capability: C, binding: BindingRecord): CapabilityClient<C>;
}
```

- [ ] **Step 3: Fill in host types**

Replace the contents of `server/src/services/hosts/types.ts` with:

```ts
import type { AuthSpec } from "../providers/types.js";
import type { BindingRecord, CapabilityId } from "../capabilities/types.js";

export interface LastProbe {
  at: string;
  ok: boolean;
  latencyMs: number;
  discovered?: Record<string, unknown>;
}

export interface HostService {
  providerId: string;
  port: number;
  enabled: boolean;
  auth: AuthSpec;
  lastProbe?: LastProbe;
}

export interface Host {
  id: string;
  label: string;
  hostname: string;
  createdAt: string;
  bootstrappedFromEnv?: boolean;
  services: HostService[];
}

export interface HostsFile {
  $schema?: string;
  version: number;
  hosts: Host[];
}

export interface BindingsFile {
  $schema?: string;
  version: number;
  bindings: Partial<Record<CapabilityId, BindingRecord>>;
}

export interface BindingHistoryEvent {
  at: string;
  capability: CapabilityId;
  from: BindingRecord | null;
  to: BindingRecord | null;
}

export interface BindingHistoryFile {
  $schema?: string;
  version: number;
  events: BindingHistoryEvent[];
}
```

- [ ] **Step 4: Run typecheck**

Run: `cd server && bun run typecheck`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add server/src/services/capabilities/types.ts server/src/services/providers/types.ts server/src/services/hosts/types.ts
git commit -m "$(cat <<'EOF'
feat(caps): type system — capabilities, providers, hosts

CapabilityId, ProviderOffer, CapabilityDef, BindingRecord, ServiceHandle,
Host, BindingsFile, BindingHistoryEvent. ServiceHandle.getHeaders() is a
function so env-var auth resolves at request time.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 3: Capability registry + drift assertion

**Files:**
- Modify: `server/src/services/capabilities/registry.ts`
- Modify: `server/src/services/providers/registry.ts`
- Test: `server/src/__tests__/services/capabilities/registry.test.ts`
- Test: `server/src/__tests__/services/providers/registry.test.ts`

- [ ] **Step 1: Write the failing test for `CAPABILITIES` shape and `getCapability`**

Create `server/src/__tests__/services/capabilities/registry.test.ts`:

```ts
import { describe, it, expect } from "bun:test";
import { CAPABILITIES, getCapability } from "../../../services/capabilities/registry.js";

describe("capability registry", () => {
  it("contains all 10 capabilities", () => {
    const ids = CAPABILITIES.map((c) => c.id).sort();
    expect(ids).toEqual([
      "embed",
      "media-download",
      "research",
      "search-index",
      "summarize",
      "summarize.fast",
      "vector-store",
      "video-gen",
      "vision",
      "web-fetch",
    ]);
  });

  it("each capability has a positive SLO and at least one require", () => {
    for (const cap of CAPABILITIES) {
      expect(cap.slo.probeMs).toBeGreaterThan(0);
      expect(cap.slo.requestMs).toBeGreaterThan(0);
      expect(cap.slo.freshnessMs).toBeGreaterThan(0);
      expect(cap.requires.length).toBeGreaterThan(0);
    }
  });

  it("getCapability returns the def for a known id", () => {
    expect(getCapability("vision")?.id).toBe("vision");
  });

  it("getCapability returns undefined for an unknown id", () => {
    // @ts-expect-error — testing runtime guard
    expect(getCapability("nope")).toBeUndefined();
  });

  it("summarize.fast is marked optional", () => {
    expect(getCapability("summarize.fast")?.optional).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cd server && bun test src/__tests__/services/capabilities/registry.test.ts`
Expected: FAIL with "CAPABILITIES is not exported" or similar.

- [ ] **Step 3: Implement the registry**

Replace `server/src/services/capabilities/registry.ts` with:

```ts
import type { CapabilityDef, CapabilityId } from "./types.js";

export const CAPABILITIES: CapabilityDef[] = [
  {
    id: "vision",
    label: "Image analysis",
    requires: ["chat", "vision-input"],
    slo: { probeMs: 3000, requestMs: 60_000, freshnessMs: 60_000 },
  },
  {
    id: "summarize",
    label: "Conversation summary",
    requires: ["chat"],
    slo: { probeMs: 3000, requestMs: 30_000, freshnessMs: 60_000 },
  },
  {
    id: "summarize.fast",
    label: "Fast summary (tool-result aging)",
    requires: ["chat"],
    optional: true,
    slo: { probeMs: 2000, requestMs: 5000, freshnessMs: 60_000 },
  },
  {
    id: "embed",
    label: "Embeddings",
    requires: ["embeddings"],
    slo: { probeMs: 3000, requestMs: 10_000, freshnessMs: 60_000 },
  },
  {
    id: "research",
    label: "Research agent",
    requires: ["chat", "tool-loop"],
    slo: { probeMs: 3000, requestMs: 90_000, freshnessMs: 60_000 },
  },
  {
    id: "vector-store",
    label: "Vector database",
    requires: ["vector-search"],
    slo: { probeMs: 3000, requestMs: 5000, freshnessMs: 60_000 },
  },
  {
    id: "search-index",
    label: "Full-text search",
    requires: ["text-search"],
    slo: { probeMs: 3000, requestMs: 5000, freshnessMs: 60_000 },
  },
  {
    id: "web-fetch",
    label: "Web scraping",
    requires: ["url-fetch"],
    slo: { probeMs: 3000, requestMs: 30_000, freshnessMs: 60_000 },
  },
  {
    id: "video-gen",
    label: "Video generation",
    requires: ["video-gen"],
    slo: { probeMs: 5000, requestMs: 600_000, freshnessMs: 120_000 },
  },
  {
    id: "media-download",
    label: "Media download",
    requires: ["media-download"],
    slo: { probeMs: 3000, requestMs: 30_000, freshnessMs: 60_000 },
  },
];

const BY_ID = new Map(CAPABILITIES.map((c) => [c.id, c]));

export function getCapability(id: CapabilityId): CapabilityDef | undefined {
  return BY_ID.get(id);
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && bun test src/__tests__/services/capabilities/registry.test.ts`
Expected: PASS (5 tests)

- [ ] **Step 5: Write the failing test for provider registry**

Create `server/src/__tests__/services/providers/registry.test.ts`:

```ts
import { describe, it, expect, beforeEach } from "bun:test";
import { registerProvider, getProvider, listProviders, _resetProvidersForTesting } from "../../../services/providers/registry.js";
import type { CapabilityProvider } from "../../../services/providers/types.js";

function makeStub(id: string, offers: CapabilityProvider["offers"] = []): CapabilityProvider {
  return {
    id,
    label: id,
    defaultPort: 0,
    offers,
    meta: {},
    async probe() { return null; },
    async listResources() { return []; },
    client() { return null as unknown; },
  };
}

describe("provider registry", () => {
  beforeEach(() => _resetProvidersForTesting());

  it("registers and retrieves a provider", () => {
    registerProvider(makeStub("ollama"));
    expect(getProvider("ollama")?.id).toBe("ollama");
  });

  it("throws on duplicate id", () => {
    registerProvider(makeStub("ollama"));
    expect(() => registerProvider(makeStub("ollama"))).toThrow(/already registered/i);
  });

  it("listProviders returns all", () => {
    registerProvider(makeStub("a"));
    registerProvider(makeStub("b"));
    expect(listProviders().map((p) => p.id).sort()).toEqual(["a", "b"]);
  });
});
```

- [ ] **Step 6: Run test to verify it fails**

Run: `cd server && bun test src/__tests__/services/providers/registry.test.ts`
Expected: FAIL with "registerProvider is not exported" or similar.

- [ ] **Step 7: Implement provider registry**

Replace `server/src/services/providers/registry.ts` with:

```ts
import type { CapabilityProvider } from "./types.js";

const PROVIDERS = new Map<string, CapabilityProvider>();

export function registerProvider(provider: CapabilityProvider): void {
  if (PROVIDERS.has(provider.id)) {
    throw new Error(`Provider "${provider.id}" already registered`);
  }
  PROVIDERS.set(provider.id, provider);
}

export function getProvider(id: string): CapabilityProvider | undefined {
  return PROVIDERS.get(id);
}

export function listProviders(): CapabilityProvider[] {
  return Array.from(PROVIDERS.values());
}

/** Test-only. Do not call from production code. */
export function _resetProvidersForTesting(): void {
  PROVIDERS.clear();
}
```

- [ ] **Step 8: Run both registry tests**

Run: `cd server && bun test src/__tests__/services/capabilities/registry.test.ts src/__tests__/services/providers/registry.test.ts`
Expected: PASS

- [ ] **Step 9: Commit**

```bash
git add server/src/services/capabilities/registry.ts server/src/services/providers/registry.ts server/src/__tests__/services/capabilities/registry.test.ts server/src/__tests__/services/providers/registry.test.ts
git commit -m "$(cat <<'EOF'
feat(caps): capability + provider registries

10 capabilities with explicit SLOs (probe/request/freshness). Provider
registry throws on duplicate id. _resetProvidersForTesting exported for
tests only.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 4: Capability coverage assertion

**Files:**
- Modify: `server/src/services/capabilities/registry.ts`
- Modify: `server/src/__tests__/services/capabilities/registry.test.ts`

- [ ] **Step 1: Add the failing test for `assertCapabilityCoverage`**

Append to `server/src/__tests__/services/capabilities/registry.test.ts`:

```ts
import { assertCapabilityCoverage } from "../../../services/capabilities/registry.js";
import { registerProvider, _resetProvidersForTesting } from "../../../services/providers/registry.js";
import type { CapabilityProvider } from "../../../services/providers/types.js";

function makeStub(id: string, offers: CapabilityProvider["offers"]): CapabilityProvider {
  return {
    id, label: id, defaultPort: 0, offers, meta: {},
    async probe() { return null; },
    async listResources() { return []; },
    client() { return null as unknown; },
  };
}

describe("assertCapabilityCoverage", () => {
  it("passes when every CapabilityDef.requires is satisfied by some provider", () => {
    _resetProvidersForTesting();
    registerProvider(makeStub("p1", [
      "chat", "vision-input", "embeddings", "tool-loop",
      "vector-search", "text-search", "url-fetch",
      "video-gen", "media-download",
    ]));
    expect(() => assertCapabilityCoverage()).not.toThrow();
  });

  it("throws when a required offer is missing from all providers", () => {
    _resetProvidersForTesting();
    // chat covered, vision-input missing → vision capability uncovered
    registerProvider(makeStub("p1", ["chat", "embeddings", "tool-loop",
      "vector-search", "text-search", "url-fetch", "video-gen", "media-download"]));
    expect(() => assertCapabilityCoverage()).toThrow(/vision/);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `cd server && bun test src/__tests__/services/capabilities/registry.test.ts`
Expected: FAIL with "assertCapabilityCoverage is not exported"

- [ ] **Step 3: Implement `assertCapabilityCoverage`**

Append to `server/src/services/capabilities/registry.ts`:

```ts
import { listProviders } from "../providers/registry.js";

export function assertCapabilityCoverage(): void {
  const offered = new Set<string>();
  for (const p of listProviders()) {
    for (const o of p.offers) offered.add(o);
  }
  const uncovered: string[] = [];
  for (const cap of CAPABILITIES) {
    if (cap.optional) continue;
    const missing = cap.requires.filter((r) => !offered.has(r));
    if (missing.length > 0) {
      uncovered.push(`${cap.id} (missing: ${missing.join(", ")})`);
    }
  }
  if (uncovered.length > 0) {
    throw new Error(
      `Capability coverage drift — no registered provider offers required capabilities for: ${uncovered.join("; ")}`,
    );
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && bun test src/__tests__/services/capabilities/registry.test.ts`
Expected: PASS (7 tests total)

- [ ] **Step 5: Commit**

```bash
git add server/src/services/capabilities/registry.ts server/src/__tests__/services/capabilities/registry.test.ts
git commit -m "$(cat <<'EOF'
feat(caps): assertCapabilityCoverage drift check

Optional capabilities skipped. Required offers must be present in at
least one registered provider; otherwise throws with the full uncovered
list. Boot integration will exit(78) on failure (Task 12).

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 5: Typed errors

**Files:**
- Modify: `server/src/services/capabilities/errors.ts`
- Test: `server/src/__tests__/services/capabilities/errors.test.ts`

- [ ] **Step 1: Write the failing test**

Create `server/src/__tests__/services/capabilities/errors.test.ts`:

```ts
import { describe, it, expect } from "bun:test";
import {
  CapabilityUnboundError,
  CapabilityOfflineError,
  CapabilityCircuitOpenError,
} from "../../../services/capabilities/errors.js";

describe("capability errors", () => {
  it("CapabilityUnboundError carries the capability id", () => {
    const e = new CapabilityUnboundError("vision");
    expect(e.capability).toBe("vision");
    expect(e.message).toContain("vision");
    expect(e).toBeInstanceOf(Error);
  });

  it("CapabilityOfflineError carries capability + hostId", () => {
    const e = new CapabilityOfflineError("embed", "host_01");
    expect(e.capability).toBe("embed");
    expect(e.hostId).toBe("host_01");
  });

  it("CapabilityCircuitOpenError carries retryAt", () => {
    const at = new Date("2026-05-13T10:00:00Z");
    const e = new CapabilityCircuitOpenError("vector-store", at);
    expect(e.retryAt).toBe(at);
    expect(e.capability).toBe("vector-store");
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `cd server && bun test src/__tests__/services/capabilities/errors.test.ts`
Expected: FAIL with import errors.

- [ ] **Step 3: Implement the errors**

Replace `server/src/services/capabilities/errors.ts` with:

```ts
import type { CapabilityId } from "./types.js";

export class CapabilityUnboundError extends Error {
  constructor(public readonly capability: CapabilityId) {
    super(`Capability "${capability}" is not bound`);
    this.name = "CapabilityUnboundError";
  }
}

export class CapabilityOfflineError extends Error {
  constructor(
    public readonly capability: CapabilityId,
    public readonly hostId: string,
  ) {
    super(`Capability "${capability}" is bound to host "${hostId}" but the host is offline`);
    this.name = "CapabilityOfflineError";
  }
}

export class CapabilityCircuitOpenError extends Error {
  constructor(
    public readonly capability: CapabilityId,
    public readonly retryAt: Date,
  ) {
    super(`Capability "${capability}" circuit breaker is open until ${retryAt.toISOString()}`);
    this.name = "CapabilityCircuitOpenError";
  }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && bun test src/__tests__/services/capabilities/errors.test.ts`
Expected: PASS (3 tests)

- [ ] **Step 5: Commit**

```bash
git add server/src/services/capabilities/errors.ts server/src/__tests__/services/capabilities/errors.test.ts
git commit -m "$(cat <<'EOF'
feat(caps): typed errors

CapabilityUnboundError, CapabilityOfflineError, CapabilityCircuitOpenError.
Each carries the structured context the UI banner needs.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 6: Circuit breaker state machine

**Files:**
- Modify: `server/src/services/capabilities/breaker.ts`
- Test: `server/src/__tests__/services/capabilities/breaker.test.ts`

- [ ] **Step 1: Write the failing test**

Create `server/src/__tests__/services/capabilities/breaker.test.ts`:

```ts
import { describe, it, expect } from "bun:test";
import { createBreaker } from "../../../services/capabilities/breaker.js";

describe("circuit breaker", () => {
  it("starts closed", () => {
    const b = createBreaker({ now: () => 0 });
    expect(b.state("host", "ollama")).toBe("closed");
  });

  it("opens after 5 failures within 60s", () => {
    let t = 0;
    const b = createBreaker({ now: () => t });
    for (let i = 0; i < 5; i++) {
      b.recordFailure("host", "ollama");
      t += 1000; // 1s apart, all within 60s
    }
    expect(b.state("host", "ollama")).toBe("open");
  });

  it("does NOT open if 5 failures span more than 60s", () => {
    let t = 0;
    const b = createBreaker({ now: () => t });
    for (let i = 0; i < 5; i++) {
      b.recordFailure("host", "ollama");
      t += 20_000; // 20s apart — 5th failure is at t=80s, window only sees recent
    }
    expect(b.state("host", "ollama")).toBe("closed");
  });

  it("transitions open → half-open after 30s", () => {
    let t = 0;
    const b = createBreaker({ now: () => t });
    for (let i = 0; i < 5; i++) { b.recordFailure("host", "ollama"); t += 1000; }
    expect(b.state("host", "ollama")).toBe("open");
    t += 30_000;
    expect(b.state("host", "ollama")).toBe("half-open");
  });

  it("half-open → closed on success", () => {
    let t = 0;
    const b = createBreaker({ now: () => t });
    for (let i = 0; i < 5; i++) { b.recordFailure("host", "ollama"); t += 1000; }
    t += 30_000;
    b.recordSuccess("host", "ollama");
    expect(b.state("host", "ollama")).toBe("closed");
  });

  it("half-open → open on failure resets the 30s timer", () => {
    let t = 0;
    const b = createBreaker({ now: () => t });
    for (let i = 0; i < 5; i++) { b.recordFailure("host", "ollama"); t += 1000; }
    t += 30_000;
    expect(b.state("host", "ollama")).toBe("half-open");
    b.recordFailure("host", "ollama");
    expect(b.state("host", "ollama")).toBe("open");
    t += 29_000;
    expect(b.state("host", "ollama")).toBe("open");
    t += 1_001;
    expect(b.state("host", "ollama")).toBe("half-open");
  });

  it("tracks (hostId, providerId) tuples independently", () => {
    let t = 0;
    const b = createBreaker({ now: () => t });
    for (let i = 0; i < 5; i++) { b.recordFailure("h1", "ollama"); t += 1000; }
    expect(b.state("h1", "ollama")).toBe("open");
    expect(b.state("h2", "ollama")).toBe("closed");
    expect(b.state("h1", "qdrant")).toBe("closed");
  });

  it("retryAt reflects the open expiry", () => {
    let t = 0;
    const b = createBreaker({ now: () => t });
    for (let i = 0; i < 5; i++) { b.recordFailure("host", "ollama"); t += 1000; }
    // 5th failure at t=4000; open until 4000 + 30000 = 34000
    expect(b.retryAt("host", "ollama")?.getTime()).toBe(34_000);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `cd server && bun test src/__tests__/services/capabilities/breaker.test.ts`
Expected: FAIL with "createBreaker is not exported"

- [ ] **Step 3: Implement the breaker**

Replace `server/src/services/capabilities/breaker.ts` with:

```ts
export type BreakerState = "closed" | "open" | "half-open";

export interface Breaker {
  state(hostId: string, providerId: string): BreakerState;
  retryAt(hostId: string, providerId: string): Date | null;
  recordSuccess(hostId: string, providerId: string): void;
  recordFailure(hostId: string, providerId: string): void;
}

interface Entry {
  /** Timestamps of failures within the rolling 60s window. */
  failures: number[];
  /** Timestamp the breaker opened (null while closed/half-open). */
  openedAt: number | null;
}

const FAILURE_THRESHOLD = 5;
const FAILURE_WINDOW_MS = 60_000;
const OPEN_DURATION_MS = 30_000;

export interface BreakerOptions {
  now?: () => number;
}

export function createBreaker(opts: BreakerOptions = {}): Breaker {
  const now = opts.now ?? (() => Date.now());
  const entries = new Map<string, Entry>();

  function key(hostId: string, providerId: string): string {
    return `${hostId} ${providerId}`;
  }

  function getEntry(k: string): Entry {
    let e = entries.get(k);
    if (!e) {
      e = { failures: [], openedAt: null };
      entries.set(k, e);
    }
    return e;
  }

  function prune(entry: Entry, t: number): void {
    const cutoff = t - FAILURE_WINDOW_MS;
    while (entry.failures.length > 0 && entry.failures[0]! < cutoff) {
      entry.failures.shift();
    }
  }

  function computeState(entry: Entry, t: number): BreakerState {
    if (entry.openedAt === null) return "closed";
    if (t - entry.openedAt >= OPEN_DURATION_MS) return "half-open";
    return "open";
  }

  return {
    state(hostId, providerId) {
      const e = getEntry(key(hostId, providerId));
      prune(e, now());
      return computeState(e, now());
    },
    retryAt(hostId, providerId) {
      const e = entries.get(key(hostId, providerId));
      if (!e || e.openedAt === null) return null;
      return new Date(e.openedAt + OPEN_DURATION_MS);
    },
    recordSuccess(hostId, providerId) {
      const e = getEntry(key(hostId, providerId));
      e.failures.length = 0;
      e.openedAt = null;
    },
    recordFailure(hostId, providerId) {
      const t = now();
      const e = getEntry(key(hostId, providerId));
      const stateBefore = computeState(e, t);
      if (stateBefore === "half-open") {
        e.openedAt = t;
        return;
      }
      e.failures.push(t);
      prune(e, t);
      if (e.failures.length >= FAILURE_THRESHOLD) {
        e.openedAt = t;
      }
    },
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && bun test src/__tests__/services/capabilities/breaker.test.ts`
Expected: PASS (8 tests)

- [ ] **Step 5: Commit**

```bash
git add server/src/services/capabilities/breaker.ts server/src/__tests__/services/capabilities/breaker.test.ts
git commit -m "$(cat <<'EOF'
feat(caps): circuit breaker state machine

Per-(hostId, providerId) tuple. Closed → open at 5 failures in 60s →
half-open after 30s → closed on success, or open again on failure.
Injectable clock for deterministic tests.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 7: Host store

**Files:**
- Modify: `server/src/services/hosts/hostStore.ts`
- Test: `server/src/__tests__/services/hosts/hostStore.test.ts`

- [ ] **Step 1: Write the failing test**

Create `server/src/__tests__/services/hosts/hostStore.test.ts`:

```ts
import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHostStore } from "../../../services/hosts/hostStore.js";
import type { Host } from "../../../services/hosts/types.js";

const sampleHost = (id: string): Host => ({
  id,
  label: id.toUpperCase(),
  hostname: "192.168.1.50",
  createdAt: "2026-05-13T10:00:00Z",
  services: [],
});

describe("hostStore", () => {
  let dir: string;
  let path: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "hoststore-"));
    path = join(dir, "hosts.json");
  });

  it("starts empty when file missing", () => {
    const s = createHostStore(path);
    expect(s.list()).toEqual([]);
    expect(s.getVersion()).toBe(1);
  });

  it("upsert inserts a new host", () => {
    const s = createHostStore(path);
    s.upsert(sampleHost("h1"));
    expect(s.list()).toHaveLength(1);
    expect(s.get("h1")?.id).toBe("h1");
  });

  it("upsert replaces an existing host", () => {
    const s = createHostStore(path);
    s.upsert(sampleHost("h1"));
    s.upsert({ ...sampleHost("h1"), label: "renamed" });
    expect(s.list()).toHaveLength(1);
    expect(s.get("h1")?.label).toBe("renamed");
  });

  it("delete removes a host", () => {
    const s = createHostStore(path);
    s.upsert(sampleHost("h1"));
    s.upsert(sampleHost("h2"));
    s.delete("h1");
    expect(s.list().map((h) => h.id)).toEqual(["h2"]);
  });

  it("persists across instances", () => {
    const s1 = createHostStore(path);
    s1.upsert(sampleHost("h1"));
    const s2 = createHostStore(path);
    expect(s2.get("h1")?.id).toBe("h1");
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));
});
```

- [ ] **Step 2: Run to verify failure**

Run: `cd server && bun test src/__tests__/services/hosts/hostStore.test.ts`
Expected: FAIL with "createHostStore is not exported"

- [ ] **Step 3: Implement host store**

Replace `server/src/services/hosts/hostStore.ts` with:

```ts
import { loadJson, saveJson } from "../../utils/jsonFileStore.js";
import type { Host, HostsFile } from "./types.js";

const CURRENT_VERSION = 1;

export interface HostStore {
  list(): Host[];
  get(id: string): Host | undefined;
  upsert(host: Host): void;
  delete(id: string): void;
  getVersion(): number;
}

export function createHostStore(filePath: string): HostStore {
  let cache: HostsFile = loadJson<HostsFile>(filePath, {
    $schema: "./schemas/hosts.schema.json",
    version: CURRENT_VERSION,
    hosts: [],
  });
  if (cache.version !== CURRENT_VERSION) {
    cache = { ...cache, version: CURRENT_VERSION };
    saveJson(filePath, cache);
  }

  function persist(): void {
    saveJson(filePath, cache);
  }

  return {
    list: () => [...cache.hosts],
    get: (id) => cache.hosts.find((h) => h.id === id),
    upsert: (host) => {
      const idx = cache.hosts.findIndex((h) => h.id === host.id);
      if (idx >= 0) cache.hosts[idx] = host;
      else cache.hosts.push(host);
      persist();
    },
    delete: (id) => {
      cache.hosts = cache.hosts.filter((h) => h.id !== id);
      persist();
    },
    getVersion: () => cache.version,
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && bun test src/__tests__/services/hosts/hostStore.test.ts`
Expected: PASS (5 tests)

- [ ] **Step 5: Commit**

```bash
git add server/src/services/hosts/hostStore.ts server/src/__tests__/services/hosts/hostStore.test.ts
git commit -m "$(cat <<'EOF'
feat(caps): host store with JSON-file backing

list/get/upsert/delete via jsonFileStore atomic writes. Cache held
in-memory after first load; persists on every mutation.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 8: Binding history (audit log)

**Files:**
- Modify: `server/src/services/hosts/bindingHistory.ts`
- Test: `server/src/__tests__/services/hosts/bindingHistory.test.ts`

- [ ] **Step 1: Write the failing test**

Create `server/src/__tests__/services/hosts/bindingHistory.test.ts`:

```ts
import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBindingHistory } from "../../../services/hosts/bindingHistory.js";

describe("bindingHistory", () => {
  let dir: string;
  let path: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "bhist-"));
    path = join(dir, "binding-history.json");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("starts empty", () => {
    const h = createBindingHistory(path);
    expect(h.list()).toEqual([]);
  });

  it("appends events in chronological order", () => {
    const h = createBindingHistory(path);
    h.append({ at: "1", capability: "vision", from: null, to: { hostId: "h1", providerId: "ollama" } });
    h.append({ at: "2", capability: "vision", from: { hostId: "h1", providerId: "ollama" }, to: null });
    expect(h.list().map((e) => e.at)).toEqual(["1", "2"]);
  });

  it("caps at 50 events, evicting the oldest", () => {
    const h = createBindingHistory(path);
    for (let i = 0; i < 60; i++) {
      h.append({ at: String(i), capability: "vision", from: null, to: null });
    }
    const events = h.list();
    expect(events).toHaveLength(50);
    expect(events[0]!.at).toBe("10");
    expect(events[49]!.at).toBe("59");
  });

  it("persists across instances", () => {
    const h1 = createBindingHistory(path);
    h1.append({ at: "1", capability: "vision", from: null, to: null });
    const h2 = createBindingHistory(path);
    expect(h2.list()).toHaveLength(1);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `cd server && bun test src/__tests__/services/hosts/bindingHistory.test.ts`
Expected: FAIL with "createBindingHistory is not exported"

- [ ] **Step 3: Implement binding history**

Replace `server/src/services/hosts/bindingHistory.ts` with:

```ts
import { loadJson, saveJson } from "../../utils/jsonFileStore.js";
import type { BindingHistoryEvent, BindingHistoryFile } from "./types.js";

const CURRENT_VERSION = 1;
const MAX_EVENTS = 50;

export interface BindingHistory {
  list(): BindingHistoryEvent[];
  append(event: BindingHistoryEvent): void;
}

export function createBindingHistory(filePath: string): BindingHistory {
  const cache: BindingHistoryFile = loadJson<BindingHistoryFile>(filePath, {
    $schema: "./schemas/binding-history.schema.json",
    version: CURRENT_VERSION,
    events: [],
  });

  return {
    list: () => [...cache.events],
    append: (event) => {
      cache.events.push(event);
      if (cache.events.length > MAX_EVENTS) {
        cache.events.splice(0, cache.events.length - MAX_EVENTS);
      }
      saveJson(filePath, cache);
    },
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && bun test src/__tests__/services/hosts/bindingHistory.test.ts`
Expected: PASS (4 tests)

- [ ] **Step 5: Commit**

```bash
git add server/src/services/hosts/bindingHistory.ts server/src/__tests__/services/hosts/bindingHistory.test.ts
git commit -m "$(cat <<'EOF'
feat(caps): binding history audit log

Append-only, capped at 50 events. Persists every change. Used by the
binding store to record every capability rebind for debugging.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 9: Binding store

**Files:**
- Modify: `server/src/services/hosts/bindingStore.ts`
- Test: `server/src/__tests__/services/hosts/bindingStore.test.ts`

- [ ] **Step 1: Write the failing test**

Create `server/src/__tests__/services/hosts/bindingStore.test.ts`:

```ts
import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBindingStore } from "../../../services/hosts/bindingStore.js";
import { createBindingHistory } from "../../../services/hosts/bindingHistory.js";

describe("bindingStore", () => {
  let dir: string;
  let bindingsPath: string;
  let historyPath: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "bstore-"));
    bindingsPath = join(dir, "capability-bindings.json");
    historyPath = join(dir, "binding-history.json");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("starts empty", () => {
    const s = createBindingStore({
      bindingsPath,
      history: createBindingHistory(historyPath),
      now: () => "2026-05-13T10:00:00Z",
    });
    expect(s.getAll()).toEqual({});
    expect(s.get("vision")).toBeUndefined();
  });

  it("set persists and writes a history event", () => {
    const history = createBindingHistory(historyPath);
    const s = createBindingStore({ bindingsPath, history, now: () => "1" });
    s.set("vision", { hostId: "h1", providerId: "ollama", model: "qwen-vl" });
    expect(s.get("vision")).toEqual({ hostId: "h1", providerId: "ollama", model: "qwen-vl" });
    const events = history.list();
    expect(events).toHaveLength(1);
    expect(events[0]).toEqual({
      at: "1",
      capability: "vision",
      from: null,
      to: { hostId: "h1", providerId: "ollama", model: "qwen-vl" },
    });
  });

  it("set replacing a binding records the old value in history", () => {
    const history = createBindingHistory(historyPath);
    const s = createBindingStore({ bindingsPath, history, now: () => "1" });
    s.set("vision", { hostId: "h1", providerId: "ollama" });
    s.set("vision", { hostId: "h2", providerId: "ollama" });
    const events = history.list();
    expect(events[1]!.from).toEqual({ hostId: "h1", providerId: "ollama" });
    expect(events[1]!.to).toEqual({ hostId: "h2", providerId: "ollama" });
  });

  it("delete clears the binding and records to: null", () => {
    const history = createBindingHistory(historyPath);
    const s = createBindingStore({ bindingsPath, history, now: () => "1" });
    s.set("vision", { hostId: "h1", providerId: "ollama" });
    s.delete("vision");
    expect(s.get("vision")).toBeUndefined();
    const events = history.list();
    expect(events[1]!.to).toBeNull();
  });

  it("persists across instances", () => {
    const h1 = createBindingHistory(historyPath);
    const s1 = createBindingStore({ bindingsPath, history: h1, now: () => "1" });
    s1.set("vision", { hostId: "h1", providerId: "ollama" });
    const h2 = createBindingHistory(historyPath);
    const s2 = createBindingStore({ bindingsPath, history: h2, now: () => "1" });
    expect(s2.get("vision")).toEqual({ hostId: "h1", providerId: "ollama" });
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `cd server && bun test src/__tests__/services/hosts/bindingStore.test.ts`
Expected: FAIL with "createBindingStore is not exported"

- [ ] **Step 3: Implement binding store**

Replace `server/src/services/hosts/bindingStore.ts` with:

```ts
import { loadJson, saveJson } from "../../utils/jsonFileStore.js";
import type { BindingRecord, CapabilityId } from "../capabilities/types.js";
import type { BindingsFile } from "./types.js";
import type { BindingHistory } from "./bindingHistory.js";

const CURRENT_VERSION = 1;

export interface BindingStore {
  getAll(): Partial<Record<CapabilityId, BindingRecord>>;
  get(capability: CapabilityId): BindingRecord | undefined;
  set(capability: CapabilityId, binding: BindingRecord): void;
  delete(capability: CapabilityId): void;
}

export interface BindingStoreOptions {
  bindingsPath: string;
  history: BindingHistory;
  /** Returns an ISO timestamp string. Injectable for tests. */
  now?: () => string;
}

export function createBindingStore(opts: BindingStoreOptions): BindingStore {
  const now = opts.now ?? (() => new Date().toISOString());
  const cache: BindingsFile = loadJson<BindingsFile>(opts.bindingsPath, {
    $schema: "./schemas/capability-bindings.schema.json",
    version: CURRENT_VERSION,
    bindings: {},
  });

  function persist(): void {
    saveJson(opts.bindingsPath, cache);
  }

  return {
    getAll: () => ({ ...cache.bindings }),
    get: (cap) => cache.bindings[cap],
    set: (cap, binding) => {
      const previous = cache.bindings[cap] ?? null;
      cache.bindings[cap] = binding;
      persist();
      opts.history.append({ at: now(), capability: cap, from: previous, to: binding });
    },
    delete: (cap) => {
      const previous = cache.bindings[cap] ?? null;
      if (previous === null) return;
      delete cache.bindings[cap];
      persist();
      opts.history.append({ at: now(), capability: cap, from: previous, to: null });
    },
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && bun test src/__tests__/services/hosts/bindingStore.test.ts`
Expected: PASS (5 tests)

- [ ] **Step 5: Commit**

```bash
git add server/src/services/hosts/bindingStore.ts server/src/__tests__/services/hosts/bindingStore.test.ts
git commit -m "$(cat <<'EOF'
feat(caps): binding store with audit log integration

Every set/delete writes to BindingHistory. Inject now() for test
determinism. delete() is a no-op if the binding doesn't exist.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 10: Seed `host_local`

**Files:**
- Modify: `server/src/services/hosts/seedHostLocal.ts`
- Test: `server/src/__tests__/services/hosts/seedHostLocal.test.ts`

- [ ] **Step 1: Write the failing test**

Create `server/src/__tests__/services/hosts/seedHostLocal.test.ts`:

```ts
import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHostStore } from "../../../services/hosts/hostStore.js";
import { seedHostLocal } from "../../../services/hosts/seedHostLocal.js";

describe("seedHostLocal", () => {
  let dir: string;
  let path: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "seed-"));
    path = join(dir, "hosts.json");
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("creates host_local on first call", () => {
    const store = createHostStore(path);
    seedHostLocal(store, () => "2026-05-13T10:00:00Z");
    const h = store.get("host_local");
    expect(h?.hostname).toBe("127.0.0.1");
    expect(h?.label).toBe("Localhost");
    expect(h?.services).toEqual([]);
  });

  it("is idempotent — running twice produces one entry", () => {
    const store = createHostStore(path);
    seedHostLocal(store, () => "2026-05-13T10:00:00Z");
    seedHostLocal(store, () => "2026-05-13T11:00:00Z");
    expect(store.list().filter((h) => h.id === "host_local")).toHaveLength(1);
  });

  it("does not overwrite an existing host_local", () => {
    const store = createHostStore(path);
    seedHostLocal(store, () => "2026-05-13T10:00:00Z");
    store.upsert({
      id: "host_local",
      label: "edited",
      hostname: "127.0.0.1",
      createdAt: "2026-05-13T10:00:00Z",
      services: [{ providerId: "ollama", port: 11434, enabled: true, auth: null }],
    });
    seedHostLocal(store, () => "2026-05-13T11:00:00Z");
    const h = store.get("host_local");
    expect(h?.label).toBe("edited");
    expect(h?.services).toHaveLength(1);
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `cd server && bun test src/__tests__/services/hosts/seedHostLocal.test.ts`
Expected: FAIL with "seedHostLocal is not exported"

- [ ] **Step 3: Implement seed**

Replace `server/src/services/hosts/seedHostLocal.ts` with:

```ts
import type { HostStore } from "./hostStore.js";

export const HOST_LOCAL_ID = "host_local";

export function seedHostLocal(store: HostStore, now: () => string = () => new Date().toISOString()): void {
  if (store.get(HOST_LOCAL_ID)) return;
  store.upsert({
    id: HOST_LOCAL_ID,
    label: "Localhost",
    hostname: "127.0.0.1",
    createdAt: now(),
    services: [],
  });
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && bun test src/__tests__/services/hosts/seedHostLocal.test.ts`
Expected: PASS (3 tests)

- [ ] **Step 5: Commit**

```bash
git add server/src/services/hosts/seedHostLocal.ts server/src/__tests__/services/hosts/seedHostLocal.test.ts
git commit -m "$(cat <<'EOF'
feat(caps): seed host_local entry in host store

Idempotent. Creates the canonical localhost entry on boot so the
resolver and UI treat localhost uniformly with user-added hosts. Does
not overwrite an existing host_local that the user has customized.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 11: Resolver

The Phase A resolver focuses on the binding lookup path. Provider clients return `unknown` (Phase B fills in real client types). The breaker is hooked in so `CapabilityCircuitOpenError` works when Phase C providers report failures.

**Files:**
- Modify: `server/src/services/capabilities/resolver.ts`
- Test: `server/src/__tests__/services/capabilities/resolver.test.ts`

- [ ] **Step 1: Write the failing test**

Create `server/src/__tests__/services/capabilities/resolver.test.ts`:

```ts
import { describe, it, expect, beforeEach } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createResolver } from "../../../services/capabilities/resolver.js";
import { createBreaker } from "../../../services/capabilities/breaker.js";
import { createHostStore } from "../../../services/hosts/hostStore.js";
import { createBindingHistory } from "../../../services/hosts/bindingHistory.js";
import { createBindingStore } from "../../../services/hosts/bindingStore.js";
import { _resetProvidersForTesting, registerProvider } from "../../../services/providers/registry.js";
import {
  CapabilityUnboundError,
  CapabilityCircuitOpenError,
} from "../../../services/capabilities/errors.js";
import type { CapabilityProvider } from "../../../services/providers/types.js";

const sentinel = { isStubClient: true };

function makeStub(id: string): CapabilityProvider {
  return {
    id, label: id, defaultPort: 11434,
    offers: ["chat", "vision-input"],
    meta: {},
    async probe() { return null; },
    async listResources() { return []; },
    client() { return sentinel; },
  };
}

function freshFs(): { dir: string; hostsPath: string; bindingsPath: string; historyPath: string } {
  const dir = mkdtempSync(join(tmpdir(), "resolver-"));
  return {
    dir,
    hostsPath: join(dir, "hosts.json"),
    bindingsPath: join(dir, "bindings.json"),
    historyPath: join(dir, "history.json"),
  };
}

describe("resolver", () => {
  beforeEach(() => _resetProvidersForTesting());

  it("tryGetClient returns null when unbound", () => {
    const { hostsPath, bindingsPath, historyPath, dir } = freshFs();
    try {
      const hosts = createHostStore(hostsPath);
      const bindings = createBindingStore({ bindingsPath, history: createBindingHistory(historyPath) });
      const breaker = createBreaker({ now: () => 0 });
      const r = createResolver({ hosts, bindings, breaker });
      expect(r.tryGetClient("vision")).toBeNull();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("getClient throws CapabilityUnboundError when unbound", () => {
    const { hostsPath, bindingsPath, historyPath, dir } = freshFs();
    try {
      const hosts = createHostStore(hostsPath);
      const bindings = createBindingStore({ bindingsPath, history: createBindingHistory(historyPath) });
      const breaker = createBreaker({ now: () => 0 });
      const r = createResolver({ hosts, bindings, breaker });
      expect(() => r.getClient("vision")).toThrow(CapabilityUnboundError);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("getClient returns provider.client(...) when bound and breaker closed", () => {
    const { hostsPath, bindingsPath, historyPath, dir } = freshFs();
    try {
      registerProvider(makeStub("ollama"));
      const hosts = createHostStore(hostsPath);
      hosts.upsert({
        id: "h1", label: "H1", hostname: "192.168.1.50", createdAt: "1",
        services: [{ providerId: "ollama", port: 11434, enabled: true, auth: null }],
      });
      const bindings = createBindingStore({ bindingsPath, history: createBindingHistory(historyPath) });
      bindings.set("vision", { hostId: "h1", providerId: "ollama", model: "x" });
      const breaker = createBreaker({ now: () => 0 });
      const r = createResolver({ hosts, bindings, breaker });
      expect(r.getClient("vision")).toBe(sentinel);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("getClient throws CapabilityCircuitOpenError when breaker open", () => {
    const { hostsPath, bindingsPath, historyPath, dir } = freshFs();
    try {
      registerProvider(makeStub("ollama"));
      const hosts = createHostStore(hostsPath);
      hosts.upsert({
        id: "h1", label: "H1", hostname: "x", createdAt: "1",
        services: [{ providerId: "ollama", port: 11434, enabled: true, auth: null }],
      });
      const bindings = createBindingStore({ bindingsPath, history: createBindingHistory(historyPath) });
      bindings.set("vision", { hostId: "h1", providerId: "ollama" });
      let t = 0;
      const breaker = createBreaker({ now: () => t });
      for (let i = 0; i < 5; i++) { breaker.recordFailure("h1", "ollama"); t += 1000; }
      const r = createResolver({ hosts, bindings, breaker });
      expect(() => r.getClient("vision")).toThrow(CapabilityCircuitOpenError);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("ServiceHandle.getHeaders builds Authorization from plaintext bearer", () => {
    const { hostsPath, bindingsPath, historyPath, dir } = freshFs();
    try {
      let captured: unknown = null;
      const provider: CapabilityProvider = {
        id: "ollama", label: "ollama", defaultPort: 11434,
        offers: ["chat", "vision-input"], meta: {},
        async probe() { return null; },
        async listResources() { return []; },
        client(handle) { captured = handle; return sentinel; },
      };
      registerProvider(provider);
      const hosts = createHostStore(hostsPath);
      hosts.upsert({
        id: "h1", label: "H1", hostname: "x", createdAt: "1",
        services: [{ providerId: "ollama", port: 11434, enabled: true, auth: { kind: "bearer", token: "abc" } }],
      });
      const bindings = createBindingStore({ bindingsPath, history: createBindingHistory(historyPath) });
      bindings.set("vision", { hostId: "h1", providerId: "ollama" });
      const breaker = createBreaker({ now: () => 0 });
      const r = createResolver({ hosts, bindings, breaker });
      r.getClient("vision");
      const handle = captured as { baseUrl: string; getHeaders(): Record<string, string> };
      expect(handle.baseUrl).toBe("http://x:11434");
      expect(handle.getHeaders()).toEqual({ Authorization: "Bearer abc" });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("ServiceHandle.getHeaders reads env var lazily for bearer.tokenEnv", () => {
    const { hostsPath, bindingsPath, historyPath, dir } = freshFs();
    try {
      let captured: unknown = null;
      registerProvider({
        id: "ollama", label: "ollama", defaultPort: 11434,
        offers: ["chat", "vision-input"], meta: {},
        async probe() { return null; },
        async listResources() { return []; },
        client(handle) { captured = handle; return sentinel; },
      });
      const hosts = createHostStore(hostsPath);
      hosts.upsert({
        id: "h1", label: "H1", hostname: "x", createdAt: "1",
        services: [{ providerId: "ollama", port: 11434, enabled: true, auth: { kind: "bearer", tokenEnv: "MY_TOKEN" } }],
      });
      const bindings = createBindingStore({ bindingsPath, history: createBindingHistory(historyPath) });
      bindings.set("vision", { hostId: "h1", providerId: "ollama" });
      const breaker = createBreaker({ now: () => 0 });
      const r = createResolver({ hosts, bindings, breaker });
      r.getClient("vision");
      const handle = captured as { getHeaders(): Record<string, string> };
      process.env.MY_TOKEN = "rotated";
      expect(handle.getHeaders()).toEqual({ Authorization: "Bearer rotated" });
      delete process.env.MY_TOKEN;
      expect(handle.getHeaders()).toEqual({});
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("describeBinding reports unbound state", () => {
    const { hostsPath, bindingsPath, historyPath, dir } = freshFs();
    try {
      const hosts = createHostStore(hostsPath);
      const bindings = createBindingStore({ bindingsPath, history: createBindingHistory(historyPath) });
      const breaker = createBreaker({ now: () => 0 });
      const r = createResolver({ hosts, bindings, breaker });
      const desc = r.describeBinding("vision");
      expect(desc.bound).toBe(false);
      expect(desc.status).toBe("unbound");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `cd server && bun test src/__tests__/services/capabilities/resolver.test.ts`
Expected: FAIL with "createResolver is not exported"

- [ ] **Step 3: Implement resolver**

Replace `server/src/services/capabilities/resolver.ts` with:

```ts
import type { CapabilityId, BindingDescription } from "./types.js";
import type {
  CapabilityClient,
  CapabilityProvider,
  ServiceHandle,
} from "../providers/types.js";
import { getProvider } from "../providers/registry.js";
import type { HostStore } from "../hosts/hostStore.js";
import type { BindingStore } from "../hosts/bindingStore.js";
import type { Breaker } from "./breaker.js";
import {
  CapabilityUnboundError,
  CapabilityOfflineError,
  CapabilityCircuitOpenError,
} from "./errors.js";

export interface Resolver {
  getClient<C extends CapabilityId>(capability: C): CapabilityClient<C>;
  tryGetClient<C extends CapabilityId>(capability: C): CapabilityClient<C> | null;
  describeBinding(capability: CapabilityId): BindingDescription;
}

export interface ResolverOptions {
  hosts: HostStore;
  bindings: BindingStore;
  breaker: Breaker;
}

function buildHandle(
  hostId: string,
  hostname: string,
  port: number,
  auth: import("../providers/types.js").AuthSpec,
): ServiceHandle {
  const baseUrl = `http://${hostname}:${port}`;
  return {
    hostId,
    hostname,
    port,
    auth,
    baseUrl,
    getHeaders() {
      if (!auth) return {};
      switch (auth.kind) {
        case "bearer": {
          const token = "token" in auth ? auth.token : process.env[auth.tokenEnv];
          return token ? { Authorization: `Bearer ${token}` } : {};
        }
        case "header": {
          const value = "value" in auth ? auth.value : process.env[auth.valueEnv];
          return value ? { [auth.name]: value } : {};
        }
      }
    },
  };
}

export function createResolver(opts: ResolverOptions): Resolver {
  function resolveProvider(capability: CapabilityId, throwOnMissing: true): {
    provider: CapabilityProvider;
    handle: ServiceHandle;
    binding: NonNullable<ReturnType<BindingStore["get"]>>;
  };
  function resolveProvider(capability: CapabilityId, throwOnMissing: false): {
    provider: CapabilityProvider;
    handle: ServiceHandle;
    binding: NonNullable<ReturnType<BindingStore["get"]>>;
  } | null;
  function resolveProvider(capability: CapabilityId, throwOnMissing: boolean) {
    const binding = opts.bindings.get(capability);
    if (!binding) {
      if (throwOnMissing) throw new CapabilityUnboundError(capability);
      return null;
    }
    const host = opts.hosts.get(binding.hostId);
    if (!host) {
      if (throwOnMissing) throw new CapabilityOfflineError(capability, binding.hostId);
      return null;
    }
    const service = host.services.find((s) => s.providerId === binding.providerId && s.enabled);
    if (!service) {
      if (throwOnMissing) throw new CapabilityOfflineError(capability, binding.hostId);
      return null;
    }
    const provider = getProvider(binding.providerId);
    if (!provider) {
      if (throwOnMissing) throw new CapabilityOfflineError(capability, binding.hostId);
      return null;
    }
    const breakerState = opts.breaker.state(binding.hostId, binding.providerId);
    if (breakerState === "open") {
      if (throwOnMissing) {
        const retry = opts.breaker.retryAt(binding.hostId, binding.providerId) ?? new Date();
        throw new CapabilityCircuitOpenError(capability, retry);
      }
      return null;
    }
    const handle = buildHandle(host.id, host.hostname, service.port, service.auth);
    return { provider, handle, binding };
  }

  return {
    getClient<C extends CapabilityId>(capability: C): CapabilityClient<C> {
      const { provider, handle, binding } = resolveProvider(capability, true);
      return provider.client(handle, capability, binding);
    },
    tryGetClient<C extends CapabilityId>(capability: C): CapabilityClient<C> | null {
      const r = resolveProvider(capability, false);
      if (!r) return null;
      return r.provider.client(r.handle, capability, r.binding);
    },
    describeBinding(capability) {
      const binding = opts.bindings.get(capability);
      if (!binding) return { capability, bound: false, status: "unbound" };
      const host = opts.hosts.get(binding.hostId);
      if (!host) return { capability, bound: true, hostId: binding.hostId, providerId: binding.providerId, model: binding.model, status: "offline" };
      const service = host.services.find((s) => s.providerId === binding.providerId);
      const breakerState = opts.breaker.state(binding.hostId, binding.providerId);
      let status: BindingDescription["status"] = "online";
      if (breakerState === "open") status = "circuit-open";
      else if (!service?.enabled) status = "offline";
      else if (service.lastProbe && !service.lastProbe.ok) status = "offline";
      return {
        capability, bound: true,
        hostId: binding.hostId, hostLabel: host.label,
        providerId: binding.providerId, model: binding.model,
        status,
        lastProbeAt: service?.lastProbe?.at,
      };
    },
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `cd server && bun test src/__tests__/services/capabilities/resolver.test.ts`
Expected: PASS (7 tests)

- [ ] **Step 5: Commit**

```bash
git add server/src/services/capabilities/resolver.ts server/src/__tests__/services/capabilities/resolver.test.ts
git commit -m "$(cat <<'EOF'
feat(caps): resolver with circuit breaker integration

getClient/tryGetClient/describeBinding. Lazy header builder so env-var
auth rotates without restart. Throws typed errors at every fork.
Provider client return type stays unknown until Phase B contracts land.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 12: Test-stub provider and providers barrel

The provider registry needs at least one registered provider for `assertCapabilityCoverage` to pass with our 10 capabilities. Phase A doesn't ship real providers, so this task adds a `_test-stub` that offers everything. Phase B will replace this with `ollama/`.

**Files:**
- Create: `server/src/services/providers/_test-stub/index.ts`
- Modify: `server/src/services/providers/index.ts`

- [ ] **Step 1: Implement the stub provider**

Create `server/src/services/providers/_test-stub/index.ts`:

```ts
// Phase A placeholder. Registers a single provider whose `offers` covers
// every required offer in the capability registry so assertCapabilityCoverage
// passes. Phase B deletes this file and replaces it with `ollama/index.ts`.

import { registerProvider } from "../registry.js";
import type { CapabilityProvider } from "../types.js";

const stub: CapabilityProvider = {
  id: "_phase-a-stub",
  label: "Phase A stub (no real backend)",
  defaultPort: 0,
  offers: [
    "chat", "vision-input", "embeddings", "tool-loop",
    "vector-search", "text-search", "url-fetch",
    "video-gen", "media-download",
  ],
  meta: {},
  async probe() { return null; },
  async listResources() { return []; },
  client() {
    throw new Error("_phase-a-stub provider has no real client; this is Phase A scaffolding");
  },
};

registerProvider(stub);
```

- [ ] **Step 2: Wire the providers barrel**

Replace `server/src/services/providers/index.ts` with:

```ts
// Side-effect imports register providers on module load. Order does not
// matter; the registry throws on duplicate id.

import "./_test-stub/index.js"; // remove in Phase B when real providers land

export { registerProvider, getProvider, listProviders } from "./registry.js";
export type { CapabilityProvider, ServiceHandle, ProbeResult, ResourceDescriptor, AuthSpec, CapabilityClient } from "./types.js";
```

- [ ] **Step 3: Add coverage smoke test**

Append to `server/src/__tests__/services/capabilities/registry.test.ts`:

```ts
describe("integration: stub provider covers all capabilities", () => {
  it("after importing the providers barrel, assertCapabilityCoverage passes", async () => {
    _resetProvidersForTesting();
    await import("../../../services/providers/index.js");
    expect(() => assertCapabilityCoverage()).not.toThrow();
  });
});
```

- [ ] **Step 4: Run the registry test**

Run: `cd server && bun test src/__tests__/services/capabilities/registry.test.ts`
Expected: PASS (8 tests total)

> NOTE: Bun caches the imported module. The `await import` after `_resetProvidersForTesting` re-runs the side-effect because the registry is what was reset, not the module-eval state. If Bun's import cache prevents re-registration in this test, change the test to invoke the stub's `registerProvider` directly instead of relying on side-effect import.

- [ ] **Step 5: Commit**

```bash
git add server/src/services/providers/_test-stub server/src/services/providers/index.ts server/src/__tests__/services/capabilities/registry.test.ts
git commit -m "$(cat <<'EOF'
feat(caps): providers barrel + Phase A stub provider

The stub claims every ProviderOffer so assertCapabilityCoverage passes
in Phase A before any real provider is implemented. Stub is removed in
Phase B when the ollama provider lands.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 13: Capability + hosts barrels

**Files:**
- Modify: `server/src/services/capabilities/index.ts`
- Modify: `server/src/services/hosts/index.ts`

- [ ] **Step 1: Wire the capabilities barrel**

Replace `server/src/services/capabilities/index.ts` with:

```ts
export { CAPABILITIES, getCapability, assertCapabilityCoverage } from "./registry.js";
export { createResolver } from "./resolver.js";
export type { Resolver, ResolverOptions } from "./resolver.js";
export { createBreaker } from "./breaker.js";
export type { Breaker, BreakerState, BreakerOptions } from "./breaker.js";
export {
  CapabilityUnboundError,
  CapabilityOfflineError,
  CapabilityCircuitOpenError,
} from "./errors.js";
export type {
  CapabilityId, CapabilityDef, CapabilitySlo,
  ProviderOffer, BindingRecord, BindingDescription,
} from "./types.js";
```

- [ ] **Step 2: Wire the hosts barrel**

Replace `server/src/services/hosts/index.ts` with:

```ts
export { createHostStore } from "./hostStore.js";
export type { HostStore } from "./hostStore.js";
export { createBindingStore } from "./bindingStore.js";
export type { BindingStore, BindingStoreOptions } from "./bindingStore.js";
export { createBindingHistory } from "./bindingHistory.js";
export type { BindingHistory } from "./bindingHistory.js";
export { seedHostLocal, HOST_LOCAL_ID } from "./seedHostLocal.js";
export type {
  Host, HostService, LastProbe, AuthSpec,
  HostsFile, BindingsFile,
  BindingHistoryEvent, BindingHistoryFile,
} from "./types.js";
```

> NOTE: `AuthSpec` is re-exported from hosts/types.ts even though it's defined in providers/types.ts. Re-export the imported alias so consumers of hosts don't need to import providers. Update `server/src/services/hosts/types.ts` to `export type { AuthSpec } from "../providers/types.js";` near the top imports if not already.

- [ ] **Step 3: Re-export AuthSpec from hosts/types.ts**

In `server/src/services/hosts/types.ts`, change the line:

```ts
import type { AuthSpec } from "../providers/types.js";
```

to:

```ts
import type { AuthSpec } from "../providers/types.js";
export type { AuthSpec };
```

- [ ] **Step 4: Run typecheck**

Run: `cd server && bun run typecheck`
Expected: PASS

- [ ] **Step 5: Run the full server test suite for regressions**

Run: `cd server && bun test`
Expected: PASS (all suites, including new capability suites)

- [ ] **Step 6: Commit**

```bash
git add server/src/services/capabilities/index.ts server/src/services/hosts/index.ts server/src/services/hosts/types.ts
git commit -m "$(cat <<'EOF'
feat(caps): public barrels for capabilities + hosts

Outside-package consumers import via these barrels. Tests may deep-import.
AuthSpec re-exported from hosts so binding-storage callers do not need to
import the providers package directly.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 14: JSON Schemas

**Files:**
- Create: `server/data/schemas/hosts.schema.json`
- Create: `server/data/schemas/capability-bindings.schema.json`
- Create: `server/data/schemas/binding-history.schema.json`

- [ ] **Step 1: Write `hosts.schema.json`**

Create `server/data/schemas/hosts.schema.json`:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "hosts.schema.json",
  "title": "Hosts",
  "description": "User-managed host store for the capability/provider system.",
  "type": "object",
  "required": ["version", "hosts"],
  "additionalProperties": false,
  "properties": {
    "$schema": { "type": "string" },
    "version": { "type": "integer", "minimum": 1 },
    "hosts": {
      "type": "array",
      "items": { "$ref": "#/$defs/Host" }
    }
  },
  "$defs": {
    "Host": {
      "type": "object",
      "required": ["id", "label", "hostname", "createdAt", "services"],
      "additionalProperties": false,
      "properties": {
        "id": { "type": "string" },
        "label": { "type": "string" },
        "hostname": { "type": "string" },
        "createdAt": { "type": "string", "format": "date-time" },
        "bootstrappedFromEnv": { "type": "boolean" },
        "services": { "type": "array", "items": { "$ref": "#/$defs/HostService" } }
      }
    },
    "HostService": {
      "type": "object",
      "required": ["providerId", "port", "enabled", "auth"],
      "additionalProperties": false,
      "properties": {
        "providerId": { "type": "string" },
        "port": { "type": "integer", "minimum": 1, "maximum": 65535 },
        "enabled": { "type": "boolean" },
        "auth": { "oneOf": [{ "type": "null" }, { "$ref": "#/$defs/AuthSpec" }] },
        "lastProbe": { "$ref": "#/$defs/LastProbe" }
      }
    },
    "AuthSpec": {
      "oneOf": [
        { "type": "object", "required": ["kind", "token"], "additionalProperties": false,
          "properties": { "kind": { "const": "bearer" }, "token": { "type": "string" } } },
        { "type": "object", "required": ["kind", "tokenEnv"], "additionalProperties": false,
          "properties": { "kind": { "const": "bearer" }, "tokenEnv": { "type": "string" } } },
        { "type": "object", "required": ["kind", "name", "value"], "additionalProperties": false,
          "properties": { "kind": { "const": "header" }, "name": { "type": "string" }, "value": { "type": "string" } } },
        { "type": "object", "required": ["kind", "name", "valueEnv"], "additionalProperties": false,
          "properties": { "kind": { "const": "header" }, "name": { "type": "string" }, "valueEnv": { "type": "string" } } }
      ]
    },
    "LastProbe": {
      "type": "object",
      "required": ["at", "ok", "latencyMs"],
      "additionalProperties": false,
      "properties": {
        "at": { "type": "string", "format": "date-time" },
        "ok": { "type": "boolean" },
        "latencyMs": { "type": "number", "minimum": 0 },
        "discovered": { "type": "object", "additionalProperties": true }
      }
    }
  }
}
```

- [ ] **Step 2: Write `capability-bindings.schema.json`**

Create `server/data/schemas/capability-bindings.schema.json`:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "capability-bindings.schema.json",
  "title": "Capability Bindings",
  "description": "Mapping from CapabilityId to (hostId, providerId, optional model).",
  "type": "object",
  "required": ["version", "bindings"],
  "additionalProperties": false,
  "properties": {
    "$schema": { "type": "string" },
    "version": { "type": "integer", "minimum": 1 },
    "bindings": {
      "type": "object",
      "additionalProperties": { "$ref": "#/$defs/BindingRecord" }
    }
  },
  "$defs": {
    "BindingRecord": {
      "type": "object",
      "required": ["hostId", "providerId"],
      "additionalProperties": false,
      "properties": {
        "hostId": { "type": "string" },
        "providerId": { "type": "string" },
        "model": { "type": "string" }
      }
    }
  }
}
```

- [ ] **Step 3: Write `binding-history.schema.json`**

Create `server/data/schemas/binding-history.schema.json`:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "binding-history.schema.json",
  "title": "Binding History",
  "description": "Append-only audit log of capability binding changes (cap 50).",
  "type": "object",
  "required": ["version", "events"],
  "additionalProperties": false,
  "properties": {
    "$schema": { "type": "string" },
    "version": { "type": "integer", "minimum": 1 },
    "events": {
      "type": "array",
      "maxItems": 50,
      "items": { "$ref": "#/$defs/BindingHistoryEvent" }
    }
  },
  "$defs": {
    "BindingHistoryEvent": {
      "type": "object",
      "required": ["at", "capability", "from", "to"],
      "additionalProperties": false,
      "properties": {
        "at": { "type": "string" },
        "capability": { "type": "string" },
        "from": { "oneOf": [{ "type": "null" }, { "$ref": "capability-bindings.schema.json#/$defs/BindingRecord" }] },
        "to":   { "oneOf": [{ "type": "null" }, { "$ref": "capability-bindings.schema.json#/$defs/BindingRecord" }] }
      }
    }
  }
}
```

- [ ] **Step 4: Verify schemas parse**

Run: `cd server && bun -e 'for (const f of ["data/schemas/hosts.schema.json","data/schemas/capability-bindings.schema.json","data/schemas/binding-history.schema.json"]) JSON.parse(await Bun.file(f).text());'`
Expected: command exits 0 with no output.

- [ ] **Step 5: Commit**

```bash
git add server/data/schemas/hosts.schema.json server/data/schemas/capability-bindings.schema.json server/data/schemas/binding-history.schema.json
git commit -m "$(cat <<'EOF'
feat(caps): JSON schemas for hosts, bindings, history

Mirrors the TS types. Hosts file enforces port range + AuthSpec
discriminated union. Binding history enforces 50-event cap.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 15: Boot integration (gated)

**Files:**
- Modify: `server/src/bootstrap/initCapabilities.ts`
- Modify: `server/src/bootstrap/startup.ts`
- Modify: `server/src/index.ts`
- Test: `server/src/__tests__/bootstrap/initCapabilities.test.ts`

- [ ] **Step 1: Write the failing test**

Create `server/src/__tests__/bootstrap/initCapabilities.test.ts`:

```ts
import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initCapabilities, _resetCapabilitiesForTesting } from "../../bootstrap/initCapabilities.js";
import { createLogger } from "../../utils/logger.js";

const log = createLogger("init-test");

describe("initCapabilities", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "init-"));
    _resetCapabilitiesForTesting();
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
    delete process.env.CAPABILITIES_BOOT_GATE;
    delete process.env.CAPABILITIES_DATA_DIR;
  });

  it("is a no-op when CAPABILITIES_BOOT_GATE is not 1", async () => {
    process.env.CAPABILITIES_DATA_DIR = dir;
    await initCapabilities(log);
    expect(existsSync(join(dir, "hosts.json"))).toBe(false);
  });

  it("runs full init when CAPABILITIES_BOOT_GATE=1", async () => {
    process.env.CAPABILITIES_BOOT_GATE = "1";
    process.env.CAPABILITIES_DATA_DIR = dir;
    await initCapabilities(log);
    expect(existsSync(join(dir, "hosts.json"))).toBe(true);
    // host_local seeded
    const txt = await Bun.file(join(dir, "hosts.json")).text();
    expect(txt).toContain("host_local");
    expect(txt).toContain("127.0.0.1");
  });

  it("throws when capability coverage fails", async () => {
    process.env.CAPABILITIES_BOOT_GATE = "1";
    process.env.CAPABILITIES_DATA_DIR = dir;
    // Override: tell init to skip the providers import so no provider registers.
    process.env.CAPABILITIES_SKIP_PROVIDERS = "1";
    await expect(initCapabilities(log)).rejects.toThrow(/coverage drift/i);
    delete process.env.CAPABILITIES_SKIP_PROVIDERS;
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `cd server && bun test src/__tests__/bootstrap/initCapabilities.test.ts`
Expected: FAIL with "initCapabilities is not exported"

- [ ] **Step 3: Implement initCapabilities**

Replace `server/src/bootstrap/initCapabilities.ts` with:

```ts
import { join } from "node:path";
import { createLogger } from "../utils/logger.js";
import {
  assertCapabilityCoverage,
  createBreaker,
  createResolver,
  type Resolver,
} from "../services/capabilities/index.js";
import {
  createHostStore, createBindingStore, createBindingHistory,
  seedHostLocal,
} from "../services/hosts/index.js";
import { _resetProvidersForTesting } from "../services/providers/registry.js";

type Log = ReturnType<typeof createLogger>;

const DEFAULT_DATA_DIR = new URL("../../data", import.meta.url).pathname;

interface CapabilitiesRuntime {
  resolver: Resolver;
}

let runtime: CapabilitiesRuntime | null = null;

export function getCapabilitiesRuntime(): CapabilitiesRuntime {
  if (!runtime) throw new Error("Capabilities runtime not initialized; set CAPABILITIES_BOOT_GATE=1");
  return runtime;
}

/** Phase-A boot init. No-op unless CAPABILITIES_BOOT_GATE=1. */
export async function initCapabilities(log: Log): Promise<void> {
  if (process.env.CAPABILITIES_BOOT_GATE !== "1") {
    log.debug("Capabilities subsystem skipped (CAPABILITIES_BOOT_GATE != 1)");
    return;
  }

  const dataDir = process.env.CAPABILITIES_DATA_DIR ?? DEFAULT_DATA_DIR;
  const hostsPath = join(dataDir, "hosts.json");
  const bindingsPath = join(dataDir, "capability-bindings.json");
  const historyPath = join(dataDir, "binding-history.json");

  // Side-effect import — registers built-in providers. Skip gate is for tests.
  if (process.env.CAPABILITIES_SKIP_PROVIDERS !== "1") {
    await import("../services/providers/index.js");
  }

  assertCapabilityCoverage();

  const hosts = createHostStore(hostsPath);
  const history = createBindingHistory(historyPath);
  const bindings = createBindingStore({ bindingsPath, history });

  seedHostLocal(hosts);

  const breaker = createBreaker();
  const resolver = createResolver({ hosts, bindings, breaker });

  runtime = { resolver };
  log.info(`Capabilities subsystem initialized (hosts=${hosts.list().length}, bindings=${Object.keys(bindings.getAll()).length})`);
}

/** Test-only. Resets the singleton and the provider registry. */
export function _resetCapabilitiesForTesting(): void {
  runtime = null;
  _resetProvidersForTesting();
}
```

- [ ] **Step 4: Export initCapabilities from startup.ts**

Open `server/src/bootstrap/startup.ts` and append to the imports at the top:

```ts
export { initCapabilities } from "./initCapabilities.js";
```

Place this export after the other re-exports if present, or just before the first non-import statement. The exact line position is unimportant as long as it's at module scope.

- [ ] **Step 5: Wire into `server/src/index.ts`**

Open `server/src/index.ts` and locate the existing init block (lines roughly 32–48 — the `await initDiagnosticsSubsystem(log)` / `initEarlySubsystems()` / `startBackgroundTasks(log)` calls). Add the import to the existing `import { … } from "./bootstrap/startup.js"` group:

```ts
import {
  initCapabilities,
  initDiagnosticsSubsystem,
  initEarlySubsystems,
  initKnowledgeSafe,
  runDriftAssertion,
  startBackgroundTasks,
} from "./bootstrap/startup.js";
```

And insert one line between `initEarlySubsystems()` and `startBackgroundTasks(log)`:

```ts
// 2. Synchronous early init …
initEarlySubsystems();

// 2b. Capabilities subsystem. Gated by CAPABILITIES_BOOT_GATE=1 until Phase C
//     consumers are migrated. No-op otherwise — production behavior unchanged.
await initCapabilities(log);

// 3. Fire-and-forget background tasks …
startBackgroundTasks(log);
```

- [ ] **Step 6: Run the boot test**

Run: `cd server && bun test src/__tests__/bootstrap/initCapabilities.test.ts`
Expected: PASS (3 tests)

- [ ] **Step 7: Run the full server suite**

Run: `cd server && bun test`
Expected: PASS — no regressions; new tests added.

- [ ] **Step 8: Run typecheck**

Run: `cd server && bun run typecheck`
Expected: PASS.

- [ ] **Step 9: Verify default boot path is unchanged**

Run: `cd server && unset CAPABILITIES_BOOT_GATE; timeout 8s bun src/index.ts 2>&1 | head -30 || true`
Expected: server starts; log shows `Capabilities subsystem skipped (CAPABILITIES_BOOT_GATE != 1)` at debug level (may or may not surface depending on log level); no errors related to capabilities. The `timeout` kills the process automatically.

- [ ] **Step 10: Verify gated boot path works**

Run: `cd server && CAPABILITIES_BOOT_GATE=1 timeout 8s bun src/index.ts 2>&1 | head -30 || true`
Expected: log shows `Capabilities subsystem initialized (hosts=1, bindings=0)`; `server/data/hosts.json` now exists with a `host_local` entry; no errors.

Clean up the generated files (they belong to Phase E migration, not Phase A artifacts):

```bash
rm -f server/data/hosts.json server/data/capability-bindings.json server/data/binding-history.json
```

- [ ] **Step 11: Commit**

```bash
git add server/src/bootstrap/initCapabilities.ts server/src/bootstrap/startup.ts server/src/index.ts server/src/__tests__/bootstrap/initCapabilities.test.ts
git commit -m "$(cat <<'EOF'
feat(caps): gated boot init for Phase A subsystem

initCapabilities() loads stores, registers providers, asserts coverage,
seeds host_local. No-op unless CAPABILITIES_BOOT_GATE=1 — production
behavior is unchanged. Wired into server/src/index.ts between early
subsystems and background tasks.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 16: Final regression sweep

- [ ] **Step 1: Full server test suite**

Run: `cd server && bun test`
Expected: PASS. Confirm count: existing suites + 10 new files (registry, errors, breaker, hostStore, bindingHistory, bindingStore, seedHostLocal, resolver, providers/registry, initCapabilities).

- [ ] **Step 2: Backend typecheck**

Run: `cd server && bun run typecheck`
Expected: PASS.

- [ ] **Step 3: Frontend typecheck (no frontend changes, sanity)**

Run: `cd src && bun run typecheck` (uses `./node_modules/.bin/tsc --noEmit -p src/tsconfig.json` via package script — verify CLAUDE.md if exact command differs).
Expected: PASS.

- [ ] **Step 4: Verify no production code path imports the new modules outside the barrels**

Run: `cd server && grep -RnE 'from "[^"]+/(capabilities|hosts|providers)/(registry|resolver|hostStore|bindingStore|bindingHistory|seedHostLocal|breaker|errors|types)\.js"' src/ --include='*.ts' | grep -v "__tests__" | grep -v "services/(capabilities|hosts|providers)/index.ts" | grep -v "bootstrap/initCapabilities.ts" || true`
Expected: empty output. Deep imports allowed only from tests, the barrels themselves, and the boot integration.

- [ ] **Step 5: Confirm default boot is unaffected**

Run: `cd server && bun src/index.ts &  PID=$!; sleep 4; curl -sS http://localhost:3000/api/system/health -H "Authorization: Bearer $(cat .auth-token 2>/dev/null)" | head -20 || true; kill $PID 2>/dev/null`
Expected: server starts; health endpoint responds; no warnings about the capabilities subsystem.

- [ ] **Step 6: No commit needed for Step 1–5; if any failed, fix inline and recommit the offending task.**

---

## Phase A Exit Criteria

When all tasks pass, Phase A is complete:

1. `cd server && bun test` — all new suites green (10 files, ~40+ tests).
2. `cd server && bun run typecheck` — green.
3. `CAPABILITIES_BOOT_GATE=1 bun src/index.ts` boots; logs `Capabilities subsystem initialized`; creates `hosts.json` with `host_local`.
4. `bun src/index.ts` (no env var) boots identically to today — production behavior unchanged.
5. No existing tests regressed.
6. No production code path imports the new modules; the only consumer is the (gated) boot init.

Phase B (real providers — Ollama, openai-compat) is planned against this concrete code.
