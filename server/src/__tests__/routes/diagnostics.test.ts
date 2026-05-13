// A24: Diagnostics HTTP routes. Boots a minimal Hono app that proxies the
// production auth middleware shape, mounts buildDiagnosticsRoutes() at
// /api/diagnostics, and exercises POST /v1/ingest -> GET /v1/events ->
// GET /v1/health -> GET /v1/config round-trips.

import { describe, it, expect, beforeAll, afterAll } from "bun:test";
import { Hono } from "hono";
import {
  initDiagnostics,
  shutdown as shutdownDiagnostics,
} from "../../services/diagnostics/index.js";
import { buildDiagnosticsRoutes } from "../../routes/system/diagnostics.js";

const TOKEN = "test-token";

let app: Hono;

beforeAll(async () => {
  process.env.BONOBO_DIAGNOSTICS_DB = ":memory:";
  // Resolve the redaction policy relative to this test file so the suite
  // works regardless of whether `bun test` is run from `server/` or from
  // the workspace root.
  process.env.BONOBO_DIAG_REDACTION_PATH = new URL(
    "../../../data/diagnostics-redaction.json",
    import.meta.url,
  ).pathname;
  await initDiagnostics();
  app = new Hono();
  app.use("*", async (c, next) => {
    if (c.req.header("authorization") !== `Bearer ${TOKEN}`) {
      return c.text("unauthorized", 401);
    }
    await next();
  });
  app.route("/api/diagnostics", buildDiagnosticsRoutes());
});

afterAll(() => {
  shutdownDiagnostics();
});

function authed(method: "GET" | "POST" | "PUT", path: string, body?: unknown): Request {
  return new Request(`http://localhost${path}`, {
    method,
    headers: { authorization: `Bearer ${TOKEN}`, "content-type": "application/json" },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

describe("diagnostics routes", () => {
  it("POST /v1/ingest persists a batch of frontend events", async () => {
    const res = await app.fetch(
      authed("POST", "/api/diagnostics/v1/ingest", {
        events: [
          { kind: "frontend.uncaught", level: "error", attrs: { errorMessage: "boom" } },
        ],
      }),
    );
    expect(res.status).toBe(204);
  });

  it("POST /v1/ingest rejects malformed bodies", async () => {
    const res = await app.fetch(
      authed("POST", "/api/diagnostics/v1/ingest", { events: [{ kind: "x" }] }),
    );
    expect(res.status).toBe(400);
  });

  it("GET /v1/events returns the just-ingested event", async () => {
    const res = await app.fetch(authed("GET", "/api/diagnostics/v1/events?level=error&limit=10"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { events: Array<{ kind: string }> };
    expect(body.events.some((e) => e.kind === "frontend.uncaught")).toBe(true);
  });

  it("GET /v1/health returns a snapshot with schemaVersion 1", async () => {
    const res = await app.fetch(authed("GET", "/api/diagnostics/v1/health"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { eventsLast60s: number; schemaVersion: number };
    expect(body.schemaVersion).toBe(1);
    expect(typeof body.eventsLast60s).toBe("number");
  });

  it("GET /v1/config returns persisted config", async () => {
    const res = await app.fetch(authed("GET", "/api/diagnostics/v1/config"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { diagnosticsLevel: string; retentionDays: number };
    expect(["off", "errors", "info", "debug"]).toContain(body.diagnosticsLevel);
    expect(typeof body.retentionDays).toBe("number");
  });

  it("PUT /v1/config writes and returns the updated config", async () => {
    const res = await app.fetch(
      authed("PUT", "/api/diagnostics/v1/config", { retentionDays: 14 }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { retentionDays: number };
    expect(body.retentionDays).toBe(14);
  });

  it("rejects unauthenticated requests", async () => {
    const res = await app.fetch(new Request("http://localhost/api/diagnostics/v1/events"));
    expect(res.status).toBe(401);
  });
});
