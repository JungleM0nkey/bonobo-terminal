/**
 * run_code — sandboxed code execution tool.
 *
 * Runs user-provided code snippets (Python, Bash, JavaScript, TypeScript)
 * through a pluggable sandbox backend (bwrap or smolvm — see
 * services/sandbox/*). Selection per-request via pickBackend(); auto mode
 * prefers smolvm when probe passes. SmolVM setup errors trigger transparent
 * fallback to bwrap for the same call so UX stays uninterrupted.
 *
 * runCode owns: arg validation, concurrency gate, tmpdir lifecycle, script
 * write, output-file copy from scratchDir to .bonobo-sandbox-output, stdout
 * truncation, LLM heartbeat. Backends own everything else.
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
  validateInputPaths,
  clampLimits,
  getAvailableLanguages,
  getExtension,
} from "../../config/sandboxPolicy.js";
import type { Language } from "../../config/sandboxPolicy.js";
import { llamaManager } from "../../services/llama/llamaManager.js";
import { getErrorMessage } from "../../utils/errorMessage.js";
import { createLogger } from "../../utils/logger.js";
import { DOWNLOADS_DIR } from "../../config/paths.js";
import { executeWithFallback } from "../../services/sandbox/dispatcher.js";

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
// Tool registration
// ---------------------------------------------------------------------------

registerTool("run_code", async (args, context) => {
  // Backend availability is checked inside executeWithFallback() via
  // pickBackend(); we only block here if BOTH backends are unavailable.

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

    context.onProgress?.(`Running ${language} code in sandbox...`);

    // ---- Health heartbeat ----
    heartbeat = setInterval(() => llamaManager.markChunkReceived(), 10_000);

    // ---- Execute via backend (with transparent fallback) ----
    const outcome = await executeWithFallback({
      language,
      scriptPath: scriptFile,
      scratchDir,
      inputs: validInputs,
      cwd: context.cwd,
      memoryLimitMb: limits.memory_mb,
      timeoutMs: limits.timeout_s * 1000,
    });
    const backendUsed = outcome.backendUsed;
    const fallbackReason = outcome.fallbackReason;
    log.info(`Sandbox exec: language=${language}, timeout=${limits.timeout_s}s, backend=${backendUsed}${fallbackReason ? ` (fallback: ${fallbackReason})` : ""}`);
    const { stdout: rawStdout, stderr: rawStderr, exitCode, timedOut } = outcome.result;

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
      backend_used: backendUsed,
    };
    if (fallbackReason) {
      result.backend_fallback_reason = fallbackReason;
    }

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

    // Remove tmpdir (not output dir)
    try {
      rmSync(tmpDir, { recursive: true, force: true });
    } catch { /* best-effort: tmpdir cleanup */ }

    releaseSlot();
  }
});
