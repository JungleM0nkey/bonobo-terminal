/**
 * run_code — sandboxed code execution tool.
 *
 * Runs user-provided code snippets (Python, Bash, JavaScript, TypeScript)
 * inside a bubblewrap (bwrap) sandbox with:
 *   - Read-only filesystem except /output scratch dir
 *   - Sensitive file masking (.env, credentials, auth tokens)
 *   - Memory + timeout limits via systemd-run + kill timer
 *   - Concurrency cap (max 3 simultaneous sandboxes, FIFO queue depth 2)
 *   - Orphan PID tracking with cleanup on process exit
 */

import {
  mkdirSync,
  writeFileSync,
  readdirSync,
  statSync,
  copyFileSync,
  unlinkSync,
  rmSync,
  existsSync,
} from "fs";
import { join } from "path";
import { registerTool } from "../../services/tools/toolExecutor.js";
import {
  isSandboxAvailable,
  probeBwrap,
  validateInputPaths,
  buildBwrapArgs,
  buildSystemdRunPrefix,
  clampLimits,
  getAvailableLanguages,
  getExtension,
} from "../../config/sandboxPolicy.js";
import type { Language } from "../../config/sandboxPolicy.js";
import { llamaManager } from "../../services/llama/llamaManager.js";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { createLogger } from "../../utils/logger.js";
import { fireAndForget } from "../../utils/fireAndForget.js";
import { DOWNLOADS_DIR } from "../../config/paths.js";

const log = createLogger("run-code");

const MAX_STDERR = 5000;
const MAX_CONCURRENT = 3;
const MAX_QUEUE_DEPTH = 2;
const QUEUE_TIMEOUT_MS = 30_000;
const OUTPUT_DIR_NAME = ".bonobo-sandbox-output";
const STALE_OUTPUT_MS = 24 * 60 * 60 * 1000; // 24 hours

// ---------------------------------------------------------------------------
// Concurrency gate
// ---------------------------------------------------------------------------

let activeSandboxes = 0;

