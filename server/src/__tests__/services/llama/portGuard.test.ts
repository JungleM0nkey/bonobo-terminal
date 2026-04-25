/**
 * Unit tests for portGuard — port detection, killing, and cleanup utilities.
 *
 * All external calls (Bun.spawn, fetch, process.kill) are mocked to keep tests
 * fast and deterministic.
 */
import { describe, it, expect, beforeEach, afterEach, spyOn } from "bun:test";
import {
  isLlamaPortActive,
  findPidsOnPort,
  killByPort,
  waitForPortFree,
  ensurePortFree,
} from "../../../services/llama/process/portGuard.js";

// ---------------------------------------------------------------------------
// Helpers — mock Bun.spawn to return controlled stdout text
// ---------------------------------------------------------------------------

function mockSpawn(stdout: string, exitCode = 0) {
  return spyOn(Bun, "spawn").mockImplementation((() => ({
    stdout: new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(stdout));
        controller.close();
      },
    }),
    stderr: new ReadableStream({ start(c) { c.close(); } }),
    exited: Promise.resolve(exitCode),
  })) as any);
}

function mockSpawnThrow() {
  return spyOn(Bun, "spawn").mockImplementation((() => {
    throw new Error("command not found");
  }) as any);
}

// ---------------------------------------------------------------------------
// isLlamaPortActive
// ---------------------------------------------------------------------------

describe("isLlamaPortActive", () => {
  let fetchSpy: ReturnType<typeof spyOn>;

  afterEach(() => {
    fetchSpy?.mockRestore();
  });

  it("returns true when health endpoint responds", async () => {
    fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("OK", { status: 200 }),
    );

    expect(await isLlamaPortActive(8080)).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("returns false when fetch throws (connection refused)", async () => {
    fetchSpy = spyOn(globalThis, "fetch").mockRejectedValue(
      new Error("Connection refused"),
    );

    expect(await isLlamaPortActive(8080)).toBe(false);
  });

  it("passes the correct URL with the given port", async () => {
    fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("OK", { status: 200 }),
    );

    await isLlamaPortActive(3000);

    const calledUrl = (fetchSpy.mock.calls[0] as any[])[0];
    expect(calledUrl).toBe("http://localhost:3000/health");
  });
});

// ---------------------------------------------------------------------------
// findPidsOnPort
// ---------------------------------------------------------------------------

describe("findPidsOnPort", () => {
  let spawnSpy: ReturnType<typeof spyOn>;

  afterEach(() => {
    spawnSpy?.mockRestore();
  });

  it("returns PIDs from lsof output", async () => {
    spawnSpy = mockSpawn("1234\n5678\n");

    const pids = await findPidsOnPort(8080);
    expect(pids).toEqual([1234, 5678]);
  });

  it("returns single PID from lsof", async () => {
    spawnSpy = mockSpawn("42\n");

    const pids = await findPidsOnPort(8080);
    expect(pids).toEqual([42]);
  });

  it("returns empty array when lsof returns empty output", async () => {
    spawnSpy = mockSpawn("");

    const pids = await findPidsOnPort(8080);
    expect(pids).toEqual([]);
  });

  it("falls back to fuser when lsof returns no PIDs", async () => {
    let callCount = 0;
    spawnSpy = spyOn(Bun, "spawn").mockImplementation(((_cmd: string[]) => {
      callCount++;
      const text = callCount === 1 ? "" : "9999\n"; // lsof empty, fuser returns PID
      return {
        stdout: new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode(text));
            controller.close();
          },
        }),
        stderr: new ReadableStream({ start(c) { c.close(); } }),
        exited: Promise.resolve(0),
      };
    }) as any);

    const pids = await findPidsOnPort(8080);
    expect(pids).toEqual([9999]);
    expect(callCount).toBe(2); // lsof + fuser
  });

  it("returns empty array when both lsof and fuser fail", async () => {
    spawnSpy = mockSpawnThrow();

    const pids = await findPidsOnPort(8080);
    expect(pids).toEqual([]);
  });

  it("filters out non-numeric entries from output", async () => {
    spawnSpy = mockSpawn("1234\nfoo\n5678\n");

    const pids = await findPidsOnPort(8080);
    expect(pids).toEqual([1234, 5678]);
  });

  it("passes correct lsof arguments", async () => {
    spawnSpy = mockSpawn("100\n");

    await findPidsOnPort(9090);

    const args = (spawnSpy.mock.calls[0] as any[])[0];
    expect(args).toEqual(["lsof", "-ti", "tcp:9090"]);
  });
});

// ---------------------------------------------------------------------------
// killByPort
// ---------------------------------------------------------------------------

