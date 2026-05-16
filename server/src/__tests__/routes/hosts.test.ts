/**
 * /api/hosts route tests (Phase D PD-3 — CRUD + probe).
 *
 * Mirrors the agents.test.ts pattern: builds an in-memory capabilities
 * runtime, installs it via `_setCapabilitiesRuntimeForTesting`, mounts
 * `hostRoutes` on a fresh Hono app, and drives requests through
 * `app.request()`. The probe test runs the real `ollamaProvider` against
 * a localhost Bun fixture server so we exercise the real probe pipeline
 * without touching network.
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EventEmitter } from "node:events";
import { Hono } from "hono";

import { hostRoutes } from "../../routes/system/hosts.js";
import {
  _setCapabilitiesRuntimeForTesting,
  type CapabilitiesRuntime,
} from "../../bootstrap/initCapabilities.js";
import { createResolver } from "../../services/capabilities/resolver.js";
import { createBreaker } from "../../services/capabilities/breaker.js";
import { createHostStore } from "../../services/hosts/hostStore.js";
import { createBindingHistory } from "../../services/hosts/bindingHistory.js";
import { createBindingStore } from "../../services/hosts/bindingStore.js";
import { getProvider, registerProvider } from "../../services/providers/registry.js";
import { ollamaProvider } from "../../services/providers/ollama/provider.js";

// Ensure ollamaProvider is registered for the probe test. Other test files
// may have already registered it (or reset the registry) — guard against
// duplicate registration which throws.
if (!getProvider("ollama")) {
  registerProvider(ollamaProvider);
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

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), "hosts-route-"));
  app = new Hono();
  app.route("/api", hostRoutes);
  runtime = buildRuntime();
  _setCapabilitiesRuntimeForTesting(runtime);
});

afterEach(() => {
  _setCapabilitiesRuntimeForTesting(null);
  rmSync(tmpDir, { recursive: true, force: true });
});

describe("GET /api/hosts", () => {
  it("returns 503 when the capabilities subsystem is not initialized", async () => {
    _setCapabilitiesRuntimeForTesting(null);
    const res = await app.request("/api/hosts");
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: string };
    expect(body.error).toMatch(/not initialized/);
  });

  it("returns an empty list initially", async () => {
    const res = await app.request("/api/hosts");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ hosts: [] });
  });

  it("returns hosts that were upserted", async () => {
    runtime.hosts.upsert({
      id: "h1",
      label: "fixture",
      hostname: "localhost",
      createdAt: "1",
      services: [],
    });
    const res = await app.request("/api/hosts");
    const body = (await res.json()) as { hosts: Array<{ id: string; label: string }> };
    expect(body.hosts).toHaveLength(1);
    expect(body.hosts[0]!.id).toBe("h1");
    expect(body.hosts[0]!.label).toBe("fixture");
  });
});

describe("POST /api/hosts", () => {
  it("creates a host with a server-assigned id", async () => {
    const res = await app.request("/api/hosts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        label: "melmbox",
        hostname: "192.168.30.50",
        services: [{ providerId: "ollama", port: 11434 }],
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { host: { id: string; label: string; services: Array<{ providerId: string; port: number; enabled: boolean; auth: unknown }> } };
    expect(body.host.id).toMatch(/^host_/);
    expect(body.host.label).toBe("melmbox");
    expect(body.host.services).toHaveLength(1);
    expect(body.host.services[0]).toMatchObject({
      providerId: "ollama",
      port: 11434,
      enabled: true,
      auth: null,
    });

    // Subsequent GET returns it.
    const list = await app.request("/api/hosts");
    const listBody = (await list.json()) as { hosts: Array<{ id: string }> };
    expect(listBody.hosts.map((h) => h.id)).toContain(body.host.id);
  });

  it("defaults services to [] when omitted", async () => {
    const res = await app.request("/api/hosts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ label: "no-services", hostname: "example.com" }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { host: { services: unknown[] } };
    expect(body.host.services).toEqual([]);
  });

  it("returns 400 when label is missing", async () => {
    const res = await app.request("/api/hosts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hostname: "x" }),
    });
    expect(res.status).toBe(400);
    expect((await res.json()) as { error: string }).toMatchObject({
      error: expect.stringContaining("label"),
    });
  });

  it("returns 400 when hostname is missing", async () => {
    const res = await app.request("/api/hosts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ label: "x" }),
    });
    expect(res.status).toBe(400);
  });

  it("returns 400 when services is not a valid array", async () => {
    const res = await app.request("/api/hosts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        label: "x",
        hostname: "y",
        services: [{ providerId: "ollama" /* missing port */ }],
      }),
    });
    expect(res.status).toBe(400);
  });

  it("returns 503 when runtime is not initialized", async () => {
    _setCapabilitiesRuntimeForTesting(null);
    const res = await app.request("/api/hosts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ label: "x", hostname: "y" }),
    });
    expect(res.status).toBe(503);
  });
});

