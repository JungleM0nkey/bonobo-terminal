// server/src/__tests__/routes/projects/projectRunnerLogsAbort.test.ts
//
// Coverage: GET /runners/:rid/logs subscribes the SSE stream to handle.logBuffer
// and MUST unsubscribe on client abort. Verified by wrapping logBuffer.subscribe
// to count active subscribers, opening the SSE with an AbortController signal,
// then aborting and asserting the count drops back to its pre-stream baseline.
//
// Does NOT require bwrap — we register a stub runner handle directly in the
// process-wide registry rather than spawning a real dev server.

import { describe, test, expect, beforeAll, afterAll, beforeEach, afterEach } from "bun:test";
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

function stubChild(): RunnerHandle["child"] {
  return { kill: () => { /* no-op */ }, exited: Promise.resolve(0) };
}

describe("projectRunnerRoutes — SSE /logs unsubscribes on client abort", () => {
  let app: Hono;
  let projectId: string;
  let configId: string;
  let cwd: string;
  let dbRoot: string;
  let createdRid: string | null = null;

  beforeAll(() => {
    dbRoot = mkdtempSync(join(tmpdir(), "rcfg-abort-db-"));
    __setDbPathForTest(join(dbRoot, "projects.db"));
    app = new Hono();
    registerProjectRunnerRoutes(app);
  });

  afterAll(() => {
    __setDbPathForTest(null);
    rmSync(dbRoot, { recursive: true, force: true });
  });

  beforeEach(async () => {
    cwd = mkdtempSync(join(tmpdir(), "rcfg-abort-"));
    const project = createProject({ name: "fx-abort", cwd });
    projectId = project.id;
    const res = await app.request(`/api/projects/${projectId}/run-configs`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "x", command: "true", env: {} }),
    });
    configId = (await res.json() as any).id;
  });

  afterEach(() => {
    if (createdRid) {
      getRunnerRegistry().unregister(createdRid);
      createdRid = null;
    }
  });

  test("aborting the SSE request frees the logBuffer subscriber slot", async () => {
    // Register a stub handle directly — no spawn, but a real LogBuffer attached.
    const reg = getRunnerRegistry();
    const handle = reg.register({
      configId,
      setsidPid: 999_999,
      port: 7777,
      child: stubChild(),
    });
    createdRid = handle.rid;
    // Pretend the runner is up so the route doesn't 4xx (it doesn't check
    // status in /logs, but we mark it for hygiene).
    reg.markRunning(handle.rid);

    // Wrap logBuffer.subscribe so we can observe active-subscriber count.
    const buf = handle.logBuffer;
    let activeSubs = 0;
    const origSubscribe = buf.subscribe.bind(buf);
    buf.subscribe = (cb) => {
      activeSubs++;
      const unsub = origSubscribe(cb);
      return () => {
        activeSubs--;
        unsub();
      };
    };

    expect(activeSubs).toBe(0);

    // Pre-seed an entry so the route's initial tail() loop has SSE writes to
    // emit. Without this, the synchronous prelude can short-circuit and we
    // race the subscribe() call.
    buf.append({ ts: Date.now(), stream: "stdout", line: "preseed" });

    const ac = new AbortController();
    const logsResPromise = app.request(
      `/api/projects/${projectId}/runners/${handle.rid}/logs`,
      { signal: ac.signal },
    );
    const logsRes = await logsResPromise;
    expect(logsRes.status).toBe(200);

    // Drain initial bytes until we see the status frame — that guarantees the
    // route has progressed past the tail() loop AND emitted the status SSE,
    // so the subsequent `handle.logBuffer.subscribe(...)` has definitely run.
    const reader = logsRes.body!.getReader();
    const decoder = new TextDecoder();
    let acc = "";
    const drainStart = Date.now();
    while (!/event: status/.test(acc) && Date.now() - drainStart < 2000) {
      const r = await Promise.race([
        reader.read(),
        Bun.sleep(250).then(() => null),
      ]);
      if (!r) continue;
      if (r.done) break;
      if (r.value) acc += decoder.decode(r.value as Uint8Array, { stream: true });
    }
    expect(acc).toMatch(/event: status/);

    // The route subscribed; poll briefly for the wrapped subscribe to land.
    // streamSSE may still be flushing buffered writes when the status regex
    // first matches, so the subscribe() call can lag by a tick or two.
    const subscribeDeadline = Date.now() + 1500;
    while (activeSubs === 0 && Date.now() < subscribeDeadline) {
      // Keep draining so the stream keeps making forward progress.
      const r = await Promise.race([
        reader.read(),
        Bun.sleep(50).then(() => null),
      ]);
      if (r && !r.done && r.value) acc += decoder.decode(r.value as Uint8Array, { stream: true });
    }
    expect(activeSubs).toBe(1);

    // Trigger client abort. The route's `await new Promise(... addEventListener("abort"))`
    // resolves, then `finally { unsub() }` runs.
    ac.abort();
    try { await reader.cancel(); } catch { /* already torn down */ }
    // Poll briefly for the finally to fire — Bun's streamSSE handles abort
    // asynchronously, so a tight loop with a short ceiling is more reliable
    // than a single sleep on slow CI.
    const unsubDeadline = Date.now() + 1500;
    while (activeSubs > 0 && Date.now() < unsubDeadline) {
      await Bun.sleep(25);
    }

    expect(activeSubs).toBe(0);

    // Behavioral cross-check: subsequent appends + flush must not throw or
    // queue indefinitely. With the SSE subscriber unhooked, only manual
    // probes (none here) would receive.
    buf.append({ ts: Date.now(), stream: "stdout", line: "post-abort" });
    expect(() => buf.flushSubscribers()).not.toThrow();
  });
});
