# Capabilities — Phase D Settings UI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the legacy AgentsPanel with two new Settings tabs — **Hosts** (user-managed machines) and **Capabilities** (capability → service bindings) — plus the **Add Host wizard** that probes a draft host for services and lets the operator bind capabilities in three steps. Add the backend routes (`/api/hosts/*`, `/api/capabilities/*`) and the SSE channels (`host-health`, `circuit-state`) that drive live status. Rename `useMelmboxStatus` → `useHostHealth`. After this phase, operators on fresh installs can configure the system entirely through the UI — no env vars required.

**Architecture:** Backend ships first (routes + probe service + health monitor + SSE channels), then frontend (hooks + components + wizard + rail integration). Probe is a parallel `Promise.allSettled` across registered providers with a 5s total / 3s per-probe budget. Health monitor polls each enabled service every 30s, persists state transitions to `hosts.json`, and emits SSE deltas on changes. Frontend reuses existing primitives (`ConfigSection`, `TreeServiceRow`, `StatusPulse`, `Select`) — no new `@bonobo/ui` primitives required. The Add Host wizard is a Mantine `<Stepper>` with three steps (identity, probe, optional binding). The Capabilities tab renders one row per declared capability and shows status via the same `StatusPulse` component.

**Tech Stack:** Bun 1.3 + Hono on the backend; React 19 + Mantine 8 + Zustand on the frontend. Phase A+B+C are on main (last merge commit `6a5658d`). No new dependencies.

**Spec:** [`docs/superpowers/specs/2026-05-13-agents-host-agnostic-design.md`](../specs/2026-05-13-agents-host-agnostic-design.md) — §6 (Settings UI), §10 (API changes), §7 (health monitor + SSE).

---

## Conventions

- **Runtime:** Bun on the backend, Vite on the frontend. ESM `.js` extensions for local imports.
- **Test framework:** `bun:test` for backend. Frontend has Vitest configured via `src/__tests__/`; follow existing pattern (e.g. `src/components/settings/agents/sections/AgentHostSection.test.tsx`-style).
- **Test location:** mirror source. Backend in `server/src/__tests__/`. Frontend in `src/__tests__/` (or co-located `.test.tsx` next to component — check the existing convention).
- **Determinism:** inject `now: () => number` / `fetcher` getters when behavior depends on env/time. SSE tests use `EventSource` against `Bun.serve`.
- **Commits:** one per task. `feat(caps): <subject>` for new behavior, `refactor(caps): …` for renames, `test(caps): …` for test-only commits. Footer: `Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>`.
- **No emojis in user-facing strings**.
- **TDD cycle per task:** write the failing test → run it (verify fail) → implement → run again (verify pass) → commit.
- **Pre-existing baseline:** main HEAD is `6a5658d`. Targeted Phase A+B+C suite: 166 green. Wider suite: ~159 unrelated failures (Phase C2, install_model_for_hardware, etc.). Don't add new failures to the targeted suite.
- **Frontend lint:** `cd src && bun run typecheck` and `bun run lint:css` should remain at their current baselines. Frontend tests must run; if a `bun test` command at the src/ root isn't wired, use Vitest's `bunx vitest run path/to/file.test.tsx`.

---

## File Map

### Backend — create

| File | Responsibility |
|------|---------------|
| `server/src/services/hosts/hostProbeService.ts` | `probeHost(host, signal)` — concurrent probes across all registered providers; returns ProbeResult[] |
| `server/src/services/hosts/hostHealthMonitor.ts` | 30s background loop; emits state transitions via callback |
| `server/src/services/hosts/__tests__/hostProbeService.test.ts` | Probe success/failure paths, deadline enforcement |
| `server/src/services/hosts/__tests__/hostHealthMonitor.test.ts` | Loop drives probes; transitions trigger emit |
| `server/src/routes/system/hosts.ts` | All `/api/hosts/*` routes: list, create, probe, update, delete |
| `server/src/routes/system/capabilities.ts` | All `/api/capabilities/*` routes: list, set/delete binding |
| `server/src/routes/system/hostHealthSse.ts` | SSE endpoint for host-health + circuit-state |
| `server/src/__tests__/routes/hosts.test.ts` | Route tests |
| `server/src/__tests__/routes/capabilities.test.ts` | Route tests |

### Backend — modify

| File | Change |
|------|--------|
| `server/src/index.ts` (or `bootstrap/app.ts`) | Mount new routes; start health monitor on boot if subsystem enabled |
| `server/src/bootstrap/initCapabilities.ts` | Optionally start health monitor (return handle + shutdown fn) |
| `server/src/services/capabilities/breaker.ts` | Add an `onTransition(cb)` hook so SSE can subscribe |

### Frontend — create