interface QueueEntry {
  resolve: () => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const waitQueue: QueueEntry[] = [];

function acquireSlot(): Promise<void> {
  if (activeSandboxes < MAX_CONCURRENT) {
    activeSandboxes++;
    return Promise.resolve();
  }

  if (waitQueue.length >= MAX_QUEUE_DEPTH) {
    return Promise.reject(
      new Error(
        `Sandbox queue full (${MAX_CONCURRENT} running, ${MAX_QUEUE_DEPTH} queued). Try again later.`,
      ),
    );
  }

  return new Promise<void>((res, rej) => {
    const timer = setTimeout(() => {
      const idx = waitQueue.findIndex((e) => e.resolve === res);
      if (idx !== -1) waitQueue.splice(idx, 1);
      rej(new Error("Sandbox queue timeout — waited 30s for a free slot."));
    }, QUEUE_TIMEOUT_MS);

    waitQueue.push({ resolve: res, reject: rej, timer });
  });
}

function releaseSlot(): void {
  if (waitQueue.length > 0) {
    const next = waitQueue.shift()!;
    clearTimeout(next.timer);
    // Keep activeSandboxes at the same count — the next waiter takes over
    next.resolve();
  } else {
    activeSandboxes--;
  }
}

// ---------------------------------------------------------------------------
// Orphan PID tracking
// ---------------------------------------------------------------------------

const activePids = new Set<number>();

process.on("exit", () => {
  for (const pid of activePids) {
    try {
      process.kill(pid, "SIGKILL");
    } catch { /* expected: process already dead */ }
  }
});

// ---------------------------------------------------------------------------
// Stale output cleanup (best-effort)
// ---------------------------------------------------------------------------

function sweepStaleOutputs(outputRoot: string): void {
  try {
    if (!existsSync(outputRoot)) return;
    const now = Date.now();
    for (const entry of readdirSync(outputRoot)) {
      const entryPath = join(outputRoot, entry);
      try {
        const st = statSync(entryPath);
        if (st.isDirectory() && now - st.mtimeMs > STALE_OUTPUT_MS) {
          rmSync(entryPath, { recursive: true, force: true });
          log.info(`Cleaned stale output dir: ${entryPath}`);
        }
      } catch { /* best-effort: stale dir stat/remove may fail */ }
    }
  } catch { /* best-effort: output root scan may fail */ }
}

// ---------------------------------------------------------------------------
// Probe bwrap at module load
// ---------------------------------------------------------------------------

fireAndForget(probeBwrap(), "bwrap-probe");

// ---------------------------------------------------------------------------
// Tool registration
// ---------------------------------------------------------------------------

registerTool("run_code", async (args, context) => {
  // ---- Validate sandbox availability ----
  // Await the probe if it hasn't completed yet (first request race)
  if (!isSandboxAvailable()) {
    await probeBwrap();
  }
  if (!isSandboxAvailable()) {
    return "Error: Sandbox is not available on this system. bubblewrap (bwrap) is required. Check kernel.unprivileged_userns_clone=1.";
  }

  // ---- Validate language ----
  const language = String(args.language ?? "").toLowerCase() as Language;
  const available = getAvailableLanguages();
  if (!available.includes(language)) {
    return `Error: Language "${language}" is not available. Supported: ${available.join(", ")}`;
  }

  // ---- Validate code ----
  const code = String(args.code ?? "");
  if (!code.trim()) {
    return "Error: code is required and must not be empty.";
  }

  // ---- Clamp resource limits ----
  const limits = clampLimits({
    timeout_s: typeof args.timeout_s === "number" ? args.timeout_s : undefined,
    max_output: typeof args.max_output === "number" ? args.max_output : undefined,
  });

  // ---- Validate input paths ----
  let validInputs: string[] = [];
  if (Array.isArray(args.inputs) && args.inputs.length > 0) {
    const allowedRoots = [context.cwd, "/tmp", DOWNLOADS_DIR];
    const validation = validateInputPaths(
      args.inputs.map(String),
      allowedRoots,
    );
    if (validation.invalid.length > 0) {
      const reasons = validation.invalid
        .map((e) => `  - ${e.path}: ${e.reason}`)
        .join("\n");
      return `Error: Invalid input paths:\n${reasons}`;
    }
    validInputs = validation.valid;
  }

  // ---- Acquire concurrency slot ----
  try {
    await acquireSlot();
  } catch (err) {
    return `Error: ${getErrorMessage(err)}`;
  }

  // Everything below runs with a slot acquired — releaseSlot() in finally.
  const startTime = Date.now();
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const tmpDir = `/tmp/bonobo-sandbox-${stamp}`;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let killTimer: ReturnType<typeof setTimeout> | undefined;
  let proc: ReturnType<typeof Bun.spawn> | undefined;

  try {
    // ---- Tmpdir setup ----
    mkdirSync(tmpDir, { recursive: true });
    const scriptFile = join(tmpDir, `script${getExtension(language)}`);
    const scratchDir = join(tmpDir, "scratch");
    mkdirSync(scratchDir, { recursive: true });
    writeFileSync(scriptFile, code, "utf-8");

    // ---- Sweep stale outputs (best-effort) ----
    const outputRoot = join(context.cwd, OUTPUT_DIR_NAME);
    sweepStaleOutputs(outputRoot);

    // ---- Build bwrap args ----
    const bwrapArgs = buildBwrapArgs({
      language,
      scriptPath: scriptFile,
      scratchDir,
      inputs: validInputs.length > 0 ? validInputs : undefined,
      cwd: context.cwd,
      memoryLimitMb: limits.memory_mb,
    });

    const systemdPrefix = buildSystemdRunPrefix(limits.memory_mb);

    const fullCmd = [...systemdPrefix, "bwrap", ...bwrapArgs];

    context.onProgress?.(`Running ${language} code in sandbox...`);
    log.info(`Sandbox exec: language=${language}, timeout=${limits.timeout_s}s, cmd=${fullCmd[0]}`);

    // ---- Spawn ----
    proc = Bun.spawn(fullCmd, {
      stdout: "pipe",
      stderr: "pipe",
      env: { PATH: "/usr/bin:/bin", HOME: "/tmp", LANG: "C.UTF-8", USER: "nobody" },
    });

    const pid = proc.pid;
    activePids.add(pid);

    // ---- Health heartbeat ----
    heartbeat = setInterval(() => llamaManager.markChunkReceived(), 10_000);

    // ---- Timeout kill ----
    let timedOut = false;
    killTimer = setTimeout(() => {
      timedOut = true;
      try {
        proc?.kill("SIGKILL");
      } catch { /* expected: process already dead */ }
      log.warn(`Sandbox PID ${pid} killed after ${limits.timeout_s}s timeout`);
    }, limits.timeout_s * 1000);

    // ---- Read stdout/stderr ----
    const stdoutStream = proc.stdout as ReadableStream<Uint8Array>;
    const stderrStream = proc.stderr as ReadableStream<Uint8Array>;
    const [rawStdout, rawStderr] = await Promise.all([
      new Response(stdoutStream).text(),
      new Response(stderrStream).text(),
    ]);

    const exitCode = await proc.exited;

    // Untrack PID
    activePids.delete(pid);

    // Truncate output
    let stdout = rawStdout;
    let stdoutTruncated = false;
    if (stdout.length > limits.max_output) {
      stdout = stdout.slice(0, limits.max_output);
      stdoutTruncated = true;
    }

    let stderr = rawStderr;
    let stderrTruncated = false;
    if (stderr.length > MAX_STDERR) {
      stderr = stderr.slice(0, MAX_STDERR);
      stderrTruncated = true;
    }

    // ---- Collect output files ----
    const outputFiles: Array<{ name: string; path: string; size: number }> = [];
    try {
      const scratchEntries = readdirSync(scratchDir);
      if (scratchEntries.length > 0) {
        // Create timestamped output directory
        const isoStamp = new Date().toISOString().replace(/[:.]/g, "-");
        const destDir = join(outputRoot, isoStamp);
        mkdirSync(destDir, { recursive: true });

        for (const entry of scratchEntries) {
          const srcPath = join(scratchDir, entry);
          const destPath = join(destDir, entry);
          try {
            const st = statSync(srcPath);
            if (st.isFile()) {
              // copyFileSync + unlinkSync instead of renameSync to handle
              // cross-device moves (/tmp tmpfs → project dir on disk)
              copyFileSync(srcPath, destPath);
              try { unlinkSync(srcPath); } catch { /* best-effort cleanup */ }
              outputFiles.push({
                name: entry,
                path: destPath,
                size: st.size,
              });
            }
          } catch (err) {
            log.warn(`Failed to move output file ${entry}: ${getErrorMessage(err)}`);
          }
        }
      }
    } catch (err) {
      log.warn(`scratch dir read failed: ${getErrorMessage(err)}`);
    }

    const durationMs = Date.now() - startTime;

    // Build result
    const result: Record<string, unknown> = {
      exit_code: exitCode,
      stdout: stdout || "(empty)",
      stderr: stderr || "(empty)",
      duration_ms: durationMs,
      output_files: outputFiles,
    };

    if (timedOut) {
      result.timeout = true;
      result.stderr = `[TIMEOUT] Process killed after ${limits.timeout_s}s.\n${stderr}`;
    }
    if (stdoutTruncated) {
      result.stdout_truncated = true;
    }
    if (stderrTruncated) {
      result.stderr_truncated = true;
    }

    log.info(
      `Sandbox finished: exit=${exitCode}, duration=${durationMs}ms, ` +
      `stdout=${rawStdout.length}B, stderr=${rawStderr.length}B, ` +
      `outputs=${outputFiles.length}`,
    );

    return JSON.stringify(result);
  } catch (err) {
    const errorMsg = getErrorMessage(err);
    log.error(`Sandbox error: ${errorMsg}`);
    return `Error: Sandbox execution failed: ${errorMsg}`;
  } finally {
    // ---- Cleanup ----
    if (heartbeat) clearInterval(heartbeat);
    if (killTimer) clearTimeout(killTimer);
    if (proc?.pid) activePids.delete(proc.pid);

    // Remove tmpdir (not output dir)
    try {
      rmSync(tmpDir, { recursive: true, force: true });
    } catch { /* best-effort: tmpdir cleanup */ }

    releaseSlot();
  }
});
