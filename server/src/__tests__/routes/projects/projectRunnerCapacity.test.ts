// server/src/__tests__/routes/projects/projectRunnerCapacity.test.ts
//
// Coverage: the runner-start route's `register() → "cap reached"` translation
// to HTTP 429. The registry's cap throw is unit-tested in runnerRegistry.test.ts;
// this fixture nails down that the route handler routes that specific error
// shape to 429 (and not 500).
//
// Strategy: pre-fill the process-wide singleton registry with stub handles up
// to its `maxConcurrent`, then POST /runners and assert 429. Stubs are torn
// down in afterAll so the singleton is left in a usable state for subsequent
// test files in the same Bun process.

import { describe, test, expect, beforeAll, afterAll, beforeEach } from "bun:test";
import { Hono } from "hono";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { registerProjectRunnerRoutes } from "../../../routes/projects/projectRunnerRoutes.js";
import { __setDbPathForTest, createProject } from "../../../services/stores/projectStore.js";
import {
  getRunnerRegistry,
  type RunnerHandle,
} from "../../../services/projectRunner/index.js";

const HAS_BWRAP = await Bun.$`which bwrap`.quiet().nothrow().then(r => r.exitCode === 0);
const maybe = HAS_BWRAP ? describe : describe.skip;

// Minimal child stub — register() never awaits .exited and the route never
// reaches into the stub's PID for a kill in the cap-exceeded path.
function stubChild(): RunnerHandle["child"] {
  return { kill: () => { /* no-op */ }, exited: Promise.resolve(0) };
}

maybe("projectRunnerRoutes — 429 cap-reached translation", () => {
  let app: Hono;
  let projectId: string;
  let configId: string;
  let cwd: string;
  let dbRoot: string;
  const stubRids: string[] = [];

  beforeAll(async () => {
    dbRoot = mkdtempSync(join(tmpdir(), "rcfg-cap-db-"));
    __setDbPathForTest(join(dbRoot, "projects.db"));
    app = new Hono();
    registerProjectRunnerRoutes(app);
  });

  afterAll(() => {
    // Drain stub handles so the singleton registry returns to a usable state
    // for any later test files that share this process.
    const reg = getRunnerRegistry();
    for (const rid of stubRids) reg.unregister(rid);
    stubRids.length = 0;
    __setDbPathForTest(null);
    rmSync(dbRoot, { recursive: true, force: true });
  });

  beforeEach(async () => {
    cwd = mkdtempSync(join(tmpdir(), "rcfg-cap-"));
    const project = createProject({ name: "fx-cap", cwd });
    projectId = project.id;
    const res = await app.request(`/api/projects/${projectId}/run-configs`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "x", command: "true", env: {} }),
    });
    configId = (await res.json() as any).id;
  });

  test("POST /runners returns 429 when registry is at maxConcurrent", async () => {
    const reg = getRunnerRegistry();

    // Fill the singleton up to its cap by registering stub handles directly.
    // We don't know the configured cap with certainty (env-driven default 8),
    // so we loop until register() throws. Cap each loop to guard against
    // infinite growth on a misconfigured cap (>=256).
    const SAFETY_CEILING = 256;
    let preFilled = 0;
    while (preFilled < SAFETY_CEILING) {
      try {
        const h = reg.register({
          configId: "stub-cap-cfg",
          setsidPid: 999_999, // never signalled
          port: 6000 + preFilled,
          child: stubChild(),
        });
        stubRids.push(h.rid);
        preFilled++;
      } catch (err: any) {
        expect(String(err?.message ?? err)).toMatch(/cap reached/);
        break;
      }
    }
    expect(preFilled).toBeGreaterThan(0);
    expect(preFilled).toBeLessThan(SAFETY_CEILING);

    // Now the singleton is full. The route's startRunner → register() will
    // throw "Runner cap reached", and the route handler must translate that
    // into HTTP 429 (not the generic 500 catch-all).
    const res = await app.request(`/api/projects/${projectId}/runners`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ configId }),
    });
    expect(res.status).toBe(429);
    const body = await res.json() as any;
    expect(typeof body.error).toBe("string");
    expect(body.error).toMatch(/cap reached/i);
  });
});