describe("killByPort", () => {
  let spawnSpy: ReturnType<typeof spyOn>;
  let killSpy: ReturnType<typeof spyOn>;

  beforeEach(() => {
    killSpy = spyOn(process, "kill").mockImplementation((() => {}) as any);
  });

  afterEach(() => {
    spawnSpy?.mockRestore();
    killSpy?.mockRestore();
  });

  it("returns null when no PIDs found on port", async () => {
    spawnSpy = mockSpawn("");

    const result = await killByPort(8080, { graceMs: 0 });
    expect(result).toBeNull();
    expect(killSpy).not.toHaveBeenCalled();
  });

  it("returns the first PID after killing", async () => {
    spawnSpy = mockSpawn("1234\n");

    const result = await killByPort(8080, { graceMs: 0 });
    expect(result).toBe(1234);
  }, 10_000);

  it("sends SIGTERM to all discovered PIDs", async () => {
    spawnSpy = mockSpawn("111\n222\n");

    await killByPort(8080, { graceMs: 0 });

    // SIGTERM calls
    const sigtermCalls = killSpy.mock.calls.filter(
      (c: any) => c[1] === "SIGTERM",
    );
    expect(sigtermCalls.length).toBe(2);
    expect(sigtermCalls[0][0]).toBe(111);
    expect(sigtermCalls[1][0]).toBe(222);
  }, 10_000);

  it("sends SIGKILL to survivors after grace period", async () => {
    // Make process.kill(pid, 0) succeed (process still alive) for alive-check,
    // then accept SIGKILL
    killSpy.mockRestore();
    killSpy = spyOn(process, "kill").mockImplementation((() => {
      // All calls succeed — process is "alive"
    }) as any);

    spawnSpy = mockSpawn("555\n");

    await killByPort(8080, { graceMs: 0 });

    // Should have: SIGTERM(555), kill(555, 0) alive-check, SIGKILL(555)
    const sigkillCalls = killSpy.mock.calls.filter(
      (c: any) => c[1] === "SIGKILL",
    );
    expect(sigkillCalls.length).toBe(1);
    expect(sigkillCalls[0][0]).toBe(555);
  }, 10_000);

  it("handles already-dead process gracefully (no throw)", async () => {
    killSpy.mockRestore();
    killSpy = spyOn(process, "kill").mockImplementation(((_pid: number, sig: any) => {
      if (sig === 0 || sig === "SIGKILL") throw new Error("ESRCH: no such process");
    }) as any);

    spawnSpy = mockSpawn("777\n");

    // Should not throw even though kill(pid, 0) throws
    const result = await killByPort(8080, { graceMs: 0 });
    expect(result).toBe(777);
  }, 10_000);
});

// ---------------------------------------------------------------------------
// waitForPortFree
// ---------------------------------------------------------------------------

describe("waitForPortFree", () => {
  let fetchSpy: ReturnType<typeof spyOn>;

  afterEach(() => {
    fetchSpy?.mockRestore();
  });

  it("resolves immediately when port is already free", async () => {
    fetchSpy = spyOn(globalThis, "fetch").mockRejectedValue(
      new Error("Connection refused"),
    );

    await waitForPortFree(8080); // should not throw
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("resolves after port becomes free on a subsequent poll", async () => {
    let callCount = 0;
    fetchSpy = spyOn(globalThis, "fetch").mockImplementation((() => {
      callCount++;
      if (callCount <= 2) return Promise.resolve(new Response("OK"));
      return Promise.reject(new Error("Connection refused"));
    }) as any);

    await waitForPortFree(8080);
    expect(callCount).toBe(3); // busy, busy, free
  });

  it("throws when port stays occupied past timeout", async () => {
    fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("OK", { status: 200 }),
    );

    await expect(
      waitForPortFree(8080, { pollMs: 1, timeoutMs: 50 }),
    ).rejects.toThrow(/Port 8080 still in use/);
  }, 15_000); // injected timeoutMs is 50ms, large test timeout kept as safety margin
});

// ---------------------------------------------------------------------------
// ensurePortFree
// ---------------------------------------------------------------------------

describe("ensurePortFree", () => {
  let fetchSpy: ReturnType<typeof spyOn>;
  let spawnSpy: ReturnType<typeof spyOn>;
  let killSpy: ReturnType<typeof spyOn>;

  afterEach(() => {
    fetchSpy?.mockRestore();
    spawnSpy?.mockRestore();
    killSpy?.mockRestore();
  });

  it("returns immediately when port is already free", async () => {
    fetchSpy = spyOn(globalThis, "fetch").mockRejectedValue(
      new Error("Connection refused"),
    );

    await ensurePortFree(8080, { graceMs: 0, pollMs: 1, timeoutMs: 50 }); // should resolve without killing anything
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("kills stale process and waits for port to free", async () => {
    let fetchCount = 0;
    fetchSpy = spyOn(globalThis, "fetch").mockImplementation((() => {
      fetchCount++;
      // First call: port active (ensurePortFree check)
      // Second call: still active (waitForPortFree poll 1)
      // Third call: free (waitForPortFree poll 2)
      if (fetchCount <= 2) return Promise.resolve(new Response("OK"));
      return Promise.reject(new Error("Connection refused"));
    }) as any);

    spawnSpy = mockSpawn("4321\n");
    killSpy = spyOn(process, "kill").mockImplementation(((_pid: number, sig: any) => {
      if (sig === 0) throw new Error("ESRCH");
    }) as any);

    await ensurePortFree(8080, { graceMs: 0, pollMs: 1, timeoutMs: 50 });

    // verify process.kill was called with SIGTERM
    const sigtermCalls = killSpy.mock.calls.filter(
      (c: any) => c[1] === "SIGTERM",
    );
    expect(sigtermCalls.length).toBe(1);
    expect(sigtermCalls[0][0]).toBe(4321);
  }, 10_000);

  it("throws if port never becomes free after killing", async () => {
    fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("OK", { status: 200 }),
    );

    spawnSpy = mockSpawn("9999\n");
    killSpy = spyOn(process, "kill").mockImplementation(((_pid: number, sig: any) => {
      if (sig === 0) throw new Error("ESRCH"); // dead after SIGKILL phase
    }) as any);

    // Injected fast timers: 0ms grace + 50ms wait timeout
    await expect(
      ensurePortFree(8080, { graceMs: 0, pollMs: 1, timeoutMs: 50 }),
    ).rejects.toThrow(/Port 8080 still in use/);
  }, 25_000); // large test timeout kept as safety margin
});
