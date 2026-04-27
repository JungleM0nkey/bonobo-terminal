/**
 * Tests for the llama API routes.
 *
 * Uses bun:test with Hono's app.request() following the e2e.test.ts pattern.
 * The llamaManager singleton is mocked via spyOn to avoid spawning real processes.
 */
import { describe, it, expect, beforeAll, afterAll, spyOn } from "bun:test";

import * as authModule from "../../services/auth.js";
import { initAuth, validateToken, extractBearerToken } from "../../services/auth.js";
import { llamaManager } from "../../services/llama/process/llamaManager.js";
import { Hono } from "hono";
import { llamaRoutes } from "../../routes/models/engine/llama.js";

// ---------------------------------------------------------------------------
// Test app setup — mirrors index.ts auth middleware with /api/llama/config exception
// ---------------------------------------------------------------------------

let authToken: string;

const app = new Hono();

// Auth middleware with the /api/llama/config public exception
app.use("/api/*", async (c, next) => {
  if (c.req.path === "/api/llama/config") {
    return next();
  }
  const token = extractBearerToken(c.req.header("Authorization"));
  if (!validateToken(token)) {
    return c.json({ error: "Unauthorized" }, 401);
  }
  await next();
});

app.route("/api", llamaRoutes);

beforeAll(() => {
  process.env.TA_AUTH_TOKEN = "test-token";
  authToken = initAuth();
});

afterAll(() => {
  delete process.env.TA_AUTH_TOKEN;
});

function authHeaders(): Record<string, string> {
  return {
    Authorization: `Bearer ${authToken}`,
    "Content-Type": "application/json",
  };
}

// ---------------------------------------------------------------------------
// Auth enforcement
// ---------------------------------------------------------------------------

describe("Llama routes: Auth enforcement", () => {
  it("rejects GET /api/llama/status without token", async () => {
    const res = await app.request("/api/llama/status");
    expect(res.status).toBe(401);
  });

  it("rejects GET /api/llama/presets without token", async () => {
    const res = await app.request("/api/llama/presets");
    expect(res.status).toBe(401);
  });

  it("rejects POST /api/llama/start without token", async () => {
    const res = await app.request("/api/llama/start", { method: "POST" });
    expect(res.status).toBe(401);
  });

  it("rejects POST /api/llama/stop without token", async () => {
    const res = await app.request("/api/llama/stop", { method: "POST" });
    expect(res.status).toBe(401);
  });

  it("rejects POST /api/llama/restart without token", async () => {
    const res = await app.request("/api/llama/restart", { method: "POST" });
    expect(res.status).toBe(401);
  });

  it("rejects POST /api/llama/swap without token", async () => {
    const res = await app.request("/api/llama/swap", { method: "POST" });
    expect(res.status).toBe(401);
  });

  it("rejects with wrong token", async () => {
    const res = await app.request("/api/llama/status", {
      headers: { Authorization: "Bearer wrong-token" },
    });
    expect(res.status).toBe(401);
  });

  it("allows GET /api/llama/config WITHOUT auth", async () => {
    const spy = spyOn(llamaManager, "getConfig").mockReturnValue({
      binary: "/usr/bin/llama-server",
      model: "/models/test.gguf",
      port: 8080,
      extraArgs: [],
      activePresetId: "test-preset",
      routerMode: false,
    });
    const devTokenSpy = spyOn(authModule, "getDevAuthToken").mockReturnValue(null);

    const res = await app.request("/api/llama/config");
    expect(res.status).toBe(200);

    spy.mockRestore();
    devTokenSpy.mockRestore();
  });
});

// ---------------------------------------------------------------------------
// GET /api/llama/status
// ---------------------------------------------------------------------------

describe("GET /api/llama/status", () => {
  it("returns current status snapshot", async () => {
    const configSpy = spyOn(llamaManager, "getConfig").mockReturnValue({
      binary: "/usr/bin/llama-server",
      model: "/models/test.gguf",
      port: 8080,
      extraArgs: ["-c", "4096"],
      activePresetId: "test-preset",
      routerMode: false,
    });

    const res = await app.request("/api/llama/status", {
      headers: authHeaders(),
    });
    expect(res.status).toBe(200);

    const body = await res.json() as Record<string, unknown>;
    expect(body).toHaveProperty("status");
    expect(body).toHaveProperty("pid");
    expect(body).toHaveProperty("config");
    const config = body.config as Record<string, unknown>;
    expect(config.binary).toBe("/usr/bin/llama-server");
    expect(config.model).toBe("/models/test.gguf");
    expect(config.port).toBe(8080);

    configSpy.mockRestore();
  });
});