describe("POST /api/hosts/probe", () => {
  it("returns ProbeResult[] for a draft host without persisting it", async () => {
    const fixture = Bun.serve({
      port: 0,
      fetch(req) {
        const url = new URL(req.url);
        if (req.method === "GET" && url.pathname === "/api/tags") {
          return Response.json({ models: [{ name: "alpha:1b", size: 100 }] });
        }
        return new Response("not found", { status: 404 });
      },
    });
    try {
      const res = await app.request("/api/hosts/probe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          host: {
            id: "draft",
            label: "draft",
            hostname: "localhost",
            createdAt: "1",
            services: [{ providerId: "ollama", port: fixture.port ?? 0 }],
          },
        }),
      });
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        results: Array<{ providerId: string; port: number; result: { ok: true } | null; error?: string }>;
      };
      expect(body.results).toHaveLength(1);
      expect(body.results[0]!.providerId).toBe("ollama");
      expect(body.results[0]!.port).toBe(fixture.port ?? 0);
      expect(body.results[0]!.result?.ok).toBe(true);

      // Probe did NOT persist the draft.
      const list = await app.request("/api/hosts");
      const listBody = (await list.json()) as { hosts: unknown[] };
      expect(listBody.hosts).toEqual([]);
    } finally {
      fixture.stop();
    }
  });

  it("returns 400 when body lacks a host", async () => {
    const res = await app.request("/api/hosts/probe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
  });

  it("returns 400 when host has no hostname", async () => {
    const res = await app.request("/api/hosts/probe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ host: { services: [] } }),
    });
    expect(res.status).toBe(400);
  });

  it("returns 503 when runtime is not initialized", async () => {
    _setCapabilitiesRuntimeForTesting(null);
    const res = await app.request("/api/hosts/probe", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ host: { hostname: "localhost", services: [] } }),
    });
    expect(res.status).toBe(503);
  });
});

describe("PATCH /api/hosts/:id", () => {
  it("updates the label on an existing host", async () => {
    runtime.hosts.upsert({
      id: "h1",
      label: "old-label",
      hostname: "localhost",
      createdAt: "1",
      services: [],
    });
    const res = await app.request("/api/hosts/h1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ label: "new-label" }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { host: { label: string } };
    expect(body.host.label).toBe("new-label");
    // Persisted in the store.
    expect(runtime.hosts.get("h1")?.label).toBe("new-label");
  });

  it("updates the services array on an existing host", async () => {
    runtime.hosts.upsert({
      id: "h1",
      label: "x",
      hostname: "localhost",
      createdAt: "1",
      services: [{ providerId: "ollama", port: 11434, enabled: true, auth: null }],
    });
    const res = await app.request("/api/hosts/h1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        services: [{ providerId: "openai-compat", port: 8080, enabled: false }],
      }),
    });
    expect(res.status).toBe(200);
    const updated = runtime.hosts.get("h1");
    expect(updated?.services).toHaveLength(1);
    expect(updated?.services[0]).toMatchObject({
      providerId: "openai-compat",
      port: 8080,
      enabled: false,
      auth: null,
    });
  });

  it("returns 404 for an unknown host id", async () => {
    const res = await app.request("/api/hosts/bogus", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ label: "x" }),
    });
    expect(res.status).toBe(404);
  });

  it("returns 503 when runtime is not initialized", async () => {
    _setCapabilitiesRuntimeForTesting(null);
    const res = await app.request("/api/hosts/h1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ label: "x" }),
    });
    expect(res.status).toBe(503);
  });
});

