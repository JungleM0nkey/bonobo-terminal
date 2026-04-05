/**
 * Unit tests for VPN gateway route — status check, toggle, queue depth,
 * NaN guard, idempotency, and rollback behaviour.
 *
 * Uses mock.module to stub sshManager before the route is imported.
 */
import { describe, it, expect, mock, beforeEach, beforeAll, afterAll } from "bun:test";

// ---------------------------------------------------------------------------
// Module-level mock — intercept sshManager before vpnGateway.ts is imported
// ---------------------------------------------------------------------------

let mockConnect = mock<() => Promise<string>>(() => Promise.resolve("conn-1"));
let mockRunCommand = mock<(connId: string, cmd: string, timeout?: number) => Promise<{ stdout: string; stderr: string; exitCode: number }>>(
  () => Promise.resolve({ stdout: "0", stderr: "", exitCode: 0 }),
);
let mockDisconnect = mock<() => Promise<void>>(() => Promise.resolve());

mock.module("../services/sshManager.js", () => ({
  sshManager: {
    connect: (...args: any[]) => mockConnect(...args),
    runCommand: (...args: any[]) => mockRunCommand(...args),
    disconnect: (...args: any[]) => mockDisconnect(...args),
  },
}));

// Auth setup
import { initAuth, validateToken, extractBearerToken } from "../services/auth.js";

let authToken: string;

beforeAll(() => {
  process.env.TA_AUTH_TOKEN = "test-vpn-gw-token";
  authToken = initAuth();
});

afterAll(() => {
  delete process.env.TA_AUTH_TOKEN;
});

// Mini Hono app with auth + vpnGatewayRoutes
import { Hono } from "hono";
const { vpnGatewayRoutes } = await import("./vpnGateway.js");

const app = new Hono();

app.use("/api/*", async (c, next) => {
  const token = extractBearerToken(c.req.header("Authorization"));
  if (!validateToken(token)) return c.json({ error: "Unauthorized" }, 401);
  await next();
});

app.route("/api", vpnGatewayRoutes);

function authHeaders(): Record<string, string> {
  return { Authorization: `Bearer ${authToken}` };
}

beforeEach(() => {
  mockConnect.mockReset();
  mockRunCommand.mockReset();
  mockDisconnect.mockReset();
  mockConnect.mockImplementation(() => Promise.resolve("conn-1"));
  mockRunCommand.mockImplementation(() => Promise.resolve({ stdout: "0", stderr: "", exitCode: 0 }));
  mockDisconnect.mockImplementation(() => Promise.resolve());
});

// ---------------------------------------------------------------------------
// GET /api/vpn-gateway/status
// ---------------------------------------------------------------------------

describe("GET /api/vpn-gateway/status", () => {
  it("returns active: false when route count is 0", async () => {
    mockRunCommand.mockImplementation(() =>
      Promise.resolve({ stdout: "0", stderr: "", exitCode: 0 }),
    );
    const res = await app.request("/api/vpn-gateway/status", { headers: authHeaders() });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.active).toBe(false);
  });

  it("returns active: true when route count is 1", async () => {
    mockRunCommand.mockImplementation(() =>
      Promise.resolve({ stdout: "1", stderr: "", exitCode: 0 }),
    );
    const res = await app.request("/api/vpn-gateway/status", { headers: authHeaders() });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.active).toBe(true);
  });

  it("returns 500 with error when SSH fails", async () => {
    mockConnect.mockImplementation(() => Promise.reject(new Error("SSH unreachable")));
    const res = await app.request("/api/vpn-gateway/status", { headers: authHeaders() });
    expect(res.status).toBe(500);
    const data = await res.json();
    expect(data.active).toBeNull();
    expect(data.error).toContain("SSH unreachable");
  });

  it("returns 500 when RouterOS returns non-numeric output (NaN guard)", async () => {
    mockRunCommand.mockImplementation(() =>
      Promise.resolve({ stdout: "bad output", stderr: "", exitCode: 0 }),
    );
    const res = await app.request("/api/vpn-gateway/status", { headers: authHeaders() });
    expect(res.status).toBe(500);
    const data = await res.json();
    expect(data.active).toBeNull();
    expect(data.error).toContain("Unexpected RouterOS count output");
  });

  it("requires auth", async () => {
    const res = await app.request("/api/vpn-gateway/status");
    expect(res.status).toBe(401);
  });
});

