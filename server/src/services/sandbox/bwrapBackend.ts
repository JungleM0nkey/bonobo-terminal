/**
 * BwrapBackend — bubblewrap namespace sandbox for run_code.
 *
 * This code was extracted verbatim from tools/core/runCode.ts (Phase 2 B5).
 * It owns only the sandbox-execution concerns: build argv, spawn with memory
 * cap via systemd-run, enforce timeout via parent-side SIGKILL, capture
 * stdout/stderr, return outcome. Concurrency gating, tmpdir lifecycle, LLM
 * heartbeat, output-file copy, and stdout truncation stay in runCode.ts.
 */

import { buildBwrapArgs, buildSystemdRunPrefix } from "../../config/sandboxPolicy.js";
import { createLogger } from "../../utils/logger.js";
import type { SandboxBackend, SandboxExecOpts, SandboxExecResult } from "./sandboxBackend.js";
import { trackPid, untrackPid } from "./pidTracker.js";

const log = createLogger("sandbox-bwrap");

/**
 * Hardcoded guest env. Matches the historical runCode.ts values.
 * PATH is minimal; HOME=/tmp because the sandbox has only a tmpfs there;
 * USER=nobody because we drop all caps and run as the current user id
 * mapped to a new userns — the sandbox itself treats us as "nobody".
 */
const GUEST_ENV = {
  PATH: "/usr/bin:/bin",
  HOME: "/tmp",
  LANG: "C.UTF-8",
  USER: "nobody",
} as const;

export class BwrapBackend implements SandboxBackend {
  readonly name = "bwrap" as const;

  async execute(opts: SandboxExecOpts): Promise<SandboxExecResult> {
    const bwrapArgs = buildBwrapArgs({
      language: opts.language,
      scriptPath: opts.scriptPath,
      scratchDir: opts.scratchDir,
      inputs: opts.inputs.length > 0 ? opts.inputs : undefined,
      cwd: opts.cwd,
    });
    // Memory cap is applied by systemd-run on the launcher (next line), not
    // via bwrap — there is no bwrap flag for cgroup limits.

    const systemdPrefix = buildSystemdRunPrefix(opts.memoryLimitMb);
    const fullCmd = [...systemdPrefix, "bwrap", ...bwrapArgs];

    log.info(`spawn: language=${opts.language} timeoutMs=${opts.timeoutMs} memMb=${opts.memoryLimitMb} launcher=${fullCmd[0]}`);

    const proc = Bun.spawn(fullCmd, {
      stdout: "pipe",
      stderr: "pipe",
      env: GUEST_ENV,
    });

    const pid = proc.pid;
    trackPid(pid);

    let timedOut = false;
    const killTimer = setTimeout(() => {
      timedOut = true;
      try {
        proc.kill("SIGKILL");
      } catch { /* expected: process already dead */ }
      log.warn(`killed PID ${pid} after ${opts.timeoutMs}ms timeout`);
    }, opts.timeoutMs);

    try {
      const stdoutStream = proc.stdout as ReadableStream<Uint8Array>;
      const stderrStream = proc.stderr as ReadableStream<Uint8Array>;
      const [stdout, stderr] = await Promise.all([
        new Response(stdoutStream).text(),
        new Response(stderrStream).text(),
      ]);
      const exitCode = await proc.exited;

      return { stdout, stderr, exitCode, timedOut };
    } finally {
      clearTimeout(killTimer);
      untrackPid(pid);
    }
  }
}