describe("POST /api/hosts/probe-all", () => {
  it("probes every registered provider in parallel and returns results for both", async () => {
    // Seed a fake "fast" provider that resolves immediately.
    registerProvider({
      id: "fake-ok",
      label: "fake-ok",
      defaultPort: 9001,
      offers: ["chat"] as import("../../services/providers/types.js").CapabilityProvider["offers"],
      meta: {},
      async probe() {
        return { ok: true, latencyMs: 1 };
      },
      listResources: async () => [],
      client: () => ({}) as never,
    });
    // A provider that fails its probe (error path).
    registerProvider({
      id: "fake-err",
      label: "fake-err",
      defaultPort: 9002,
      offers: ["chat"] as import("../../services/providers/types.js").CapabilityProvider["offers"],
      meta: {},
      async probe() {
        throw new Error("connection refused");
      },
      listResources: async () => [],
      client: () => ({}) as never,
    });

    const res = await app.request("/api/hosts/probe-all", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hostname: "localhost" }),
    });
    expect(res.status).toBe(200);
    const data = (await res.json()) as {
      results: Array<{ providerId: string; port: number }>;
    };
    // We registered fake-ok, fake-err, AND ollama (registered in the outer
    // beforeEach guard). Probe-all fans across ALL registered providers.
    const ids = data.results.map((r) => r.providerId).sort();
    expect(ids).toContain("fake-ok");
    expect(ids).toContain("fake-err");
  });

  it("returns 400 on missing hostname", async () => {
    const res = await app.request("/api/hosts/probe-all", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
  });

  it("returns 400 on empty hostname", async () => {
    const res = await app.request("/api/hosts/probe-all", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hostname: "" }),
    });
    expect(res.status).toBe(400);
  });

  it("returns 503 when runtime is not initialized", async () => {
    _setCapabilitiesRuntimeForTesting(null);
    const res = await app.request("/api/hosts/probe-all", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ hostname: "localhost" }),
    });
    expect(res.status).toBe(503);
  });
});

describe("DELETE /api/hosts/:id", () => {
  it("returns 404 for an unknown host id", async () => {
    const res = await app.request("/api/hosts/bogus", { method: "DELETE" });
    expect(res.status).toBe(404);
  });

  it("removes the host and returns an empty unboundCapabilities list when no bindings reference it", async () => {
    runtime.hosts.upsert({
      id: "h1",
      label: "x",
      hostname: "localhost",
      createdAt: "1",
      services: [],
    });
    const res = await app.request("/api/hosts/h1", { method: "DELETE" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      deletedHostId: string;
      unboundCapabilities: string[];
    };
    expect(body).toEqual({ deletedHostId: "h1", unboundCapabilities: [] });
    expect(runtime.hosts.get("h1")).toBeUndefined();
  });

  it("cascades unbinds and returns the affected capability ids", async () => {
    runtime.hosts.upsert({
      id: "h1",
      label: "x",
      hostname: "localhost",
      createdAt: "1",
      services: [{ providerId: "ollama", port: 11434, enabled: true, auth: null }],
    });
    runtime.bindings.set("vision", {
      hostId: "h1",
      providerId: "ollama",
      model: "qwen2-vl:7b",
    });
    runtime.bindings.set("summarize", {
      hostId: "h1",
      providerId: "ollama",
      model: "qwen3:8b",
    });
    // A binding on a *different* host stays intact.
    runtime.hosts.upsert({
      id: "h2",
      label: "y",
      hostname: "other",
      createdAt: "2",
      services: [],
    });
    runtime.bindings.set("embed", {
      hostId: "h2",
      providerId: "ollama",
      model: "pplx-embed",
    });

    const res = await app.request("/api/hosts/h1", { method: "DELETE" });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      deletedHostId: string;
      unboundCapabilities: string[];
    };
    expect(body.deletedHostId).toBe("h1");
    expect(body.unboundCapabilities.sort()).toEqual(["summarize", "vision"]);

    expect(runtime.hosts.get("h1")).toBeUndefined();
    expect(runtime.bindings.get("vision")).toBeUndefined();
    expect(runtime.bindings.get("summarize")).toBeUndefined();
    // Unrelated binding survives.
    expect(runtime.bindings.get("embed")).toEqual({
      hostId: "h2",
      providerId: "ollama",
      model: "pplx-embed",
    });
  });

  it("returns 503 when runtime is not initialized", async () => {
    _setCapabilitiesRuntimeForTesting(null);
    const res = await app.request("/api/hosts/h1", { method: "DELETE" });
    expect(res.status).toBe(503);
  });
});
