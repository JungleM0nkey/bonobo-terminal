import { existsSync } from "fs";

export interface SandboxResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

const MAX_OUTPUT = 1024 * 1024; // 1MB

async function readLimited(stream: ReadableStream<Uint8Array>, maxBytes: number): Promise<string> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let totalSize = 0;
  let truncated = false;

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
    }
  } finally {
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

/**
 * Execute a command in a bubblewrap (bwrap) sandbox.
 *
 * Sandbox provides:
 * - Read-only root filesystem
 * - Writable CWD
 * - No network access
 * - Isolated process namespace
 * - Auto-terminate with parent
 */
export async function runSandboxed(
  command: string,
  opts: { cwd: string; timeout?: number; allowNetwork?: boolean }
): Promise<SandboxResult> {
  const timeoutMs = opts.timeout ?? 30000;

  const args = [
    "bwrap",
    // Mount only essential system directories (not entire FS)
    "--ro-bind", "/usr", "/usr",
    "--ro-bind", "/bin", "/bin",
    "--ro-bind", "/lib", "/lib",
    // Writable CWD
    "--bind", opts.cwd, opts.cwd,
    "--tmpfs", "/tmp",
    "--dev", "/dev",
    "--proc", "/proc",
    "--die-with-parent",
    "--new-session",
  ];

  // Conditionally bind /lib64 and linker cache if they exist
  const conditionalBinds: string[] = [];
  for (const p of ["/lib64", "/etc/alternatives", "/etc/ld.so.cache", "/etc/ld.so.conf"]) {
    if (existsSync(p)) {
      conditionalBinds.push("--ro-bind", p, p);
    }
  }
  if (conditionalBinds.length > 0) {
    const dieIdx = args.indexOf("--die-with-parent");
    args.splice(dieIdx, 0, ...conditionalBinds);
  }

  // Network isolation (default: blocked)
  if (!opts.allowNetwork) {
    args.push("--unshare-net");
  }

  args.push("--", "bash", "-c", command);

  const proc = Bun.spawn(args, {
    cwd: opts.cwd,
    stdout: "pipe",
    stderr: "pipe",
    env: {
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      HOME: opts.cwd,
      TERM: "xterm-256color",
      LANG: process.env.LANG ?? "en_US.UTF-8",
      USER: process.env.USER ?? "",
    },
  });

  // Timeout: kill the entire process tree (not just bash) to handle pipelines.
  // SIGTERM to bash doesn't kill child processes (du, sort, head, etc.),
  // leaving stdout pipes open and blocking readLimited indefinitely.
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    killProcessTree(proc.pid);
  }, timeoutMs);

  // Race readLimited with a hard deadline to prevent hanging even if
  // child processes somehow survive the process tree kill.
  const hardDeadline = timeoutMs + 5000;
  const deadlineTimers: ReturnType<typeof setTimeout>[] = [];
  const [stdout, stderr] = await Promise.all([
    Promise.race([
      readLimited(proc.stdout as ReadableStream<Uint8Array>, MAX_OUTPUT),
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

/**
 * Execute a command directly as the current user (no sandbox).
 *
 * Uses the same interface as runSandboxed — timeout, output limiting,
 * proper env — but without bwrap restrictions. The approval flow in
 * toolExecutor.ts is the safety gate.
 */
export async function runAsUser(
  command: string,
  opts: { cwd: string; timeout?: number; stdin?: string }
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

  // Kill the entire process tree on timeout (same fix as runSandboxed —
  // pipelines like `du | sort | head` survive a simple SIGTERM to bash).
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    killProcessTree(proc.pid);
  }, timeoutMs);

  const hardDeadline = timeoutMs + 5000;
  const deadlineTimers: ReturnType<typeof setTimeout>[] = [];
  const [stdout, stderr] = await Promise.all([
    Promise.race([
      readLimited(proc.stdout as ReadableStream<Uint8Array>, MAX_OUTPUT),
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

/**
 * Check if bubblewrap is available on the system.
 */
export async function isSandboxAvailable(): Promise<boolean> {
  try {
    const proc = Bun.spawn(["bwrap", "--version"], {
      stdout: "pipe",
      stderr: "pipe",
    });
    await proc.exited;
    return proc.exitCode === 0;
  } catch {
    return false;
  }
}
