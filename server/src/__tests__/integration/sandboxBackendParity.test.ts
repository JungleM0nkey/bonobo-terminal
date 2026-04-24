/**
 * Cross-backend parity smoke — same script through both backends, identical
 * stdout/exit. Guards against regressions during the dual-backend window.
 *
 * Skips cleanly when either backend is unavailable (bwrap probe or smolvm
 * probe fails), so the test is safe to run in CI regardless of host config.
 */

import { describe, it, expect } from "bun:test";
import { mkdirSync, writeFileSync, rmSync } from "fs";
import { join } from "path";
import { BwrapBackend } from "../../services/sandbox/bwrapBackend.js";
import { SmolVmBackend } from "../../services/sandbox/smolvmBackend.js";
import { probeBwrap } from "../../config/sandboxPolicy.js";
import { probeSmolvm } from "../../services/sandbox/probe.js";

// Probe at module load so skipIf reads the right values.
const bwrapAvailable = await probeBwrap();
const smolvmAvailable = await probeSmolvm();

// Bonus check: BwrapBackend uses systemd-run --scope when available, which
// requires a working user-level systemd D-Bus connection. On hosts where the
// user session is degraded ("Failed to start transient scope unit: Access
// denied"), bwrap runs fail at the systemd layer. Detect by trying a trivial
// scope and skip if denied — the parity assertion is meaningless without a
// working bwrap path.
async function systemdScopeWorks(): Promise<boolean> {
  // Mirror buildSystemdRunPrefix exactly (no --user, with -p MemoryMax) so we
  // catch the same DBus permission state the real backend would hit.
  try {
    const proc = Bun.spawn(
      ["systemd-run", "--scope", "--quiet", "-p", "MemoryMax=64M", "--", "/usr/bin/true"],
      { stdout: "ignore", stderr: "ignore" },
    );
    const exit = await proc.exited;
    return exit === 0;
  } catch {
    return false;
  }
}
const systemdOk = await systemdScopeWorks();

const bothAvailable = bwrapAvailable && smolvmAvailable && systemdOk;

if (!bothAvailable) {
  console.log(`[parity.test] skipping — bwrap=${bwrapAvailable} smolvm=${smolvmAvailable} systemd-scope=${systemdOk}`);
}

function makeTmp(ext: string, body: string) {
  const dir = `/tmp/sandbox-parity-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const scratch = join(dir, "scratch");
  mkdirSync(scratch, { recursive: true });
  const scriptPath = join(dir, `script${ext}`);
  writeFileSync(scriptPath, body);
  return {
    scriptPath, scratch,
    cleanup: () => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* best-effort */ } },
  };
}

describe("SandboxBackend parity (bwrap vs smolvm)", () => {
  const cases = [
    { language: "python" as const, ext: ".py", body: "print('hi', 2 + 2)\n",     want: "hi 4\n" },
    { language: "bash" as const,   ext: ".sh", body: "echo hi $((3+3))\n",        want: "hi 6\n" },
    { language: "javascript" as const, ext: ".js", body: "console.log('hi', 5+5);\n", want: "hi 10\n" },
    { language: "typescript" as const, ext: ".ts", body: "const x: number = 7+7; console.log('hi', x);\n", want: "hi 14\n" },
  ];

  for (const c of cases) {
    it.skipIf(!bothAvailable)(`${c.language}: bwrap and smolvm produce matching stdout`, async () => {
      const t = makeTmp(c.ext, c.body);
      try {
        const opts = {
          language: c.language,
          scriptPath: t.scriptPath,
          scratchDir: t.scratch,
          inputs: [],
          cwd: "/tmp",
          memoryLimitMb: 256,
          timeoutMs: 60_000,
        };
        const bwrapResult = await new BwrapBackend().execute(opts);
        const smolvmResult = await new SmolVmBackend().execute(opts);

        expect(bwrapResult.exitCode).toBe(0);
        expect(smolvmResult.exitCode).toBe(0);
        expect(bwrapResult.timedOut).toBe(false);
        expect(smolvmResult.timedOut).toBe(false);

        // Exact stdout equality is the parity guarantee we want.
        expect(smolvmResult.stdout).toBe(bwrapResult.stdout);
        expect(bwrapResult.stdout).toBe(c.want);
      } finally { t.cleanup(); }
    }, 180_000);
  }
});
