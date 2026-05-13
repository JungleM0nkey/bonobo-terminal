// server/src/__tests__/services/projectRunner/runnerSpawner.live.ts
import { describe, test, expect, afterAll } from "bun:test";
import { resolve } from "path";
import { createRunnerRegistry } from "../../../services/projectRunner/runnerRegistry.js";
import { startRunner } from "../../../services/projectRunner/runnerSpawner.js";

const HAS_BWRAP = await Bun.$`which bwrap`.quiet().nothrow().then((r) => r.exitCode === 0);
if (!HAS_BWRAP) {
  throw new Error("bwrap required for live test — install bubblewrap or run via `bun run test:live`");
}

describe("runnerSpawner live (real `bun run dev` against host src/)", () => {
  const registry = createRunnerRegistry({ maxConcurrent: 2 });

  afterAll(async () => {
    await registry.shutdownAll();
  });

  test("`bun run dev` reaches running and serves /", async () => {
    // Resolve to the bonobo-terminal frontend workspace (src/) from this test file's location
    const srcCwd = resolve(import.meta.dir, "..", "..", "..", "..", "..", "src");

    const handle = await startRunner(
      {
        id: "live",
        projectId: "live",
        name: "host-vite",
        command: "bun run dev",
        env: {},
        createdAt: 0,
        updatedAt: 0,
      },
      { id: "live", cwd: srcCwd } as any,
      { registry, bindTimeoutMs: 30_000 },
    );

    await registry.waitForStatus(handle.rid, "running", 30_000);
    expect(handle.port).toBeGreaterThan(0);

    const res = await fetch(`http://127.0.0.1:${handle.port}/`);
    expect(res.ok).toBe(true);
  });
});
