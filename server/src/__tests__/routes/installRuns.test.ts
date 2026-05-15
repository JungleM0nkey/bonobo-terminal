/**
 * Tests for POST /api/install-runs — the public entry point that the
 * onboarding ModelsStep Install button calls. We mock `startPipeline` so
 * tests don't try to hit HF / download things.
 */
import { describe, it, expect, beforeEach, afterEach, mock } from "bun:test";
import { Hono } from "hono";

// Mock the pipeline module BEFORE importing the route so the route's
// `startPipeline` reference is the stub. createInstallRun/patchInstallRun
// stay real — they're just sqlite inserts and we want to verify a row
// actually got created.
let startedRuns: string[] = [];
mock.module(
  "../../services/modelPortal/installPipeline/index.js",
  () => {
    const real = require("../../services/modelPortal/installPipeline/index.ts");
    return {
      ...real,
      startPipeline: async (runId: string) => {
        startedRuns.push(runId);
      },
    };
  },
);

import { installRunsRoutes } from "../../routes/models/catalog/installRuns.js";
import { getInstallRun } from "../../services/modelPortal/installPipeline/index.js";

function makeApp() {
  const app = new Hono();
  app.route("/api", installRunsRoutes);
  return app;
}

describe("POST /api/install-runs", () => {
  beforeEach(() => {
    startedRuns = [];
  });

  afterEach(() => {
    startedRuns = [];
  });

  it("400s when body is missing", async () => {
    const app = makeApp();
    const res = await app.request("/api/install-runs", { method: "POST" });
    expect(res.status).toBe(400);
  });

  it("400s when repoId is empty string", async () => {
    const app = makeApp();
    const res = await app.request("/api/install-runs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ repoId: "" }),
    });
    expect(res.status).toBe(400);
  });

  it("400s when repoId is not a string", async () => {
    const app = makeApp();
    const res = await app.request("/api/install-runs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ repoId: 42 }),
    });
    expect(res.status).toBe(400);
  });

  it("202s with runId for valid repoId; creates a row and triggers pipeline", async () => {
    const app = makeApp();
    const res = await app.request("/api/install-runs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ repoId: "owner/repo" }),
    });
    expect(res.status).toBe(202);
    const data = (await res.json()) as { runId: string };
    expect(typeof data.runId).toBe("string");
    expect(data.runId.length).toBeGreaterThan(0);

    // Verify the row exists with the candidateRepo pinned
    const run = getInstallRun(data.runId);
    expect(run).not.toBeNull();
    expect(run?.candidateRepo).toBe("owner/repo");
    expect(run?.query).toBe("owner/repo");

    // startPipeline was invoked (fire-and-forget; we recorded the runId)
    // Give the microtask a tick to flush
    await new Promise((resolve) => setImmediate(resolve));
    expect(startedRuns).toContain(data.runId);
  });
});