| File | Responsibility |
|------|---------------|
| `src/hooks/hosts/useHostHealth.ts` | Subscribe to SSE host-health; returns `Record<hostId, HostHealth>` |
| `src/hooks/hosts/useHosts.ts` | Wraps `/api/hosts` CRUD |
| `src/hooks/hosts/useCapabilities.ts` | Wraps `/api/capabilities/*` |
| `src/hooks/hosts/useProbe.ts` | Wraps `POST /api/hosts/probe` |
| `src/components/settings/hosts/HostsPanel.tsx` | Empty + populated host list |
| `src/components/settings/hosts/HostsPanel.module.css` | Styles |
| `src/components/settings/hosts/HostCard.tsx` | Per-host card (reuses ConfigSection + TreeServiceRow) |
| `src/components/settings/hosts/AddHostWizard.tsx` | Mantine Stepper, 3 steps |
| `src/components/settings/hosts/AddHostWizard.module.css` | Styles |
| `src/components/settings/capabilities/CapabilitiesPanel.tsx` | One row per capability |
| `src/components/settings/capabilities/CapabilityRow.tsx` | Per-capability row with binding picker |
| `src/components/settings/capabilities/CapabilitiesPanel.module.css` | Styles |
| `src/__tests__/components/settings/hosts/HostsPanel.test.tsx` | Test |
| `src/__tests__/components/settings/hosts/AddHostWizard.test.tsx` | Test |
| `src/__tests__/components/settings/capabilities/CapabilityRow.test.tsx` | Test |

### Frontend — modify

| File | Change |
|------|--------|
| `src/components/layout/SettingsDrawer.tsx` (or wherever rail items live) | Add "Hosts" + "Capabilities" rail items; remove "Agents" (or keep with deprecation badge until Phase F) |
| `src/components/layout/status-bar/SmartCtxPill.tsx` | Replace `useMelmboxStatus()` call with `useHostHealth()` |
| `src/hooks/modelPortal/useDownloadsHealth.ts` | Update doc comment reference |

### Frontend — delete

| File | Reason |
|------|--------|
| `src/hooks/models/useMelmboxStatus.ts` | Replaced by `useHostHealth` |
| `src/components/settings/agents/AgentsPanel.tsx` | Replaced by CapabilitiesPanel. **HOLD this delete** until Phase F — the legacy `/api/agents` adapter still serves it for one release per the spec panel N6 resolution. |

---

## Task 1: `hostProbeService`

Probes a host (committed or draft) by running every registered provider's `probe(handle, signal)` concurrently against the host's services. Returns `ProbeResult` per service so the wizard can show "Ollama ok, Qdrant offline."

**Files:**
- Create: `server/src/services/hosts/hostProbeService.ts`
- Test: `server/src/services/hosts/__tests__/hostProbeService.test.ts`

- [ ] **Step 1: Write the failing test**

Create the test file. Tests:

1. Probe a draft host with one service against a fixture HTTP server: returns one ok ProbeResult.
2. Probe a draft host with two services where one is unreachable: returns one ok + one null.
3. Probe respects a 5s total deadline (use injected `now` + a mock provider that hangs).
4. Probe propagates the AbortSignal: pre-aborted → all results null.

```ts
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "bun:test";
import { _resetProvidersForTesting, registerProvider } from "../../../services/providers/registry.js";
import { probeHost } from "../hostProbeService.js";
import type { Host } from "../types.js";
import type { CapabilityProvider } from "../../providers/types.js";

let server: ReturnType<typeof Bun.serve>;
beforeAll(() => {
  server = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === "/api/tags") return Response.json({ models: [{ name: "x" }] });
      return new Response("not found", { status: 404 });
    },
  });
});
afterAll(() => server.stop());

beforeEach(() => _resetProvidersForTesting());

function ollamaStub(): CapabilityProvider {
  return {
    id: "ollama", label: "Ollama", defaultPort: 11434,
    offers: ["chat"], meta: {},
    async probe(handle) {
      const r = await fetch(`${handle.baseUrl}/api/tags`).catch(() => null);
      return r?.ok ? { ok: true as const, latencyMs: 1, discovered: { models: [] } } : null;
    },
    async listResources() { return []; },
    client() { return {} as unknown; },
  };
}

function makeHost(services: Array<{ providerId: string; port: number }>): Host {
  return {
    id: "h1", label: "H1", hostname: "localhost", createdAt: "1",
    services: services.map((s) => ({ ...s, enabled: true, auth: null })),
  };
}

describe("probeHost", () => {
  it("probes a single reachable service and returns ok", async () => {
    registerProvider(ollamaStub());
    const host = makeHost([{ providerId: "ollama", port: server.port }]);
    const results = await probeHost(host, new AbortController().signal);
    expect(results).toHaveLength(1);
    expect(results[0]!.providerId).toBe("ollama");
    expect(results[0]!.result?.ok).toBe(true);
  });

  it("returns null for an unreachable service alongside reachable ones", async () => {
    registerProvider(ollamaStub());
    const host = makeHost([
      { providerId: "ollama", port: server.port },
      { providerId: "ollama", port: 1 }, // unreachable
    ]);
    const results = await probeHost(host, new AbortController().signal);
    expect(results).toHaveLength(2);
    expect(results.find((r) => r.port === server.port)!.result?.ok).toBe(true);
    expect(results.find((r) => r.port === 1)!.result).toBeNull();
  });

  it("returns null results when signal is pre-aborted", async () => {
    registerProvider(ollamaStub());
    const host = makeHost([{ providerId: "ollama", port: server.port }]);
    const ac = new AbortController();
    ac.abort();
    const results = await probeHost(host, ac.signal);
    expect(results[0]!.result).toBeNull();
  });

  it("skips services whose provider isn't registered", async () => {
    // no providers registered
    const host = makeHost([{ providerId: "unregistered", port: 1 }]);
    const results = await probeHost(host, new AbortController().signal);
    expect(results[0]!.result).toBeNull();
    expect(results[0]!.error).toMatch(/not registered/i);
  });
});
```

