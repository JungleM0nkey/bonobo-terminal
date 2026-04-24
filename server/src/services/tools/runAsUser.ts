export interface SandboxResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

const MAX_OUTPUT = 1024 * 1024; // 1MB

async function readLimited(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
  onLine?: (line: string) => void,
): Promise<string> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let totalSize = 0;
  let truncated = false;
  const lineDecoder = onLine ? new TextDecoder() : null;
  let lineBuf = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalSize += value.length;
      if (totalSize > maxBytes) {
        chunks.push(value.subarray(0, value.length - (totalSize - maxBytes)));
        truncated = true;
        break;
      }
      chunks.push(value);

      // Stream lines to callback in real-time (for progress reporting)
      if (onLine && lineDecoder) {
        lineBuf += lineDecoder.decode(value, { stream: true });
        let nlIdx: number;
        while ((nlIdx = lineBuf.indexOf("\n")) !== -1) {
          const line = lineBuf.slice(0, nlIdx);
          lineBuf = lineBuf.slice(nlIdx + 1);
          if (line) onLine(line);
        }
        // yt-dlp uses \r for progress updates (no newline)
        let crIdx: number;
        while ((crIdx = lineBuf.indexOf("\r")) !== -1) {
          const line = lineBuf.slice(0, crIdx);
          lineBuf = lineBuf.slice(crIdx + 1);
          if (line) onLine(line);
        }
      }
    }
  } finally {
    // Flush remaining line buffer
    if (onLine && lineBuf.trim()) onLine(lineBuf.trim());
    reader.releaseLock();
  }

  const decoder = new TextDecoder();
  const text = chunks.map(c => decoder.decode(c, { stream: true })).join("") + decoder.decode();
  return truncated ? text + "\n[output truncated at 1MB]" : text;
}

/**
 * Kill a process and all its children.
 * Uses SIGKILL to ensure pipeline child processes don't survive.
 */
function killProcessTree(pid: number): void {
  try {
    // Kill child processes first (pkill -KILL -P $pid)
    Bun.spawnSync(["pkill", "-KILL", "-P", String(pid)], {
      stdout: "ignore",
      stderr: "ignore",
    });
  } catch {
    // pkill may fail if no children exist
  }
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    // Already dead
  }
}

/** `\bsudo\b` — used by both runAsUser callers and the runShell auto-picker. */
export const SUDO_RE = /\bsudo\b/;

/** True if the command invokes sudo. Sudo bypasses the bwrap sandbox path because `--cap-drop ALL` is incompatible with sudo's privilege escalation. */
export function looksLikeSudo(command: string): boolean {
  return SUDO_RE.test(command);
}

/**
 * Direct (unsandboxed) command execution.
 *
 * Used directly only when sudo is required (cap-drop incompatible) or bwrap is unavailable.
 * Otherwise prefer `runShell()`, which auto-picks between this path and `runAsUserSandboxed`.
 *
 * The approval flow in toolExecutor.ts is the safety gate for both paths.
 */
export async function runAsUser(
  command: string,
  opts: { cwd: string; timeout?: number; stdin?: string; onStdout?: (line: string) => void }
): Promise<SandboxResult> {
  const timeoutMs = opts.timeout ?? 30000;

  const proc = Bun.spawn(["bash", "-c", command], {
    cwd: opts.cwd,
    stdin: opts.stdin !== undefined ? "pipe" : "ignore",
    stdout: "pipe",
    stderr: "pipe",
    env: {
      ...process.env,
      TERM: "xterm-256color",
    },
  });

  // Write stdin data and close the pipe.
  // Bun's proc.stdin is a FileSink, not a standard WritableStream.
  if (opts.stdin !== undefined && proc.stdin) {
    const sink = proc.stdin as unknown as { write(data: Uint8Array): number; end(): void };
    sink.write(new TextEncoder().encode(opts.stdin));
    sink.end();
  }

  // Kill the entire process tree on timeout — pipelines like
  // `du | sort | head` survive a simple SIGTERM to the parent bash.
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    killProcessTree(proc.pid);
  }, timeoutMs);

  const hardDeadline = timeoutMs + 5000;
  const deadlineTimers: ReturnType<typeof setTimeout>[] = [];
  const [stdout, stderr] = await Promise.all([
    Promise.race([
      readLimited(proc.stdout as ReadableStream<Uint8Array>, MAX_OUTPUT, opts.onStdout),
      new Promise<string>((resolve) => {
        deadlineTimers.push(setTimeout(() => resolve("[output timed out]"), hardDeadline));
      }),
    ]),
    Promise.race([
      readLimited(proc.stderr as ReadableStream<Uint8Array>, MAX_OUTPUT),
      new Promise<string>((resolve) => {
        deadlineTimers.push(setTimeout(() => resolve(""), hardDeadline));
      }),
    ]),
  ]);

  const exitCode = await Promise.race([
    proc.exited,
    new Promise<number>((resolve) => {
      deadlineTimers.push(setTimeout(() => resolve(timedOut ? 124 : 1), hardDeadline));
    }),
  ]);
  clearTimeout(timer);
  for (const t of deadlineTimers) clearTimeout(t);

  return {
    stdout,
    stderr: timedOut && !stderr ? "[command timed out]" : stderr,
    exitCode,
  };
}
