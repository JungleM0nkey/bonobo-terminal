import { describe, test, expect } from "bun:test";
import { createRunnerRegistry, type RunnerHandle } from "../../../services/projectRunner/runnerRegistry.js";

// Minimal child stub — the registry never awaits .exited in the state-transition path.
function makeChild(): RunnerHandle["child"] {
  return {
    kill: () => { /* no-op */ },
    exited: Promise.resolve(0),
  };
}

function registerOne(reg: ReturnType<typeof createRunnerRegistry>): RunnerHandle {
  return reg.register({
    configId: "cfg-1",
    setsidPid: 999_999, // never signalled in these tests
    port: 5173,
    child: makeChild(),
  });
}

describe("runnerRegistry state machine", () => {
  test("markCrashed('did-not-bind') then markExited(143) stays crashed with reason preserved", () => {
    const reg = createRunnerRegistry({ maxConcurrent: 4 });
    const h = registerOne(reg);

    reg.markCrashed(h.rid, "did-not-bind");
    expect(h.status).toBe("crashed");
    expect(h.errorReason).toBe("did-not-bind");

    // The SIGTERM-induced exit fires after markCrashed; must NOT flip status to "exited".
    reg.markExited(h.rid, 143);
    expect(h.status).toBe("crashed");
    expect(h.errorReason).toBe("did-not-bind");
  });

  test("markRunning then markExited(0) with ageMs >= 10s classifies as 'exited'", () => {
    const reg = createRunnerRegistry({ maxConcurrent: 4 });
    const h = registerOne(reg);

    // Force startedAt back so ageMs >= 10s without sleeping.
    h.startedAt = Date.now() - 11_000;

    reg.markRunning(h.rid);
    expect(h.status).toBe("running");

    reg.markExited(h.rid, 0);
    expect(h.status).toBe("exited");
    expect(h.exitCode).toBe(0);
  });

  test("markStopping then markExited(143) with ageMs < 10s classifies as 'exited' (not crashed)", () => {
    const reg = createRunnerRegistry({ maxConcurrent: 4 });
    const h = registerOne(reg);

    reg.markRunning(h.rid);
    reg.markStopping(h.rid);

    // Process exits "fast" with SIGTERM exit code — would normally hit the fast-fail crash branch.
    expect(Date.now() - h.startedAt).toBeLessThan(10_000);
    reg.markExited(h.rid, 143);

    expect(h.status).toBe("exited");
    expect(h.exitCode).toBe(143);
    expect(h.errorReason).toBeUndefined();
  });

  test("markExited after markRunning does not allow markRunning to resurrect (terminal guard)", () => {
    const reg = createRunnerRegistry({ maxConcurrent: 4 });
    const h = registerOne(reg);

    h.startedAt = Date.now() - 11_000;
    reg.markRunning(h.rid);
    reg.markExited(h.rid, 0);
    expect(h.status).toBe("exited");

    // Stale markRunning callback (TOCTOU): probe success resolves after the child exited.
    reg.markRunning(h.rid);
    expect(h.status).toBe("exited");
  });

  test("markCrashed then a stray markRunning does not flip back to 'running'", () => {
    const reg = createRunnerRegistry({ maxConcurrent: 4 });
    const h = registerOne(reg);

    reg.markCrashed(h.rid, "did-not-bind");
    expect(h.status).toBe("crashed");

    reg.markRunning(h.rid);
    expect(h.status).toBe("crashed");
    expect(h.errorReason).toBe("did-not-bind");
  });

  test("markStopping on unknown rid is a no-op (does not throw)", () => {
    const reg = createRunnerRegistry({ maxConcurrent: 4 });
    expect(() => reg.markStopping("nonexistent")).not.toThrow();
  });

  test("register() initializes suggestions as [] and provides a suggestionEvents emitter", () => {
    const reg = createRunnerRegistry({ maxConcurrent: 4 });
    const h = registerOne(reg);

    expect(Array.isArray(h.suggestions)).toBe(true);
    expect(h.suggestions).toHaveLength(0);
    expect(typeof h.suggestionEvents.on).toBe("function");
    expect(typeof h.suggestionEvents.emit).toBe("function");

    // Push + emit round-trip works (mirrors what the spawner does on detection).
    let received: unknown = null;
    h.suggestionEvents.on("suggestion", (s) => { received = s; });
    const sample = { kind: "install-dep" as const, framework: "bun", command: "bun install", hint: "x", ts: 1 };
    h.suggestions.push(sample);
    h.suggestionEvents.emit("suggestion", sample);
    expect(received).toEqual(sample);
  });
});