// ---------------------------------------------------------------------------
// GET /api/llama/config
// ---------------------------------------------------------------------------

describe("GET /api/llama/config", () => {
  it("returns config without authToken when getDevAuthToken returns null", async () => {
    const configSpy = spyOn(llamaManager, "getConfig").mockReturnValue({
      binary: "/usr/bin/llama-server",
      model: "/models/test.gguf",
      port: 8080,
      extraArgs: [],
      activePresetId: "test-preset",
      routerMode: false,
    });
    const devTokenSpy = spyOn(authModule, "getDevAuthToken").mockReturnValue(null);

    const res = await app.request("/api/llama/config");
    expect(res.status).toBe(200);

    const body = await res.json() as Record<string, unknown>;
    expect(body.binary).toBe("/usr/bin/llama-server");
    expect(body.model).toBe("/models/test.gguf");
    expect(body.port).toBe(8080);
    expect(body.authToken).toBeUndefined();

    configSpy.mockRestore();
    devTokenSpy.mockRestore();
  });

  it("returns config with authToken when getDevAuthToken returns a value", async () => {
    const configSpy = spyOn(llamaManager, "getConfig").mockReturnValue({
      binary: "/usr/bin/llama-server",
      model: "/models/test.gguf",
      port: 8080,
      extraArgs: [],
      activePresetId: "test-preset",
      routerMode: false,
    });
    const devTokenSpy = spyOn(authModule, "getDevAuthToken").mockReturnValue("dev-secret-token");

    const res = await app.request("/api/llama/config");
    expect(res.status).toBe(200);

    const body = await res.json() as Record<string, unknown>;
    expect(body.authToken).toBe("dev-secret-token");

    configSpy.mockRestore();
    devTokenSpy.mockRestore();
  });

  it("works with auth header too (not just without)", async () => {
    const configSpy = spyOn(llamaManager, "getConfig").mockReturnValue({
      binary: "/bin/llama",
      model: "/m.gguf",
      port: 9090,
      extraArgs: [],
      activePresetId: null,
      routerMode: false,
    });
    const devTokenSpy = spyOn(authModule, "getDevAuthToken").mockReturnValue(null);

    const res = await app.request("/api/llama/config", {
      headers: authHeaders(),
    });
    expect(res.status).toBe(200);

    configSpy.mockRestore();
    devTokenSpy.mockRestore();
  });
});

// ---------------------------------------------------------------------------
// GET /api/llama/presets
// ---------------------------------------------------------------------------

describe("GET /api/llama/presets", () => {
  it("returns presets list", async () => {
    const presetsSpy = spyOn(llamaManager, "getPresets").mockReturnValue([
      {
        id: "preset-a",
        label: "Preset A",
        description: "Test preset A",
        modelPath: "/models/a.gguf",
        contextSize: 4096,
        flashAttention: true,
        jinja: true,
        noContextShift: false,
      },
      {
        id: "preset-b",
        label: "Preset B",
        description: "Test preset B",
        modelPath: "/models/b.gguf",
        contextSize: 8192,
        flashAttention: false,
        jinja: false,
        noContextShift: true,
      },
    ]);

    const res = await app.request("/api/llama/presets", {
      headers: authHeaders(),
    });
    expect(res.status).toBe(200);

    const body = await res.json() as Array<Record<string, unknown>>;
    expect(Array.isArray(body)).toBe(true);
    expect(body.length).toBe(2);
    expect(body[0].id).toBe("preset-a");
    expect(body[1].id).toBe("preset-b");

    presetsSpy.mockRestore();
  });
});

// ---------------------------------------------------------------------------
// POST /api/llama/start
// ---------------------------------------------------------------------------

describe("POST /api/llama/start", () => {
  it("starts the server and returns status + pid", async () => {
    const startSpy = spyOn(llamaManager, "start").mockResolvedValue(undefined);

    // Mock the property reads that happen after start()
    Object.defineProperty(llamaManager, "status", { get: () => "running", configurable: true });
    Object.defineProperty(llamaManager, "pid", { get: () => 12345, configurable: true });

    const res = await app.request("/api/llama/start", {
      method: "POST",
      headers: authHeaders(),
    });
    expect(res.status).toBe(200);

    const body = await res.json() as Record<string, unknown>;
    expect(body.status).toBe("running");
    expect(body.pid).toBe(12345);

    startSpy.mockRestore();
  });

  it("returns 409 when start throws (already running)", async () => {
    const startSpy = spyOn(llamaManager, "start").mockRejectedValue(
      new Error("Cannot start: currently running")
    );

    const res = await app.request("/api/llama/start", {
      method: "POST",
      headers: authHeaders(),
    });
    expect(res.status).toBe(409);

    const body = await res.json() as Record<string, unknown>;
    expect(body.error).toBe("Cannot start: currently running");

    startSpy.mockRestore();
  });
});

