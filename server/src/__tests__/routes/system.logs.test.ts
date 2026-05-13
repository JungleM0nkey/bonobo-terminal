/**
 * Tests for the Diagnostics log endpoints:
 *   GET  /api/system/logs           — paginated snapshot
 *   GET  /api/system/logs/tags      — distinct tag set
 *   POST /api/system/logs/clear     — wipe the ring
 *
 * The SSE endpoint is exercised in an end-to-end smoke test that just
 * verifies the route mounts; full streaming behavior is unit-tested at
 * the emitter level (logRing.test.ts).
 */
import { describe, it, expect, beforeAll, beforeEach } from "bun:test";
import { Hono } from "hono";
import { systemRoutes } from "../../routes/system/system.js";
import {
  recordLog,
  clearLogs,
} from "../../services/logRing.js";

const TEST_TOKEN = "test-token-logs";

function buildAuthedApp() {
  const app = new Hono();
  app.use("/api/*", async (c, next) => {
    const header = c.req.header("Authorization") ?? "";
    const match = header.match(/^Bearer\s+(\S+)$/i);
    if (!match || match[1] !== TEST_TOKEN) {
      return c.json({ error: "Unauthorized" }, 401);
    }
    await next();
  });
  app.route("/api", systemRoutes);
  return app;
}

function authedGet(app: Hono, path: string) {
  return app.request(path, {
    headers: { Authorization: `Bearer ${TEST_TOKEN}` },
  });
}

interface LogsResponse {
  entries: Array<{
    id: number;
    ts: number;
    level: "debug" | "info" | "warn" | "error";
    tag: string;
    msg: string;
    convId?: string;
  }>;
}

describe("/api/system/logs", () => {
  let app: Hono;

  beforeAll(() => {
    app = buildAuthedApp();
  });

  beforeEach(() => {
    clearLogs();
  });

  it("returns 401 without Bearer", async () => {
    const res = await app.request("/api/system/logs");
    expect(res.status).toBe(401);
  });

  it("returns empty entries when the ring is empty", async () => {
    const res = await authedGet(app, "/api/system/logs");
    expect(res.status).toBe(200);
    const body = (await res.json()) as LogsResponse;
    expect(body.entries).toEqual([]);
  });

  it("returns recent entries newest-first", async () => {
    recordLog({ level: "info", tag: "a", msg: "first" });
    recordLog({ level: "info", tag: "a", msg: "second" });
    const res = await authedGet(app, "/api/system/logs");
    expect(res.status).toBe(200);
    const body = (await res.json()) as LogsResponse;
    expect(body.entries.length).toBe(2);
    expect(body.entries[0].msg).toBe("second");
  });

  it("filters by level via the level= query param", async () => {
    recordLog({ level: "info", tag: "a", msg: "i1" });
    recordLog({ level: "warn", tag: "a", msg: "w1" });
    recordLog({ level: "error", tag: "a", msg: "e1" });
    const res = await authedGet(app, "/api/system/logs?level=warn,error");
    const body = (await res.json()) as LogsResponse;
    expect(body.entries.length).toBe(2);
    expect(body.entries.every((e) => e.level === "warn" || e.level === "error")).toBe(true);
  });

  it("filters by tag and convId together", async () => {
    recordLog({ level: "info", tag: "orchestrator", msg: "x", convId: "c1" });
    recordLog({ level: "info", tag: "orchestrator", msg: "y", convId: "c2" });
    recordLog({ level: "info", tag: "llama", msg: "z", convId: "c1" });
    const res = await authedGet(app, "/api/system/logs?tag=orchestrator&convId=c1");
    const body = (await res.json()) as LogsResponse;
    expect(body.entries.length).toBe(1);
    expect(body.entries[0].msg).toBe("x");
  });

  it("filters by substring via q=", async () => {
    recordLog({ level: "info", tag: "a", msg: "request-abc started" });
    recordLog({ level: "info", tag: "a", msg: "unrelated noise" });
    const res = await authedGet(app, "/api/system/logs?q=request-abc");
    const body = (await res.json()) as LogsResponse;
    expect(body.entries.length).toBe(1);
    expect(body.entries[0].msg).toContain("request-abc");
  });

  it("respects limit=", async () => {
    for (let i = 0; i < 50; i++) {
      recordLog({ level: "info", tag: "a", msg: `m${i}` });
    }
    const res = await authedGet(app, "/api/system/logs?limit=10");
    const body = (await res.json()) as LogsResponse;
    expect(body.entries.length).toBe(10);
  });

  it("/tags returns distinct sorted tag list", async () => {
    recordLog({ level: "info", tag: "zeta", msg: "x" });
    recordLog({ level: "info", tag: "alpha", msg: "y" });
    const res = await authedGet(app, "/api/system/logs/tags");
    const body = (await res.json()) as { tags: string[] };
    expect(body.tags).toEqual(["alpha", "zeta"]);
  });

  it("POST /clear wipes the ring", async () => {
    recordLog({ level: "info", tag: "a", msg: "x" });
    recordLog({ level: "info", tag: "a", msg: "y" });
    const res = await app.request("/api/system/logs/clear", {
      method: "POST",
      headers: { Authorization: `Bearer ${TEST_TOKEN}` },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; cleared: number };
    expect(body.ok).toBe(true);
    expect(body.cleared).toBe(2);
    const after = await authedGet(app, "/api/system/logs");
    expect(((await after.json()) as LogsResponse).entries).toEqual([]);
  });

  it("POST /clear requires Bearer auth", async () => {
    const res = await app.request("/api/system/logs/clear", { method: "POST" });
    expect(res.status).toBe(401);
  });
});
