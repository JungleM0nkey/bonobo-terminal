// server/src/__tests__/services/projectRunner/runnerSpawner.live.ts
import { describe, test, expect, afterAll } from "bun:test";
import { resolve } from "path";
import { mkdtempSync, readFileSync, existsSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { createRunnerRegistry } from "../../../services/projectRunner/runnerRegistry.js";
import { startRunner, stopRunner } from "../../../services/projectRunner/runnerSpawner.js";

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

  test("stopRunner delivers SIGTERM through bwrap's --unshare-pid namespace", async () => {
    // Strategy: spawn a bash that installs a SIGTERM trap which writes a
    // sentinel into a tmpfile mounted rw into the sandbox cwd. Then stopRunner
    // → SIGTERM should reach the trap (proving the signal traversed the PID
    // namespace) before the bash exits and the sandbox tears down.
    //
    // We point the runner's cwd at a fresh tmpdir so the bwrap rw-bind covers
    // the path we want to write into. The trap writes to "./termsig" (relative
    // to cwd) so we don't have to wrestle with bwrap's tmpfs $HOME.
    const cwd = mkdtempSync(join(tmpdir(), "sigterm-bwrap-"));
    const sentinelPath = join(cwd, "termsig");

    try {
      const handle = await startRunner(
        {
          id: "sigterm-live",
          projectId: "sigterm-live",
          name: "sigterm-trap",
          command:
            // Bind to $PORT so the runner reports "running"; trap SIGTERM to
            // write the sentinel and exit. `python3 -m http.server` is on
            // every test host that has python; fall back to a Bun.serve loop
            // if needed. We use bash's read loop so the script idles cheaply.
            `trap 'echo TERMRECEIVED > ./termsig; exit 143' TERM; ` +
            `bun -e 'Bun.serve({port:Number(process.env.PORT),fetch:()=>new Response("ok")})' & ` +
            `wait $!`,
          env: {},
          createdAt: 0,
          updatedAt: 0,
        },
        { id: "sigterm-live", cwd } as any,
        { registry, bindTimeoutMs: 15_000 },
      );

      // Wait for the inner bun.serve to bind so we know the bash trap is armed.
      await registry.waitForStatus(handle.rid, "running", 15_000);

      // Stop the runner — sends SIGTERM to the setsid PGID. The signal must
      // traverse bwrap's PID namespace and reach the inner bash trap.
      registry.markStopping(handle.rid);
      await stopRunner(handle.rid, { registry });

      // Tail the sentinel for up to 3s. Filesystem visibility after sandbox
      // teardown can lag the process exit by a microtask on some kernels.
      const deadline = Date.now() + 3000;
      let saw = "";
      while (Date.now() < deadline) {
        if (existsSync(sentinelPath)) {
          saw = readFileSync(sentinelPath, "utf8");
          if (saw.includes("TERMRECEIVED")) break;
        }
        await Bun.sleep(50);
      }
      expect(saw).toContain("TERMRECEIVED");
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});