// ---------------------------------------------------------------------------
// POST /api/vpn-gateway/toggle
// ---------------------------------------------------------------------------

describe("POST /api/vpn-gateway/toggle", () => {
  it("enables VPN when currently off (count=0)", async () => {
    const commands: string[] = [];
    mockRunCommand.mockImplementation((_connId: string, cmd: string) => {
      commands.push(cmd);
      // Count queries return 0 (off), orphan cleanup fails (no rules), adds succeed
      if (cmd.includes("count-only")) return Promise.resolve({ stdout: "0", stderr: "", exitCode: 0 });
      if (cmd.includes("/remove")) return Promise.reject(new Error("no such item"));
      return Promise.resolve({ stdout: "", stderr: "", exitCode: 0 });
    });

    const res = await app.request("/api/vpn-gateway/toggle", {
      method: "POST",
      headers: authHeaders(),
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.active).toBe(true);

    // Verify idempotency cleanup was attempted
    expect(commands.some((c) => c.includes("filter/remove"))).toBe(true);
    expect(commands.some((c) => c.includes("mangle/remove"))).toBe(true);
    // Verify all 3 rules were added
    expect(commands.some((c) => c.includes("filter/add"))).toBe(true);
    expect(commands.some((c) => c.includes("mangle/add"))).toBe(true);
    expect(commands.some((c) => c.includes("route/add"))).toBe(true);
  });

  it("disables VPN when currently on (count=1)", async () => {
    mockRunCommand.mockImplementation((_connId: string, cmd: string) => {
      if (cmd.includes("count-only")) return Promise.resolve({ stdout: "1", stderr: "", exitCode: 0 });
      return Promise.resolve({ stdout: "", stderr: "", exitCode: 0 });
    });

    const res = await app.request("/api/vpn-gateway/toggle", {
      method: "POST",
      headers: authHeaders(),
    });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.active).toBe(false);
  });

  it("always disconnects SSH even on error", async () => {
    mockRunCommand.mockImplementation(() => Promise.reject(new Error("command failed")));
    await app.request("/api/vpn-gateway/toggle", {
      method: "POST",
      headers: authHeaders(),
    });
    expect(mockDisconnect).toHaveBeenCalled();
  });

  it("returns 500 on SSH connection failure", async () => {
    mockConnect.mockImplementation(() => Promise.reject(new Error("SSH down")));
    const res = await app.request("/api/vpn-gateway/toggle", {
      method: "POST",
      headers: authHeaders(),
    });
    expect(res.status).toBe(500);
    const data = await res.json();
    expect(data.error).toContain("SSH down");
  });

  it("returns 429 when queue depth exceeded", async () => {
    // Hold toggles in flight by making connect hang forever
    mockConnect.mockImplementation(() => new Promise(() => {}));

    // Fire 2 requests — they'll hang at connect, holding 2 queue slots
    const p1 = app.request("/api/vpn-gateway/toggle", { method: "POST", headers: authHeaders() });
    const p2 = app.request("/api/vpn-gateway/toggle", { method: "POST", headers: authHeaders() });

    // Let both enter the handler and increment toggleQueueDepth
    await new Promise((r) => setTimeout(r, 50));

    // 3rd request should be rejected immediately
    const res3 = await app.request("/api/vpn-gateway/toggle", { method: "POST", headers: authHeaders() });
    expect(res3.status).toBe(429);
    const data = await res3.json();
    expect(data.error).toContain("Too many toggle requests queued");

    // p1 and p2 are intentionally abandoned (hanging promises)
    // They'll be GC'd when the test process exits
    void p1; void p2;
  });
});
