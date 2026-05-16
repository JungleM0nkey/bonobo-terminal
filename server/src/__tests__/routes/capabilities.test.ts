/**
 * /api/capabilities route tests (Phase D PD-4 — list / bind / unbind).
 *
 * Mirrors the hosts.test.ts pattern: builds an in-memory capabilities
 * runtime, installs it via `_setCapabilitiesRuntimeForTesting`, mounts
 * `capabilityRoutes` on a fresh Hono app, and drives requests through
 * `app.request()`. Registers the real `ollamaProvider` so the
 * compatibility check has a known "compatible" provider, plus a
 * test-only `chat-only` provider whose offers exclude `vision-input`
 * to exercise the incompatibility path.
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EventEmitter } from "node:events";
import { Hono } from "hono";

import { capabilityRoutes } from "../../routes/system/capabilities.js";
import {
  _setCapabilitiesRuntimeForTesting,
  type CapabilitiesRuntime,
} from "../../bootstrap/initCapabilities.js";
import { createResolver } from "../../services/capabilities/resolver.js";
import { createBreaker } from "../../services/capabilities/breaker.js";
import { createHostStore } from "../../services/hosts/hostStore.js";
import { createBindingHistory } from "../../services/hosts/bindingHistory.js";
import { createBindingStore } from "../../services/hosts/bindingStore.js";
import { CAPABILITIES } from "../../services/capabilities/registry.js";
import {
  getProvider,
  registerProvider,
} from "../../services/providers/registry.js";
import { ollamaProvider } from "../../services/providers/ollama/provider.js";
import type { CapabilityProvider } from "../../services/providers/types.js";

// Ensure ollamaProvider is registered. Guard against duplicate registration
// since other test files share the module-level registry.
if (!getProvider("ollama")) {
  registerProvider(ollamaProvider);
}

// A deliberately under-powered provider for the incompatibility test:
// it only offers `chat`, so binding it to capability "vision" (which
// requires chat + vision-input) must be rejected with 400.
const chatOnlyProvider: CapabilityProvider = {
  id: "chat-only-test",
  label: "Chat-only (test fixture)",
  defaultPort: 9999,
  offers: ["chat"],
  meta: {},
  probe: async () => ({ ok: true, latencyMs: 0 }),
  listResources: async () => [],
  client() {
    throw new Error("chat-only-test provider has no client implementations");
  },
};
if (!getProvider("chat-only-test")) {
  registerProvider(chatOnlyProvider);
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
    resolver, hosts, bindings,
    hostHealthEmitter: new EventEmitter(),
    circuitStateEmitter: new EventEmitter(),
    monitor: null,
  };
}

function seedHost(id = "h1") {
  runtime.hosts.upsert({
    id,
    label: "fixture",
    hostname: "localhost",
    createdAt: "1",
    services: [{ providerId: "ollama", port: 11434, enabled: true, auth: null }],
  });
}

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), "capabilities-route-"));
  app = new Hono();
  app.route("/api", capabilityRoutes);
  runtime = buildRuntime();
  _setCapabilitiesRuntimeForTesting(runtime);
});

afterEach(() => {
  _setCapabilitiesRuntimeForTesting(null);
  rmSync(tmpDir, { recursive: true, force: true });
});

describe("GET /api/capabilities/registry", () => {
  it("returns capability + provider metadata with iconKey + description", async () => {
    const res = await app.request("/api/capabilities/registry");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      capabilities: Array<{
        id: string;
        label: string;
        description: string;
        iconKey: string;
        optional: boolean;
      }>;
      providers: Array<{ id: string; label: string; iconKey?: string }>;
    };
    expect(body.capabilities).toHaveLength(CAPABILITIES.length);
    for (const cap of body.capabilities) {
      expect(cap.label.length).toBeGreaterThan(0);
      expect(cap.description.length).toBeGreaterThan(0);
      expect(cap.iconKey.length).toBeGreaterThan(0);
    }
    const ollama = body.providers.find((p) => p.id === "ollama");
    expect(ollama).toBeDefined();
    expect(ollama!.iconKey).toBe("ollama");
  });

  it("does not depend on the capabilities runtime being initialised", async () => {
    _setCapabilitiesRuntimeForTesting(null);
    const res = await app.request("/api/capabilities/registry");
    expect(res.status).toBe(200);
  });
});

describe("GET /api/capabilities", () => {
  it("returns one entry per capability in the registry, all unbound initially", async () => {
    const res = await app.request("/api/capabilities");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      capabilities: Array<{ capability: string; bound: boolean; status: string }>;
    };
    expect(body.capabilities).toHaveLength(CAPABILITIES.length);
    for (const entry of body.capabilities) {
      expect(entry.bound).toBe(false);
      expect(entry.status).toBe("unbound");
    }
    // Spot-check that all known capability ids surface.
    const ids = body.capabilities.map((c) => c.capability).sort();
    expect(ids).toEqual(CAPABILITIES.map((c) => c.id).sort());
  });

  it("reflects a bound capability after PUT with bound:true and the model", async () => {
    seedHost();
    const put = await app.request("/api/capabilities/summarize/binding", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        hostId: "h1",
        providerId: "ollama",
        model: "qwen3:8b",
      }),
    });
    expect(put.status).toBe(200);

    const res = await app.request("/api/capabilities");
    const body = (await res.json()) as {
      capabilities: Array<{ capability: string; bound: boolean; model?: string; hostId?: string; providerId?: string }>;
    };
    const summarize = body.capabilities.find((c) => c.capability === "summarize");
    expect(summarize).toBeDefined();
    expect(summarize!.bound).toBe(true);
    expect(summarize!.model).toBe("qwen3:8b");
    expect(summarize!.hostId).toBe("h1");
    expect(summarize!.providerId).toBe("ollama");
  });

  it("returns 503 when the capabilities subsystem is not initialized", async () => {
    _setCapabilitiesRuntimeForTesting(null);
    const res = await app.request("/api/capabilities");
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: string };
    expect(body.error).toMatch(/not initialized/);
  });
});

describe("PUT /api/capabilities/:id/binding", () => {
  it("accepts a valid binding and persists it via bindingStore", async () => {
    seedHost();
    const res = await app.request("/api/capabilities/vision/binding", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        hostId: "h1",
        providerId: "ollama",
        model: "qwen2-vl:7b",
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      binding: { hostId: string; providerId: string; model?: string };
      capability: string;
    };
    expect(body.capability).toBe("vision");
    expect(body.binding).toMatchObject({
      hostId: "h1",
      providerId: "ollama",
      model: "qwen2-vl:7b",
    });
    // Store reflects the write.
    expect(runtime.bindings.get("vision")).toMatchObject({
      hostId: "h1",
      providerId: "ollama",
      model: "qwen2-vl:7b",
    });
  });

  it("returns 400 when hostId is missing", async () => {
    seedHost();
    const res = await app.request("/api/capabilities/summarize/binding", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ providerId: "ollama" }),
    });
    expect(res.status).toBe(400);
    expect((await res.json()) as { error: string }).toMatchObject({
      error: expect.stringContaining("hostId"),
    });
  });

  it("returns 400 'host not found' for a non-existent hostId", async () => {
    const res = await app.request("/api/capabilities/summarize/binding", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hostId: "missing", providerId: "ollama" }),
    });
    expect(res.status).toBe(400);
    expect((await res.json()) as { error: string }).toMatchObject({
      error: "host not found",
    });
  });

  it("returns 400 'provider not registered' for an unknown providerId", async () => {
    seedHost();
    const res = await app.request("/api/capabilities/summarize/binding", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hostId: "h1", providerId: "not-a-provider" }),
    });
    expect(res.status).toBe(400);
    expect((await res.json()) as { error: string }).toMatchObject({
      error: "provider not registered",
    });
  });

  it("returns 400 when provider offers do not cover capability requires", async () => {
    seedHost();
    // chat-only-test provider only offers ["chat"]; "vision" requires
    // ["chat","vision-input"]. The missing offer must be listed.
    const res = await app.request("/api/capabilities/vision/binding", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        hostId: "h1",
        providerId: "chat-only-test",
      }),
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toMatch(/incompatible/);
    expect(body.error).toMatch(/vision-input/);
    // No binding persisted on failure.
    expect(runtime.bindings.get("vision")).toBeUndefined();
  });

  it("returns 404 for an unknown capability id", async () => {
    seedHost();
    const res = await app.request("/api/capabilities/not-a-capability/binding", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hostId: "h1", providerId: "ollama" }),
    });
    expect(res.status).toBe(404);
    expect((await res.json()) as { error: string }).toMatchObject({
      error: "unknown capability",
    });
  });
});

describe("DELETE /api/capabilities/:id/binding", () => {
  it("clears an existing binding and returns 200", async () => {
    seedHost();
    runtime.bindings.set("summarize", {
      hostId: "h1",
      providerId: "ollama",
      model: "qwen3:8b",
    });
    expect(runtime.bindings.get("summarize")).toBeDefined();

    const res = await app.request("/api/capabilities/summarize/binding", {
      method: "DELETE",
    });
    expect(res.status).toBe(200);
    expect((await res.json()) as { capability: string }).toEqual({
      capability: "summarize",
    });
    expect(runtime.bindings.get("summarize")).toBeUndefined();
  });

  it("is idempotent — returns 200 when the capability is already unbound", async () => {
    const res = await app.request("/api/capabilities/summarize/binding", {
      method: "DELETE",
    });
    expect(res.status).toBe(200);
    expect((await res.json()) as { capability: string }).toEqual({
      capability: "summarize",
    });
  });
});