- [ ] **Step 2: Run to verify failure**

`cd server && bun test src/services/hosts/__tests__/hostProbeService.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement**

Create `server/src/services/hosts/hostProbeService.ts`:

```ts
import { getProvider } from "../providers/registry.js";
import type { Host } from "./types.js";
import type { ProbeResult } from "../providers/types.js";

const TOTAL_DEADLINE_MS = 5000;
const PER_PROBE_DEADLINE_MS = 3000;

export interface ServiceProbeResult {
  providerId: string;
  port: number;
  result: ProbeResult | null;
  error?: string;
  latencyMs: number;
}

function buildHandle(host: Host, service: Host["services"][number]) {
  const baseUrl = `http://${host.hostname}:${service.port}`;
  return {
    hostId: host.id,
    hostname: host.hostname,
    port: service.port,
    auth: service.auth,
    baseUrl,
    getHeaders: () => ({}), // probes don't need auth headers
  };
}

export async function probeHost(
  host: Host,
  signal: AbortSignal,
): Promise<ServiceProbeResult[]> {
  // Total deadline guard
  const totalController = new AbortController();
  const totalTimer = setTimeout(() => totalController.abort(), TOTAL_DEADLINE_MS);
  const combinedSignal = AbortSignal.any([signal, totalController.signal]);

  const promises = host.services.map(async (service): Promise<ServiceProbeResult> => {
    const start = performance.now();
    const provider = getProvider(service.providerId);
    if (!provider) {
      return {
        providerId: service.providerId,
        port: service.port,
        result: null,
        error: `provider "${service.providerId}" is not registered`,
        latencyMs: 0,
      };
    }
    // Per-probe deadline
    const perController = new AbortController();
    const perTimer = setTimeout(() => perController.abort(), PER_PROBE_DEADLINE_MS);
    const probeSignal = AbortSignal.any([combinedSignal, perController.signal]);
    try {
      const handle = buildHandle(host, service);
      const result = await provider.probe(handle, probeSignal);
      return {
        providerId: service.providerId,
        port: service.port,
        result,
        latencyMs: Math.round(performance.now() - start),
      };
    } catch (err) {
      return {
        providerId: service.providerId,
        port: service.port,
        result: null,
        error: (err as Error).message,
        latencyMs: Math.round(performance.now() - start),
      };
    } finally {
      clearTimeout(perTimer);
    }
  });

  const results = await Promise.allSettled(promises);
  clearTimeout(totalTimer);

  return results.map((r, i) =>
    r.status === "fulfilled" ? r.value : {
      providerId: host.services[i]!.providerId,
      port: host.services[i]!.port,
      result: null,
      error: (r.reason as Error).message,
      latencyMs: 0,
    },
  );
}
```

- [ ] **Step 4: Run + commit**

```bash
cd server && bun test src/services/hosts/__tests__/hostProbeService.test.ts
# Expected: 4 pass / 0 fail
cd /home/ishevchenko/bonobo-terminal/.claude/worktrees/caps-phase-d
git add server/src/services/hosts/hostProbeService.ts server/src/services/hosts/__tests__/hostProbeService.test.ts
git commit -m "$(cat <<'EOF'
feat(caps): hostProbeService for concurrent host service probes

probeHost(host, signal) runs every service's provider.probe() in
parallel with Promise.allSettled. Enforces a 5s total deadline and
3s per-probe deadline. Returns ServiceProbeResult per service so the
wizard can render the discovered services list.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 2: `hostHealthMonitor`

Background loop that probes every enabled service every 30s, updates the host store's `lastProbe`, and calls a callback on state transitions (online ↔ offline). Idempotent start/stop.

