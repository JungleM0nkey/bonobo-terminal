/**
 * /api/onboarding/recommend-bindings route tests (Task 7).
 *
 * Mirrors the hosts.test.ts + capabilities.test.ts pattern: builds an
 * in-memory capabilities runtime, installs it via
 * `_setCapabilitiesRuntimeForTesting`, mounts `onboardingRoutes` on a fresh
 * Hono app, and drives requests through `app.request()`.
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EventEmitter } from "node:events";
import { Hono } from "hono";

import {
  createOnboardingStore,
  _setOnboardingStoreForTesting,
} from "../../services/onboarding/onboardingStore.js";

import { onboardingRoutes } from "../../routes/system/onboarding.js";
import {
  _setCapabilitiesRuntimeForTesting,
  type CapabilitiesRuntime,
} from "../../bootstrap/initCapabilities.js";
import { createResolver } from "../../services/capabilities/resolver.js";
import { createBreaker } from "../../services/capabilities/breaker.js";
import { createHostStore } from "../../services/hosts/hostStore.js";
import { createBindingHistory } from "../../services/hosts/bindingHistory.js";
import { createBindingStore } from "../../services/hosts/bindingStore.js";
import {
  getProvider,
  registerProvider,
  _resetProvidersForTesting,
} from "../../services/providers/registry.js";
import type { CapabilityProvider } from "../../services/providers/types.js";

function fakeProvider(id: string, offers: string[]): CapabilityProvider {
  return {
    id,
    label: id,
    defaultPort: 11434,
    offers: offers as CapabilityProvider["offers"],
    meta: {},
    probe: async () => ({ ok: true, latencyMs: 1 }),
    listResources: async () => [],
    client: () => ({}) as never,
  };
}

let tmpDir: string;
let app: Hono;
let runtime: CapabilitiesRuntime;

function freshFs() {
  return {
    hostsPath: join(tmpDir, "hosts.json"),
    bindingsPath: join(tmpDir, "bindings.json"),
    historyPath: join(tmpDir, "history.json"),
  };
}

function buildRuntime(): CapabilitiesRuntime {
  const fs = freshFs();
  const hosts = createHostStore(fs.hostsPath);
  const bindings = createBindingStore({
    bindingsPath: fs.bindingsPath,
    history: createBindingHistory(fs.historyPath),
  });
  const breaker = createBreaker({ now: () => 0 });
  const resolver = createResolver({ hosts, bindings, breaker });
  return {
    resolver,
    hosts,
    bindings,
    hostHealthEmitter: new EventEmitter(),
    circuitStateEmitter: new EventEmitter(),
    monitor: null,
  };
}

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), "onboarding-route-"));
  app = new Hono();
  app.route("/api", onboardingRoutes);
  runtime = buildRuntime();
  _setCapabilitiesRuntimeForTesting(runtime);
  _resetProvidersForTesting();
  registerProvider(fakeProvider("ollama", ["chat", "embeddings"]));
});

afterEach(() => {
  _setCapabilitiesRuntimeForTesting(null);
  _resetProvidersForTesting();
  rmSync(tmpDir, { recursive: true, force: true });
});

describe("POST /api/onboarding/recommend-bindings", () => {
  it("returns suggestions for an existing host", async () => {
    runtime.hosts.upsert({
      id: "h-test",
      label: "Test",
      hostname: "localhost",
      createdAt: new Date().toISOString(),
      services: [{ providerId: "ollama", port: 11434, enabled: true, auth: null }],
    });

    const res = await app.request("/api/onboarding/recommend-bindings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hostId: "h-test" }),
    });

    expect(res.status).toBe(200);
    const data = (await res.json()) as { data: Array<{ capability: string }> };
    expect(Array.isArray(data.data)).toBe(true);
    const caps = data.data.map((s) => s.capability);
    expect(caps).toContain("embed");
  });

  it("returns 404 for unknown hostId", async () => {
    const res = await app.request("/api/onboarding/recommend-bindings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hostId: "h-nope" }),
    });
    expect(res.status).toBe(404);
  });

  it("returns 400 for missing hostId", async () => {
    const res = await app.request("/api/onboarding/recommend-bindings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
  });

  it("returns 503 when runtime is not initialized", async () => {
    _setCapabilitiesRuntimeForTesting(null);
    const res = await app.request("/api/onboarding/recommend-bindings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hostId: "h-test" }),
    });
    expect(res.status).toBe(503);
  });
});

describe("POST /api/onboarding/model-gaps", () => {
  it("returns gaps for all bindings when hostId omitted", async () => {
    const res = await app.request("/api/onboarding/model-gaps", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as { data: Array<{ status: string }> };
    expect(Array.isArray(data.data)).toBe(true);
  });

  it("filters when hostId provided", async () => {
    const res = await app.request("/api/onboarding/model-gaps", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ hostId: "h-test" }),
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as { data: Array<{ hostId: string }> };
    for (const g of data.data) expect(g.hostId).toBe("h-test");
  });
});

describe("/api/onboarding/dismiss + /state", () => {
  let storeTmpDir: string;

  beforeEach(() => {
    storeTmpDir = mkdtempSync(join(tmpdir(), "ob-route-"));
    _setOnboardingStoreForTesting(
      createOnboardingStore(join(storeTmpDir, "state.json")),
    );
  });

  afterEach(() => {
    _setOnboardingStoreForTesting(null);
    rmSync(storeTmpDir, { recursive: true, force: true });
  });

  it("POST dismiss true → GET state shows ISO timestamp", async () => {
    const set = await app.request("/api/onboarding/dismiss", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ dismissed: true }),
    });
    expect(set.status).toBe(200);

    const get = await app.request("/api/onboarding/state");
    expect(get.status).toBe(200);
    const data = (await get.json()) as { data: { dismissedAt: string | null } };
    expect(data.data.dismissedAt).toMatch(/T.*Z$/);
  });

  it("POST dismiss false → GET state shows null", async () => {
    await app.request("/api/onboarding/dismiss", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ dismissed: false }),
    });
    const get = await app.request("/api/onboarding/state");
    const data = (await get.json()) as { data: { dismissedAt: string | null } };
    expect(data.data.dismissedAt).toBeNull();
  });

  it("POST dismiss invalid body → 400", async () => {
    const res = await app.request("/api/onboarding/dismiss", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ dismissed: "yes" }),
    });
    expect(res.status).toBe(400);
  });
});