// ---------------------------------------------------------------------------
// POST /api/llama/stop
// ---------------------------------------------------------------------------

describe("POST /api/llama/stop", () => {
  it("stops the server and returns status", async () => {
    const stopSpy = spyOn(llamaManager, "stop").mockResolvedValue(undefined);
    Object.defineProperty(llamaManager, "status", { get: () => "stopped", configurable: true });

    const res = await app.request("/api/llama/stop", {
      method: "POST",
      headers: authHeaders(),
    });
    expect(res.status).toBe(200);

    const body = await res.json() as Record<string, unknown>;
    expect(body.status).toBe("stopped");

    stopSpy.mockRestore();
  });

  it("returns 500 when stop throws", async () => {
    const stopSpy = spyOn(llamaManager, "stop").mockRejectedValue(
      new Error("Failed to stop process")
    );

    const res = await app.request("/api/llama/stop", {
      method: "POST",
      headers: authHeaders(),
    });
    expect(res.status).toBe(500);

    const body = await res.json() as Record<string, unknown>;
    expect(body.error).toBe("Failed to stop process");

    stopSpy.mockRestore();
  });
});

// ---------------------------------------------------------------------------
// POST /api/llama/restart
// ---------------------------------------------------------------------------

describe("POST /api/llama/restart", () => {
  it("restarts the server and returns status + pid", async () => {
    const restartSpy = spyOn(llamaManager, "restart").mockResolvedValue(undefined);
    Object.defineProperty(llamaManager, "status", { get: () => "running", configurable: true });
    Object.defineProperty(llamaManager, "pid", { get: () => 99999, configurable: true });

    const res = await app.request("/api/llama/restart", {
      method: "POST",
      headers: authHeaders(),
    });
    expect(res.status).toBe(200);

    const body = await res.json() as Record<string, unknown>;
    expect(body.status).toBe("running");
    expect(body.pid).toBe(99999);

    restartSpy.mockRestore();
  });

  it("returns 500 when restart throws", async () => {
    const restartSpy = spyOn(llamaManager, "restart").mockRejectedValue(
      new Error("Restart failed: binary not found")
    );

    const res = await app.request("/api/llama/restart", {
      method: "POST",
      headers: authHeaders(),
    });
    expect(res.status).toBe(500);

    const body = await res.json() as Record<string, unknown>;
    expect(body.error).toBe("Restart failed: binary not found");

    restartSpy.mockRestore();
  });
});

// ---------------------------------------------------------------------------
// POST /api/llama/swap
// ---------------------------------------------------------------------------

describe("POST /api/llama/swap", () => {
  it("swaps preset and returns status + pid", async () => {
    const swapSpy = spyOn(llamaManager, "swap").mockResolvedValue(undefined);
    Object.defineProperty(llamaManager, "status", { get: () => "running", configurable: true });
    Object.defineProperty(llamaManager, "pid", { get: () => 54321, configurable: true });

    const res = await app.request("/api/llama/swap", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ presetId: "qwen3.5-9b-q8" }),
    });
    expect(res.status).toBe(200);

    const body = await res.json() as Record<string, unknown>;
    expect(body.status).toBe("running");
    expect(body.pid).toBe(54321);
    expect(swapSpy).toHaveBeenCalledWith("qwen3.5-9b-q8");

    swapSpy.mockRestore();
  });

  it("returns 400 when swap throws (unknown preset)", async () => {
    const swapSpy = spyOn(llamaManager, "swap").mockRejectedValue(
      new Error("Unknown preset: nonexistent-preset")
    );

    const res = await app.request("/api/llama/swap", {
      method: "POST",
      headers: authHeaders(),
      body: JSON.stringify({ presetId: "nonexistent-preset" }),
    });
    expect(res.status).toBe(400);

    const body = await res.json() as Record<string, unknown>;
    expect(body.error).toBe("Unknown preset: nonexistent-preset");

    swapSpy.mockRestore();
  });

  it("returns error when body is missing or invalid JSON", async () => {
    const res = await app.request("/api/llama/swap", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${authToken}`,
      },
    });
    // The route calls c.req.json() which throws on missing/invalid body,
    // resulting in a 400 or 500 error
    expect(res.status).toBeGreaterThanOrEqual(400);
  });
});
