/**
 * /api/agents route tests (Phase C shape adapter).
 *
 * Boots an in-memory capabilities runtime and installs it via
 * `_setCapabilitiesRuntimeForTesting`, then exercises the route handlers
 * directly through Hono's `app.request()`. No auth middleware is wired —
 * we're testing the adapter logic, not the broader app pipeline.
 */
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EventEmitter } from "node:events";
import { Hono } from "hono";

import { agentRoutes } from "../../routes/models/agents/agents.js";
import {
  _setCapabilitiesRuntimeForTesting,
  type CapabilitiesRuntime,
} from "../../bootstrap/initCapabilities.js";
import { createResolver } from "../../services/capabilities/resolver.js";
import { createBreaker } from "../../services/capabilities/breaker.js";
import { createHostStore } from "../../services/hosts/hostStore.js";
import { createBindingHistory } from "../../services/hosts/bindingHistory.js";
import { createBindingStore } from "../../services/hosts/bindingStore.js";
// NOTE: this route only uses `resolver.describeBinding`, `bindings.get/set`,
// and `hosts.get`. None of those touch the provider registry, so we
// deliberately do NOT call `registerProvider` here — leaving the registry
// untouched prevents cross-suite contamination when bun-test runs files
// in reverse-CLI order and the bootstrap suite later does the first real
// `await import("services/providers/index.js")`.

let tmpDir: string;
let app: Hono;
let runtime: CapabilitiesRuntime | null;

function buildRuntime(opts: {
  hostsPath: string;
  bindingsPath: string;
  historyPath: string;
  ollamaPort?: number;
}): CapabilitiesRuntime {
  const hosts = createHostStore(opts.hostsPath);
  hosts.upsert({
    id: "h1",
    label: "fixture",
    hostname: "localhost",
    createdAt: "1",
    services: [
      {
        providerId: "ollama",
        port: opts.ollamaPort ?? 11434,
        enabled: true,
        auth: null,
      },
    ],
  });
  const bindings = createBindingStore({
    bindingsPath: opts.bindingsPath,
    history: createBindingHistory(opts.historyPath),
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

function freshFs(): { hostsPath: string; bindingsPath: string; historyPath: string } {
  return {
    hostsPath: join(tmpDir, "hosts.json"),
    bindingsPath: join(tmpDir, "bindings.json"),
    historyPath: join(tmpDir, "history.json"),
  };
}

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), "agents-route-"));
  app = new Hono();
  app.route("/api", agentRoutes);
  runtime = null;
});

afterEach(() => {
  _setCapabilitiesRuntimeForTesting(null);
  rmSync(tmpDir, { recursive: true, force: true });
});

describe("GET /api/agents", () => {
  it("returns empty agents when the capabilities subsystem is not initialized", async () => {
    _setCapabilitiesRuntimeForTesting(null);
    const res = await app.request("/api/agents");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { agents: unknown[] };
    expect(body.agents).toEqual([]);
  });

  it("renders the legacy shape with five agents when runtime exists but has no bindings", async () => {
    runtime = buildRuntime(freshFs());
    _setCapabilitiesRuntimeForTesting(runtime);

    const res = await app.request("/api/agents");
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      agents: Array<{
        id: string;
        name: string;
        model: string;
        defaultModel: string;
        host: string;
        hostLabel: string;
        status: string;
        envVar: string;
        changed: boolean;
      }>;
    };
    expect(body.agents).toHaveLength(5);
    const ids = body.agents.map((a) => a.id);
    expect(ids).toEqual([
      "vision",
      "research-agent",
      "local-summarizer",
      "remote-summarizer",
      "embeddings",
    ]);
    // Unbound → falls back to defaults, host is empty, status offline.
    const vision = body.agents.find((a) => a.id === "vision")!;
    expect(vision.model).toBe("gemma3:4b");
    expect(vision.host).toBe("");
    expect(vision.hostLabel).toBe("(unbound)");
    expect(vision.status).toBe("offline");
    expect(vision.changed).toBe(false);
    expect(vision.envVar).toBe("VISION_MODEL");
  });

  it("reports the bound model and synthetic host_<id> for bound capabilities", async () => {
    runtime = buildRuntime(freshFs());
    runtime.bindings.set("vision", {
      hostId: "h1",
      providerId: "ollama",
      model: "qwen2-vl:7b",
    });
    _setCapabilitiesRuntimeForTesting(runtime);

    const res = await app.request("/api/agents");
    const body = (await res.json()) as { agents: Array<{ id: string; model: string; host: string; hostLabel: string; changed: boolean }> };
    const vision = body.agents.find((a) => a.id === "vision")!;
    expect(vision.model).toBe("qwen2-vl:7b");
    expect(vision.host).toBe("host_h1");
    expect(vision.hostLabel).toBe("fixture");
    expect(vision.changed).toBe(true); // diverges from defaultModel
  });

  it("does NOT mark `changed` when bound model equals defaultModel", async () => {
    runtime = buildRuntime(freshFs());
    runtime.bindings.set("vision", {
      hostId: "h1",
      providerId: "ollama",
      model: "gemma3:4b", // matches defaultModel
    });
    _setCapabilitiesRuntimeForTesting(runtime);

    const res = await app.request("/api/agents");
    const body = (await res.json()) as { agents: Array<{ id: string; changed: boolean }> };
    expect(body.agents.find((a) => a.id === "vision")!.changed).toBe(false);
  });
});

