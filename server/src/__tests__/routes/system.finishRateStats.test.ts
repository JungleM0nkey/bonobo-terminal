/**
 * Route tests for GET /api/system/finish-rate-stats and POST /api/system/finish-rate-stats/reset.
 *
 * Spins up a minimal Hono app that mirrors the production auth-middleware
 * setup so the 401 case is covered without booting the full server.
 */
import { describe, it, expect, beforeAll, beforeEach } from "bun:test";
import { Hono } from "hono";
import { systemRoutes } from "../../routes/system/system.js";
import {
  startRequest,
  recordFinishRate,
  clearAllTelemetry,
  type RequestTelemetry,
} from "../../services/telemetryCollector.js";

const TEST_TOKEN = "test-token-finish-rate";

function buildAuthedApp() {
  const app = new Hono();
  // Mirror buildApp()'s middleware. We don't need the public-path carve-out.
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

function seedInit() {
  return {
    presetId: "p",
    presetLabel: "L",
    remote: false,
    nativeToolCalling: false,
    modelId: "m",
    systemPromptLength: 0,
    cliToolContextLength: 0,
    toolsSelected: [],
    toolTriggersFired: [],
    patternsInjected: [],
    mcpToolsCount: 0,
    discoverableCount: 0,
    toolCap: 16,
  };
}

function authedGet(app: Hono, path: string) {
  return app.request(path, {
    headers: { Authorization: `Bearer ${TEST_TOKEN}` },
  });
}

interface StatsResponse {
  sampleSize: number;
  completedSampleSize: number;
  maxRoundsHitCount: number;
  emptySynthesisCount: number;
  scaffoldHeuristicCount: number;
  requests: Array<{
    requestId: string;
    timestamp: number;
    roundsUsed?: number;
    maxRoundsHit?: boolean;
    synthesisProducedContent?: boolean;
    scaffoldHeuristic?: boolean;
  }>;
}

describe("/api/system/finish-rate-stats", () => {
  let app: Hono;

  beforeAll(() => {
    app = buildAuthedApp();
  });

  beforeEach(() => {
    clearAllTelemetry();
  });

  it("returns 401 without Bearer token", async () => {
    const res = await app.request("/api/system/finish-rate-stats");
    expect(res.status).toBe(401);
  });

  it("returns empty shape when store is empty", async () => {
    const res = await authedGet(app, "/api/system/finish-rate-stats");
    expect(res.status).toBe(200);
    const body = (await res.json()) as StatsResponse;
    expect(body.sampleSize).toBe(0);
    expect(body.completedSampleSize).toBe(0);
    expect(body.maxRoundsHitCount).toBe(0);
    expect(body.emptySynthesisCount).toBe(0);
    expect(body.scaffoldHeuristicCount).toBe(0);
    expect(body.requests).toEqual([]);
  });

  it("reports 3 recorded rounds with matching rollup counts", async () => {
    const r1 = startRequest("c1", seedInit());
    recordFinishRate(r1, {
      roundsUsed: 4,
      maxRoundsHit: false,
      synthesisProducedContent: true,
      scaffoldHeuristic: false,
    });
    const r2 = startRequest("c1", seedInit());
    recordFinishRate(r2, {
      roundsUsed: 16,
      maxRoundsHit: true,
      synthesisProducedContent: false,
      scaffoldHeuristic: true,
    });
    const r3 = startRequest("c2", seedInit());
    recordFinishRate(r3, {
      roundsUsed: 16,
      maxRoundsHit: true,
      synthesisProducedContent: true,
      scaffoldHeuristic: true,
    });

    const res = await authedGet(app, "/api/system/finish-rate-stats");
    expect(res.status).toBe(200);
    const body = (await res.json()) as StatsResponse;
    expect(body.requests.length).toBe(3);
    expect(body.sampleSize).toBe(3);
    expect(body.completedSampleSize).toBe(3);
    expect(body.maxRoundsHitCount).toBe(2);
    expect(body.emptySynthesisCount).toBe(1);
    expect(body.scaffoldHeuristicCount).toBe(2);
  });

  it("returns an empty set for ?conv=<unknown>", async () => {
    startRequest("real-conv", seedInit());
    const res = await authedGet(app, "/api/system/finish-rate-stats?conv=does-not-exist");
    expect(res.status).toBe(200);
    const body = (await res.json()) as StatsResponse;
    expect(body.sampleSize).toBe(0);
    expect(body.requests).toEqual([]);
  });

  it("scopes the sample to ?conv=<known>", async () => {
    const r1 = startRequest("conv-a", seedInit());
    recordFinishRate(r1, {
      roundsUsed: 2,
      maxRoundsHit: false,
      synthesisProducedContent: true,
      scaffoldHeuristic: false,
    });
    const r2 = startRequest("conv-b", seedInit());
    recordFinishRate(r2, {
      roundsUsed: 16,
      maxRoundsHit: true,
      synthesisProducedContent: false,
      scaffoldHeuristic: false,
    });

    const res = await authedGet(app, "/api/system/finish-rate-stats?conv=conv-a");
    expect(res.status).toBe(200);
    const body = (await res.json()) as StatsResponse;
    expect(body.requests.length).toBe(1);
    expect(body.requests[0].requestId).toBe(r1.requestId);
    expect(body.maxRoundsHitCount).toBe(0);
  });

  it("includes in-flight requests but excludes them from completedSampleSize", async () => {
    // r1 reached the rollup
    const r1 = startRequest("c1", seedInit());
    recordFinishRate(r1, {
      roundsUsed: 5,
      maxRoundsHit: false,
      synthesisProducedContent: true,
      scaffoldHeuristic: false,
    });
    // r2 is still in-flight (no recordFinishRate)
    const r2: RequestTelemetry = startRequest("c1", seedInit());

    const res = await authedGet(app, "/api/system/finish-rate-stats");
    expect(res.status).toBe(200);
    const body = (await res.json()) as StatsResponse;
    expect(body.sampleSize).toBe(2);
    expect(body.completedSampleSize).toBe(1);
    // The in-flight one is present in `requests` but without a roundsUsed
    const inFlight = body.requests.find((r) => r.requestId === r2.requestId);
    expect(inFlight).toBeDefined();
    expect(inFlight!.roundsUsed).toBeUndefined();
    expect(body.maxRoundsHitCount).toBe(0);
  });
});

describe("POST /api/system/finish-rate-stats/reset (F2)", () => {
  let app: Hono;

  beforeAll(() => {
    app = buildAuthedApp();
  });

  beforeEach(() => {
    clearAllTelemetry();
  });

  it("returns 401 without Bearer token", async () => {
    const res = await app.request("/api/system/finish-rate-stats/reset", {
      method: "POST",
    });
    expect(res.status).toBe(401);
  });

  it("clears the in-memory ring and reports the count", async () => {
    startRequest("a", seedInit());
    startRequest("b", seedInit());
    const before = await authedGet(app, "/api/system/finish-rate-stats");
    expect(((await before.json()) as StatsResponse).sampleSize).toBe(2);

    const res = await app.request("/api/system/finish-rate-stats/reset", {
      method: "POST",
      headers: { Authorization: `Bearer ${TEST_TOKEN}` },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; clearedConversations: number };
    expect(body.ok).toBe(true);
    expect(body.clearedConversations).toBe(2);

    const after = await authedGet(app, "/api/system/finish-rate-stats");
    expect(((await after.json()) as StatsResponse).sampleSize).toBe(0);
  });
});
