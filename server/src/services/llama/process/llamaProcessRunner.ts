/**
 * Process-level utilities extracted from llamaManager.
 *
 * Contains rate-limited output piping, crash-pattern matching,
 * exit-code mapping, and adopted-process polling.
 */

import { createLogger } from "../../../utils/logger.js";

const log = createLogger("llama-process");

/** Map common exit codes to human-readable signal names. */
export const EXIT_CODE_SIGNALS: Record<number, string> = {
  0: "clean exit",
  134: "SIGABRT",
  137: "SIGKILL",
  139: "SIGSEGV",
  143: "SIGTERM",
};

/** Pattern matching crash-indicator lines on stderr that should be promoted to warn. */
export const STDERR_CRASH_PATTERN =
  /\b(error|fatal|abort|segfault|assert|CUDA error|illegal memory)\b/i;

/**
 * Pipe child process output with rate limiting to prevent backpressure.
 * If the child produces more than `maxLinesPerSec` lines/sec, excess
 * lines are dropped and a periodic summary is logged instead.
 */
export async function pipeOutput(
  stream: ReadableStream<Uint8Array> | null,
  label: string,
  maxLinesPerSec = 200,
): Promise<void> {
  if (!stream) return;
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let lineCount = 0;
  let droppedCount = 0;
  let windowStart = Date.now();

  let remainder = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const text = remainder + decoder.decode(value, { stream: true });
      const parts = text.split("\n");
      remainder = parts.pop() ?? ""; // last element may be incomplete
      for (const line of parts) {
        if (!line.trim()) continue;

        const now = Date.now();
        if (now - windowStart >= 1000) {
          // New second -- flush drop summary and reset counters
          if (droppedCount > 0) {
            log.warn(`[${label}] (dropped ${droppedCount} lines due to output flood)`);
            droppedCount = 0;
          }
          lineCount = 0;
          windowStart = now;
        }

        lineCount++;
        // Always log crash-pattern lines regardless of rate limit
        if (label === "stderr" && STDERR_CRASH_PATTERN.test(line)) {
          log.warn(`[${label}] ${line}`);
        } else if (lineCount <= maxLinesPerSec) {
          log.debug(`[${label}] ${line}`);
        } else {
          droppedCount++;
        }
      }
    }
    // Process any final partial line
    if (remainder.trim()) {
      if (label === "stderr" && STDERR_CRASH_PATTERN.test(remainder)) {
        log.warn(`[${label}] ${remainder}`);
      } else {
        log.debug(`[${label}] ${remainder}`);
      }
    }
  } catch {
    // Stream closed
  } finally {
    if (droppedCount > 0) {
      log.warn(`[${label}] (dropped ${droppedCount} lines due to output flood)`);
    }
    reader.releaseLock();
  }
}

/**
 * Start polling /proc/<pid> every `intervalMs` to detect when an adopted
 * process dies.  Returns a cleanup function that stops polling.
 */
export function startAdoptedPollLoop(
  pid: number,
  intervalMs: number,
  onDeath: () => void,
): () => void {
  const timer = setInterval(() => {
    try {
      process.kill(pid, 0); // throws if process is dead
    } catch {
      clearInterval(timer);
      onDeath();
    }
  }, intervalMs);
  return () => clearInterval(timer);
}