**Files:**
- Create: `server/src/services/hosts/hostHealthMonitor.ts`
- Test: `server/src/services/hosts/__tests__/hostHealthMonitor.test.ts`

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { _resetProvidersForTesting, registerProvider } from "../../../services/providers/registry.js";
import { createHostStore } from "../hostStore.js";
import { createHostHealthMonitor } from "../hostHealthMonitor.js";
import type { CapabilityProvider } from "../../providers/types.js";

let server: ReturnType<typeof Bun.serve>;
let serverUp = true;
beforeAll(() => {
  server = Bun.serve({
    port: 0,
    async fetch() {
      if (!serverUp) return new Response("", { status: 502 });
      return Response.json({ models: [] });
    },
  });
});
afterAll(() => server.stop());

beforeEach(() => {
  _resetProvidersForTesting();
  serverUp = true;
});

function ollamaStub(): CapabilityProvider {
  return {
    id: "ollama", label: "Ollama", defaultPort: 11434,
    offers: ["chat"], meta: {},
    async probe(handle) {
      const r = await fetch(handle.baseUrl).catch(() => null);
      return r?.ok ? { ok: true as const, latencyMs: 1 } : null;
    },
    async listResources() { return []; },
    client() { return {} as unknown; },
  };
}

describe("hostHealthMonitor", () => {
  it("runs one probe cycle and updates lastProbe", async () => {
    registerProvider(ollamaStub());
    const dir = mkdtempSync(join(tmpdir(), "hm-"));
    try {
      const hosts = createHostStore(join(dir, "hosts.json"));
      hosts.upsert({
        id: "h1", label: "H1", hostname: "localhost", createdAt: "1",
        services: [{ providerId: "ollama", port: server.port, enabled: true, auth: null }],
      });
      const monitor = createHostHealthMonitor(hosts);
      await monitor.cycleOnce();
      const updated = hosts.get("h1")!;
      expect(updated.services[0]!.lastProbe?.ok).toBe(true);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("emits onTransition when probe state flips", async () => {
    registerProvider(ollamaStub());
    const dir = mkdtempSync(join(tmpdir(), "hm-"));
    try {
      const hosts = createHostStore(join(dir, "hosts.json"));
      hosts.upsert({
        id: "h1", label: "H1", hostname: "localhost", createdAt: "1",
        services: [{
          providerId: "ollama", port: server.port, enabled: true, auth: null,
          lastProbe: { at: "0", ok: true, latencyMs: 1 },
        }],
      });
      const transitions: Array<{ hostId: string; providerId: string; ok: boolean }> = [];
      const monitor = createHostHealthMonitor(hosts, {
        onTransition: (e) => transitions.push(e),
      });
      serverUp = false;
      await monitor.cycleOnce();
      expect(transitions).toHaveLength(1);
      expect(transitions[0]).toEqual({ hostId: "h1", providerId: "ollama", ok: false });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("does not emit when state stays the same", async () => {
    registerProvider(ollamaStub());
    const dir = mkdtempSync(join(tmpdir(), "hm-"));
    try {
      const hosts = createHostStore(join(dir, "hosts.json"));
      hosts.upsert({
        id: "h1", label: "H1", hostname: "localhost", createdAt: "1",
        services: [{
          providerId: "ollama", port: server.port, enabled: true, auth: null,
          lastProbe: { at: "0", ok: true, latencyMs: 1 },
        }],
      });
      const transitions: Array<unknown> = [];
      const monitor = createHostHealthMonitor(hosts, {
        onTransition: (e) => transitions.push(e),
      });
      await monitor.cycleOnce();
      expect(transitions).toHaveLength(0);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("start/stop is idempotent", async () => {
    registerProvider(ollamaStub());
    const dir = mkdtempSync(join(tmpdir(), "hm-"));
    try {
      const hosts = createHostStore(join(dir, "hosts.json"));
      const monitor = createHostHealthMonitor(hosts);
      monitor.start();
      monitor.start(); // should be no-op
      monitor.stop();
      monitor.stop(); // should be no-op
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
```

- [ ] **Step 2-3: Implement**

Create `server/src/services/hosts/hostHealthMonitor.ts`:

```ts
import { probeHost } from "./hostProbeService.js";
import type { HostStore } from "./hostStore.js";

const DEFAULT_INTERVAL_MS = 30_000;

export interface HostHealthTransition {
  hostId: string;
  providerId: string;
  ok: boolean;
}

export interface HostHealthMonitorOptions {
  intervalMs?: number;
  onTransition?: (transition: HostHealthTransition) => void;
  now?: () => string;
}

export interface HostHealthMonitor {
  start(): void;
  stop(): void;
  cycleOnce(): Promise<void>;
}

export function createHostHealthMonitor(
  hosts: HostStore,
  opts: HostHealthMonitorOptions = {},
): HostHealthMonitor {
  const interval = opts.intervalMs ?? DEFAULT_INTERVAL_MS;
  const now = opts.now ?? (() => new Date().toISOString());
  let timer: ReturnType<typeof setInterval> | null = null;

  async function cycleOnce(): Promise<void> {
    for (const host of hosts.list()) {
      if (host.services.every((s) => !s.enabled)) continue;
      const results = await probeHost(host, new AbortController().signal);
      let dirty = false;
      const updated = { ...host, services: host.services.map((service) => {
        const r = results.find((x) => x.providerId === service.providerId && x.port === service.port);
        if (!r) return service;
        const prevOk = service.lastProbe?.ok;
        const newOk = !!r.result?.ok;
        const lastProbe = {
          at: now(),
          ok: newOk,
          latencyMs: r.latencyMs,
          ...(r.result?.discovered ? { discovered: r.result.discovered } : {}),
        };
        // Emit only on transitions (or when there was no previous probe and we have a new state)
        if (prevOk !== newOk) {
          opts.onTransition?.({ hostId: host.id, providerId: service.providerId, ok: newOk });
          dirty = true;
        }
        return { ...service, lastProbe };
      })};
      // Always upsert if anything changed, but only persist transitions to disk
      // (cycleOnce doesn't gate persistence — the upsert persists every cycle's
      // updated lastProbe.at. For Phase D we accept the write amplification;
      // Phase E can optimize.)
      if (dirty || updated.services.some((s, i) => s.lastProbe !== host.services[i]?.lastProbe)) {
        hosts.upsert(updated);
      }
    }
  }

  return {
    start() {
      if (timer !== null) return;
      timer = setInterval(() => { void cycleOnce(); }, interval);
    },
    stop() {
      if (timer === null) return;
      clearInterval(timer);
      timer = null;
    },
    cycleOnce,
  };
}
```

- [ ] **Step 4: Run + commit**

`cd server && bun test src/services/hosts/__tests__/hostHealthMonitor.test.ts`
Expected: 4 pass / 0 fail.

```bash
git add server/src/services/hosts/hostHealthMonitor.ts server/src/services/hosts/__tests__/hostHealthMonitor.test.ts
git commit -m "$(cat <<'EOF'
feat(caps): hostHealthMonitor background probe loop

Every 30s (configurable), runs probeHost over each host's enabled
services and updates the lastProbe field. Calls onTransition only on
ok ↔ offline flips, so SSE subscribers can react to actual changes
without spam.

Co-Authored-By: Claude Opus 4.7 (1M context) <noreply@anthropic.com>
EOF
)"
```

---

## Task 3: `/api/hosts/*` routes

Five routes: list, create draft, probe, update, delete.

**Files:**
- Create: `server/src/routes/system/hosts.ts`
- Test: `server/src/__tests__/routes/hosts.test.ts`
- Modify: `server/src/index.ts` (or `bootstrap/app.ts`) to mount the new routes
- Modify: `server/src/bootstrap/initCapabilities.ts` to expose the runtime hosts/bindings so the route can access them

- [ ] **Step 1: Write the failing test**

(The test boots a minimal Hono app, initializes the capabilities runtime with test stores, registers a stub provider, and exercises each endpoint.)

Tests:
- `GET /api/hosts` returns the host list.
- `POST /api/hosts` creates a draft (with id, `bootstrappedFromEnv: false`).
- `POST /api/hosts/probe` runs probes against a draft and returns ProbeResult[].
- `PATCH /api/hosts/:id` updates label or enables/disables services.
- `DELETE /api/hosts/:id` removes the host AND cascades — bindings pointing at it are dropped.

- [ ] **Step 2: Implement routes**

The route handlers read from `getCapabilitiesRuntime().hosts` and `.bindings`. New draft hosts go through `hostStore.upsert(...)`. Probe uses `probeHost(...)`. Delete cascades through bindings: iterate `bindingStore.getAll()`, delete any entry whose `hostId` equals the deleted host id.

Mount in `server/src/index.ts` (or `bootstrap/app.ts`) alongside the existing `agentRoutes`.

- [ ] **Step 3: Run + commit**

Expected: 5+ tests pass.

```bash
git commit -m "feat(caps): /api/hosts CRUD + probe routes ..."
```

---

## Task 4: `/api/capabilities/*` routes

Three routes: list, set binding, delete binding.

**Files:**
- Create: `server/src/routes/system/capabilities.ts`
- Test: `server/src/__tests__/routes/capabilities.test.ts`

- [ ] **Step 1: Write failing test**

- `GET /api/capabilities` returns `Array<{capability, bound, hostId?, hostLabel?, providerId?, model?, status, lastProbeAt?}>` — uses `resolver.describeBinding(cap)` for each.
- `PUT /api/capabilities/:id/binding` accepts `{hostId, providerId, model?}`, validates that the host + provider exist + are compatible, persists via `bindingStore.set(...)`.
- `DELETE /api/capabilities/:id/binding` calls `bindingStore.delete(cap)`.

- [ ] **Step 2: Implement**

Validation: reject `PUT` with `400` if `hostId` doesn't exist in the host store. Compatibility check: provider must declare offers that satisfy the capability's `requires`.

- [ ] **Step 3: Run + commit**

---

## Task 5: SSE `/api/system/host-health` + `/api/system/circuit-state`

Two SSE channels. `host-health` emits `{hostId, providerId, ok}` on every transition (from `HostHealthMonitor.onTransition`). `circuit-state` emits `{hostId, providerId, state}` on breaker open/half-open/close.

**Files:**
- Create: `server/src/routes/system/hostHealthSse.ts`
- Modify: `server/src/services/capabilities/breaker.ts` (add `onTransition(cb)` hook)
- Modify: `server/src/bootstrap/initCapabilities.ts` (subscribe SSE-aware emitters to monitor + breaker)
- Test: `server/src/__tests__/routes/hostHealthSse.test.ts`

- [ ] **Step 1: Add breaker `onTransition` hook**

Edit `breaker.ts` to accept an optional `onTransition(hostId, providerId, state)` callback in `BreakerOptions`. Invoke it on every closed → open, open → half-open, half-open → closed/open transition.

- [ ] **Step 2: Implement SSE endpoint**

Two endpoints inside one file. Each:

1. Sets `Content-Type: text/event-stream`.
2. Subscribes to the relevant emitter on connect.
3. Sends `event: <name>\ndata: <json>\n\n` per event.
4. Unsubscribes on disconnect.

Use a simple `EventEmitter` (Bun's `EventEmitter` from `node:events`) that the monitor + breaker write to. The SSE route adds a listener per HTTP connection.

- [ ] **Step 3: Wire emitters in `initCapabilities.ts`**

After building the resolver:

```ts
const healthEmitter = new EventEmitter();
const monitor = createHostHealthMonitor(hosts, {
  onTransition: (e) => healthEmitter.emit("transition", e),
});
const breakerEmitter = new EventEmitter();
const breaker = createBreaker({
  onTransition: (hostId, providerId, state) =>
    breakerEmitter.emit("transition", { hostId, providerId, state }),
});
// Expose both emitters via getCapabilitiesRuntime()
```

The CapabilitiesRuntime gains `healthEmitter` + `breakerEmitter` fields.

- [ ] **Step 4: Tests**

Use `EventSource` against a Bun.serve fixture that mounts the SSE route. Emit a synthetic transition; assert the client receives it within 200ms.

- [ ] **Step 5: Commit**

---

## Task 6: Hooks — `useHostHealth`, `useHosts`, `useCapabilities`, `useProbe`

Frontend hooks. Pure data layer, no UI yet.

**Files:**
- Create: `src/hooks/hosts/useHostHealth.ts`
- Create: `src/hooks/hosts/useHosts.ts`
- Create: `src/hooks/hosts/useCapabilities.ts`
- Create: `src/hooks/hosts/useProbe.ts`
- Test: `src/__tests__/hooks/hosts/*.test.tsx` (use the existing testing pattern; check src/__tests__/ for an example)

- [ ] **Step 1: `useHostHealth`**

Subscribes to `/api/system/host-health` SSE (using existing pattern from chat SSE, or `new EventSource(url, { withCredentials: true })` if cookies are used). Returns `Record<hostId, { providerId: string; ok: boolean; at: string }>`. Updates the keyed entry on each event.

- [ ] **Step 2: `useHosts`**

`useHosts()` returns:
```ts
{ hosts: Host[]; loading: boolean; refresh: () => Promise<void>; createDraft: (h) => Promise<Host>; update: (id, patch) => Promise<void>; remove: (id) => Promise<void> }
```

Uses `apiFetch` from `src/services/api.ts`.

- [ ] **Step 3: `useCapabilities`**

Similar shape. `setBinding(cap, {hostId, providerId, model?})` and `clearBinding(cap)`.

- [ ] **Step 4: `useProbe`**

`useProbe()` returns `{ probe: (host) => Promise<ServiceProbeResult[]>; running: boolean }`. The wizard's Step 2 calls this.

- [ ] **Step 5: Tests + commit**

---

## Task 7: Migrate `useMelmboxStatus` callers

Rename `useMelmboxStatus` → `useHostHealth` callsite migration. The hook itself is deleted; the new hook from Task 6 takes its place.

**Files:**
- Delete: `src/hooks/models/useMelmboxStatus.ts`
- Modify: `src/components/layout/status-bar/SmartCtxPill.tsx`
- Modify: `src/hooks/modelPortal/useDownloadsHealth.ts` (doc comment)

- [ ] **Step 1: Update SmartCtxPill**

Change `useMelmboxStatus()` to `useHostHealth()`. The existing call was a side-effect-only invocation; the new hook returns data but if the caller ignores it (SmartCtxPill doesn't actually use the return value), that's fine.

If SmartCtxPill DOES use the return value somewhere I haven't seen, adapt: `const health = useHostHealth(); const hasHosts = Object.keys(health).length > 0;` — judgment call.

- [ ] **Step 2: Update doc comment**

`src/hooks/modelPortal/useDownloadsHealth.ts` line 9 mentions `useMelmboxStatus`. Update to `useHostHealth`.

- [ ] **Step 3: Delete the old hook**

```bash
rm src/hooks/models/useMelmboxStatus.ts
```

- [ ] **Step 4: Verify nothing else imports it**

```bash
grep -RnE "useMelmboxStatus" src --include='*.ts' --include='*.tsx'
```
Expected: empty.

- [ ] **Step 5: Frontend typecheck + commit**

```bash
cd src && bun run typecheck
```

---

## Task 8: `<HostCard>` + `<HostsPanel>` (empty + populated)

The two main host-management components. Empty state shows the `+ Add host` CTA; populated state lists hosts via `<ConfigSection>` + `<TreeServiceRow>` (existing primitives reused).

**Files:**
- Create: `src/components/settings/hosts/HostCard.tsx`
- Create: `src/components/settings/hosts/HostsPanel.tsx`
- Create: `src/components/settings/hosts/HostsPanel.module.css`
- Test: `src/__tests__/components/settings/hosts/HostsPanel.test.tsx`

- [ ] **Step 1: `<HostCard>`**

One host per card. Uses `<ConfigSection icon={<IconServer/>} title={host.label} subtitle={subtitle} status={aggregateStatus(host)} headerActions={<RefreshBtn />}>`. Inside: one `<TreeServiceRow>` per enabled service. Footer: `[Re-probe]` `[Edit]` `[⋮]` menu (Disable, Delete, View JSON).

- [ ] **Step 2: `<HostsPanel>`**

If `hosts.length === 0`: empty state with two paths:
- `+ Add host` button → calls `onOpenWizard()`
- "Or paste a known URL: [____] [Probe]" — inline quick-add (parses URL, probes against well-known ports, opens wizard step 2).

Else: render `<HostCard>` per host + `+ Add host` at the end.

- [ ] **Step 3: Test + commit**

---

## Task 9: `<AddHostWizard>`

Three steps in one Mantine `<Stepper>`. State is internal to the wizard component; on Done, calls `onComplete(hostId)` which closes the wizard.

**Files:**
- Create: `src/components/settings/hosts/AddHostWizard.tsx`
- Create: `src/components/settings/hosts/AddHostWizard.module.css`
- Test: `src/__tests__/components/settings/hosts/AddHostWizard.test.tsx`

- [ ] **Step 1: Step 1 — Identity**

Fields: Label (text), Hostname (text). Validation: hostname non-empty. Submit goes to Step 2.

- [ ] **Step 2: Step 2 — Probe & Pick**

On entry: call `useProbe().probe(draftHost)`. Display a progress indicator. Once done, render the discovered services as a checkbox list:

```
☑ Ollama       :11434  4 models
☑ Qdrant       :6333   12 collections
☐ Meilisearch  :7700   offline
```

User can also manually add a port + provider via a "+ Custom port" affordance.

Submit: commit the host (with the selected services) via `useHosts().createDraft(...)` then move to Step 3.

NOTE: probe needs to be against the well-known default ports for every registered provider. For Phase D v1, that's just `ollama` (port 11434) and `openai-compat` (port 443). Future providers (qdrant, meilisearch) wait for Phase B+1.

The probe endpoint takes a draft host as input — so build a draft `Host` object with services for every registered provider's default port, send it to `POST /api/hosts/probe`, render the results.

- [ ] **Step 3: Step 3 — Bind (optional)**

For each capability the discovered services can satisfy, show a row with a `<Select>` of compatible options. User binds 0+ capabilities here; the rest can be configured later in the Capabilities tab.

Submit: call `useCapabilities().setBinding(cap, binding)` for each chosen binding. Done.

- [ ] **Step 4: Test + commit**

---

## Task 10: `<CapabilitiesPanel>` + `<CapabilityRow>`

One row per declared capability. Shows status pulse + binding info + model picker.

**Files:**
- Create: `src/components/settings/capabilities/CapabilityRow.tsx`
- Create: `src/components/settings/capabilities/CapabilitiesPanel.tsx`
- Create: `src/components/settings/capabilities/CapabilitiesPanel.module.css`
- Test: `src/__tests__/components/settings/capabilities/CapabilityRow.test.tsx`

- [ ] **Step 1: `<CapabilityRow>`**

```
🟢 Vision · image analysis
   NAS · Ollama · qwen2.5-vl:7b   [▼]
```

Status pulse derived from `useCapabilities()`'s returned `CapabilityInfo`. The `<Select>` is populated by enumerating compatible `(host, provider, resource)` tuples — call `useProbe().probe()` on the bound host to get resources, or use a separate `useHostResources(hostId, providerId, capability)` hook that calls `/api/hosts/:id/resources?capability=X`.

NOTE: a `/api/hosts/:id/resources?capability=...` endpoint hasn't been spec'd. Define it inline as part of `/api/hosts/*`:

```
GET /api/hosts/:id/resources?capability=vision
→ ResourceDescriptor[]
```

Add this to Task 3 if you discover it's needed during implementation, or include it in Task 10's task list.

- [ ] **Step 2: `<CapabilitiesPanel>`**

Top: `9/10 capabilities bound · 8 online · 1 circuit open` summary. Below: one `<CapabilityRow>` per capability (10 rows). Unbound rows collapse to a compact form; expanded on click.

- [ ] **Step 3: Test + commit**

---

## Task 11: Settings rail integration

Add Hosts + Capabilities rail items in the Settings drawer. The existing Agents rail item stays for one release (per spec panel N6) but is marked deprecated.

**Files:**
- Modify: `src/components/layout/SettingsDrawer.tsx` (or wherever rail items are declared)

- [ ] **Step 1: Find the rail config**

Likely an array of `{ label, icon, panel }` entries. Find where `AgentsPanel` is registered.

- [ ] **Step 2: Add Hosts + Capabilities**

Insert two new entries above or below the existing Agents entry. Use `<IconServer>` for Hosts and `<IconBolt>` / `<IconStack>` for Capabilities (judgment).

- [ ] **Step 3: Deprecation badge on Agents**

If practical, show a small "deprecated" chip on the Agents item with tooltip "Replaced by Hosts + Capabilities; will be removed in a future release."

- [ ] **Step 4: Manual smoke test**

Run `bun run dev`, open Settings, verify Hosts/Capabilities rail items are present, click into each, verify they render.

- [ ] **Step 5: Commit**

---

## Task 12: Final regression sweep

Verification only — no commits.

- [ ] **Step 1: Full Phase A+B+C+D test surface**

```bash
cd server && bun test src/__tests__/services/capabilities/ src/__tests__/services/hosts/ src/__tests__/services/providers/ src/__tests__/services/agents/ src/__tests__/services/summarizer/ src/__tests__/bootstrap/ src/__tests__/routes/ src/services/hosts/__tests__/ 2>&1 | tail -10
```

Expected: ~200+ pass / 0 fail.

- [ ] **Step 2: Backend typecheck**

```bash
cd server && bun run typecheck 2>&1 | grep -E "(hosts|capabilities|providers|routes/system/(hosts|capabilities))" | grep -v __tests__
```

Expected: empty.

- [ ] **Step 3: Frontend typecheck**

```bash
cd src && bun run typecheck
```

Expected: at-or-below baseline.

- [ ] **Step 4: Boot path with env vars (auto-enabled)**

```bash
cd server && VISION_OLLAMA_URL=http://localhost:11434 PORT=3098 timeout 5s bun src/index.ts 2>&1 | head -20
```

Expected: `Capabilities subsystem initialized (hosts=2, ...)`, no errors.

- [ ] **Step 5: Hit the new endpoints**

```bash
# Once server is running locally
curl -sS http://localhost:3098/api/hosts | head
curl -sS http://localhost:3098/api/capabilities | head
```

Expected: JSON responses with host + binding state.

- [ ] **Step 6: Manual UI smoke**

Run `bun run dev`, open Settings → Hosts. Verify empty state OR populated state. Click `+ Add host`. Walk through the wizard. Verify a host gets created and the Capabilities tab updates.

- [ ] **Step 7: No commits needed.** If anything fails, fix at the offending task.

---

## Phase D Exit Criteria

When all checks pass, Phase D is complete:

1. `services/hosts/hostProbeService.ts` and `services/hosts/hostHealthMonitor.ts` exist and are tested.
2. `/api/hosts/*` and `/api/capabilities/*` routes work end-to-end.
3. SSE `host-health` and `circuit-state` channels emit on transitions.
4. The Settings drawer has Hosts + Capabilities rail items.
5. The Add Host wizard probes a draft, lets the user select services, and creates the host.
6. The Capabilities tab shows per-capability binding state with a picker.
7. `useHostHealth` replaces `useMelmboxStatus` everywhere.
8. Phase A+B+C+D targeted test suite is green.

Phase E (legacy `network-hosts.json` migration + grep guard) and Phase F (delete all `MELMBOX_HOST` references) become useful after this phase, when operators are actually using the UI to configure hosts.
