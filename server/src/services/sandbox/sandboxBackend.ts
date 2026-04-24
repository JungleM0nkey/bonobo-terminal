/**
 * SandboxBackend — pluggable execution backend for the run_code tool.
 *
 * Two implementations live under this directory:
 *   - bwrapBackend.ts   — bubblewrap namespace sandbox (historical default)
 *   - smolvmBackend.ts  — SmolVM libkrun microVM (Phase 2 pilot)
 *
 * The run_code tool owns orchestration concerns (concurrency gate, tmpdir
 * lifecycle, script write, output-file copy, stale sweep, stdout/stderr
 * truncation, LLM heartbeat). Backends own sandbox-internal concerns:
 * build the invocation, spawn, read streams, enforce timeout, report
 * outcome. The interface is intentionally minimal.
 */

import type { Language } from "../../config/sandboxPolicy.js";

export interface SandboxExecOpts {
  /** Language of the user script. Determines interpreter + extension. */
  language: Language;
  /** Host path to the user's script file. Must already exist. */
  scriptPath: string;
  /** Host path to an empty scratch dir that will be exposed rw to the guest at /output. */
  scratchDir: string;
  /** Absolute host paths to input files. Mounted ro at /input/<basename>; duplicate basenames are disambiguated with _2, _3 … */
  inputs: string[];
  /** Project cwd. When `inputs` is empty, this is ro-mounted at /workspace. */
  cwd: string;
  /** Guest memory cap, MiB. Enforced differently per backend (bwrap uses systemd-run MemoryMax; smolvm uses VM mem cap). */
  memoryLimitMb: number;
  /** Timeout in milliseconds. Backend kills the sandbox when exceeded and returns `{timedOut: true}`. */
  timeoutMs: number;
}

export interface SandboxExecResult {
  /** Raw stdout. The caller truncates to the user's `max_output` setting. */
  stdout: string;
  /** Raw stderr. */
  stderr: string;
  /** Process exit code. For timeouts this is typically 137 (SIGKILL) or a backend-specific sentinel. */
  exitCode: number;
  /** True when the timeout kicked in. When true, treat `exitCode` as unreliable. */
  timedOut: boolean;
}

export interface SandboxBackend {
  /** Stable identifier; logged alongside every invocation. */
  readonly name: "bwrap" | "smolvm";
  execute(opts: SandboxExecOpts): Promise<SandboxExecResult>;
}

/**
 * Thrown by a backend when its OWN setup failed (binary missing, image pull
 * failed, mount validation failed, agent rootfs missing). The user's code
 * never ran. Callers may catch this and fall back to a different backend.
 *
 * Backends MUST NOT throw this for user-script failures (non-zero exit,
 * timeout, runtime errors) — those go through SandboxExecResult normally.
 */
export class SandboxSetupError extends Error {
  constructor(message: string, public readonly cause?: unknown) {
    super(message);
    this.name = "SandboxSetupError";
  }
}