describe("GET /api/agents/ollama-models", () => {
  it("returns empty when host param is missing", async () => {
    runtime = buildRuntime(freshFs());
    _setCapabilitiesRuntimeForTesting(runtime);
    const res = await app.request("/api/agents/ollama-models");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ models: [] });
  });

  it("returns empty when the runtime is not initialized", async () => {
    _setCapabilitiesRuntimeForTesting(null);
    const res = await app.request("/api/agents/ollama-models?host=host_h1");
    expect(await res.json()).toEqual({ models: [] });
  });

  it("returns empty when the host id is unknown", async () => {
    runtime = buildRuntime(freshFs());
    _setCapabilitiesRuntimeForTesting(runtime);
    const res = await app.request("/api/agents/ollama-models?host=host_does-not-exist");
    expect(await res.json()).toEqual({ models: [] });
  });

  it("hits /api/tags on the resolved host URL and returns sorted models", async () => {
    const fixture = Bun.serve({
      port: 0,
      fetch(req) {
        const url = new URL(req.url);
        if (req.method === "GET" && url.pathname === "/api/tags") {
          return Response.json({
            models: [
              { name: "zeta:7b", size: 200 },
              { name: "alpha:1b", size: 100 },
            ],
          });
        }
        return new Response("not found", { status: 404 });
      },
    });
    try {
      runtime = buildRuntime({ ...freshFs(), ollamaPort: fixture.port });
      _setCapabilitiesRuntimeForTesting(runtime);

      const res = await app.request("/api/agents/ollama-models?host=host_h1");
      expect(res.status).toBe(200);
      const body = (await res.json()) as { models: Array<{ name: string; size: number }> };
      expect(body.models).toEqual([
        { name: "alpha:1b", size: 100 },
        { name: "zeta:7b", size: 200 },
      ]);
    } finally {
      fixture.stop();
    }
  });
});

describe("PUT /api/agents/:id", () => {
  it("returns 404 for an unknown agent id", async () => {
    runtime = buildRuntime(freshFs());
    _setCapabilitiesRuntimeForTesting(runtime);

    const res = await app.request("/api/agents/bogus", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: "x" }),
    });
    expect(res.status).toBe(404);
  });

  it("returns 503 when the runtime is not initialized", async () => {
    _setCapabilitiesRuntimeForTesting(null);
    const res = await app.request("/api/agents/vision", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: "x" }),
    });
    expect(res.status).toBe(503);
  });

  it("returns 501 when the capability has no binding to update", async () => {
    runtime = buildRuntime(freshFs());
    _setCapabilitiesRuntimeForTesting(runtime);

    const res = await app.request("/api/agents/vision", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: "new-model" }),
    });
    expect(res.status).toBe(501);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain("Phase D");
  });

  it("updates only the model field on an existing binding", async () => {
    runtime = buildRuntime(freshFs());
    runtime.bindings.set("vision", {
      hostId: "h1",
      providerId: "ollama",
      model: "old-model",
    });
    _setCapabilitiesRuntimeForTesting(runtime);

    const res = await app.request("/api/agents/vision", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: "new-model" }),
    });
    expect(res.status).toBe(200);
    const updated = runtime.bindings.get("vision");
    expect(updated).toEqual({
      hostId: "h1",
      providerId: "ollama",
      model: "new-model",
    });
  });
});

describe("DELETE /api/agents/:id", () => {
  it("returns 404 for an unknown agent id", async () => {
    runtime = buildRuntime(freshFs());
    _setCapabilitiesRuntimeForTesting(runtime);
    const res = await app.request("/api/agents/bogus", { method: "DELETE" });
    expect(res.status).toBe(404);
  });

  it("is a no-op (200) when the capability has no binding", async () => {
    runtime = buildRuntime(freshFs());
    _setCapabilitiesRuntimeForTesting(runtime);
    const res = await app.request("/api/agents/vision", { method: "DELETE" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("drops only the `model` field on an existing binding", async () => {
    runtime = buildRuntime(freshFs());
    runtime.bindings.set("vision", {
      hostId: "h1",
      providerId: "ollama",
      model: "custom-model",
    });
    _setCapabilitiesRuntimeForTesting(runtime);

    const res = await app.request("/api/agents/vision", { method: "DELETE" });
    expect(res.status).toBe(200);
    const updated = runtime.bindings.get("vision");
    expect(updated).toEqual({ hostId: "h1", providerId: "ollama" });
  });
});
