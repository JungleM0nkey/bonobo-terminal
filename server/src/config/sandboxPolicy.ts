/**
 * Sandbox policy for the run_code tool.
 *
 * Pure configuration module — builds bubblewrap (bwrap) argument arrays,
 * validates input paths, resolves interpreter paths, and masks sensitive files.
 * Zero side effects on import.
 */

import { existsSync, realpathSync } from "fs";
import { basename, dirname, relative, join } from "path";
import { createLogger } from "../utils/logger.js";

const log = createLogger("sandbox");

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type Language = "python" | "bash" | "javascript" | "typescript";

const LANGUAGE_EXTENSIONS: Record<Language, string> = {
  python: ".py",
  bash: ".sh",
  javascript: ".js",
  typescript: ".ts",
};

export interface BwrapOpts {
  language: Language;
  scriptPath: string;
  scratchDir: string;
  inputs?: string[];
  cwd?: string;
  memoryLimitMb?: number;
}

export interface ValidatedPaths {
  valid: string[];
  invalid: Array<{ path: string; reason: string }>;
}

// ---------------------------------------------------------------------------
// Sensitive file patterns (masked with /dev/null in CWD mount)
// ---------------------------------------------------------------------------

/** Well-known sensitive filenames to mask in the CWD mount. */
export const SENSITIVE_PATTERNS = [
  ".env",
  ".env.local",
  ".env.production",
  ".env.development",
  ".env.staging",
  ".env.test",
  ".auth-token",
  "server/.auth-token",
  "credentials.json",
  ".credentials",
];

// ---------------------------------------------------------------------------
// Interpreter resolution (cached at startup)
// ---------------------------------------------------------------------------

let resolvedInterpreters: Record<Language, string | null> | null = null;

function whichSync(name: string): string | null {
  try {
    const result = Bun.spawnSync(["which", name]);
    if (result.exitCode === 0) {
      return result.stdout.toString().trim();
    }
  } catch { /* expected: binary not found */ }
  return null;
}

/**
 * Resolve interpreter paths for each supported language.
 * Results are cached — subsequent calls return the same object.
 */
export function resolveInterpreters(): Record<Language, string | null> {
  if (resolvedInterpreters) return resolvedInterpreters;

  resolvedInterpreters = {
    python: whichSync("python3") ?? whichSync("python"),
    bash: whichSync("bash"),
    javascript: whichSync("bun") ?? whichSync("node"),
    typescript: whichSync("bun"), // Bun runs TS natively; node cannot
  };

  for (const [lang, path] of Object.entries(resolvedInterpreters)) {
    if (path) {
      log.info(`Interpreter ${lang}: ${path}`);
    } else {
      log.warn(`Interpreter ${lang}: not found — language disabled`);
    }
  }

  return resolvedInterpreters;
}

/** Return languages that have a resolved interpreter. */
export function getAvailableLanguages(): Language[] {
  const interps = resolveInterpreters();
  return (Object.keys(interps) as Language[]).filter((l) => interps[l] !== null);
}

/** Get the file extension for a language. */
export function getExtension(language: Language): string {
  return LANGUAGE_EXTENSIONS[language];
}

// ---------------------------------------------------------------------------
// bwrap capability probe (cached)
// ---------------------------------------------------------------------------

let bwrapProbeResult: boolean | null = null;
let systemdRunAvailable: boolean | null = null;
// `--user` requires a working user manager (XDG_RUNTIME_DIR + DBUS session,
// typically lingering enabled). When true, the system-bus polkit gate is
// bypassed and no auth prompt is triggered.
let systemdRunUserMode: boolean | null = null;

/**
 * Probe whether `systemd-run --user --scope` works on this host.
 * Returns true only when the user manager is reachable AND can create
 * transient scopes — both conditions are required to bypass polkit.
 *
 * Failure modes (all return false, no prompt):
 *   - no XDG_RUNTIME_DIR / DBUS session       → exit 1, "No medium found"
 *   - lingering disabled and no active login  → exit 1
 *   - cgroup delegation off                   → exit non-zero with property error
 */
async function probeSystemdRunUserMode(): Promise<boolean> {
  try {
    const proc = Bun.spawn(
      ["systemd-run", "--user", "--scope", "--quiet", "-p", "MemoryMax=64M", "--", "/usr/bin/true"],
      { stdout: "ignore", stderr: "ignore", stdin: "ignore" },
    );
    return (await proc.exited) === 0;
  } catch {
    return false;
  }
}

/**
 * Test if bubblewrap can create namespaces on this system.
 * Runs a trivial `bwrap -- /bin/true` and checks exit code.
 */
export async function probeBwrap(): Promise<boolean> {
  if (bwrapProbeResult !== null) return bwrapProbeResult;

  try {
    // Use /usr/bin/true directly — some distros (e.g. Ubuntu 25.10) ship
    // /usr/bin/true as a symlink to /usr/bin/gnutrue, which can break a
    // /bin/true probe when --symlink + symlink chains interact.
    // Also mount /lib64 when present — glibc-based amd64 binaries need
    // the dynamic linker located there.
    const probeArgs = [
      "bwrap",
      "--ro-bind", "/usr", "/usr",
      "--ro-bind", "/lib", "/lib",
    ];
    if (existsSync("/lib64")) probeArgs.push("--ro-bind", "/lib64", "/lib64");
    probeArgs.push("--symlink", "usr/bin", "/bin", "--", "/usr/bin/true");

    const proc = Bun.spawn(probeArgs, { stdout: "ignore", stderr: "ignore" });
    const exitCode = await proc.exited;
    bwrapProbeResult = exitCode === 0;
  } catch { /* expected: bwrap binary missing or namespace denied */
    bwrapProbeResult = false;
  }

  // Probe systemd-run availability + preferred mode (user vs system).
  systemdRunAvailable = whichSync("systemd-run") !== null;
  systemdRunUserMode = systemdRunAvailable ? await probeSystemdRunUserMode() : false;

  if (!bwrapProbeResult) {
    log.warn(
      "bubblewrap probe failed — run_code tool disabled. " +
      "Check kernel.unprivileged_userns_clone=1 or container security policy.",
    );
  } else {
    const mode = !systemdRunAvailable
      ? "no"
      : systemdRunUserMode
        ? "user"
        : "skipped (no user manager — cgroup limits disabled)";
    log.info(`Sandbox available (bwrap OK, systemd-run: ${mode})`);
  }

  return bwrapProbeResult;
}

/** Synchronous check after probe has run. */
export function isSandboxAvailable(): boolean {
  return bwrapProbeResult === true;
}

// ---------------------------------------------------------------------------
// Input path validation
// ---------------------------------------------------------------------------

/**
 * Validate input paths for mounting into the sandbox.
 * Each path is resolved via realpath() and checked against allowed roots.
 * Rejects symlinks that escape allowed directories.
 */
export function validateInputPaths(
  inputs: string[],
  allowedRoots: string[],
): ValidatedPaths {
  const valid: string[] = [];
  const invalid: ValidatedPaths["invalid"] = [];

  for (const inputPath of inputs) {
    if (!inputPath || typeof inputPath !== "string") {
      invalid.push({ path: String(inputPath), reason: "empty or invalid path" });
      continue;
    }

    if (!existsSync(inputPath)) {
      invalid.push({ path: inputPath, reason: "file does not exist" });
      continue;
    }

    let resolved: string;
    try {
      resolved = realpathSync(inputPath);
    } catch { /* expected: broken symlink or permission denied */
      invalid.push({ path: inputPath, reason: "cannot resolve path (broken symlink?)" });
      continue;
    }

    const isAllowed = allowedRoots.some((root) => {
      const rel = relative(root, resolved);
      return !rel.startsWith("..") && !rel.startsWith("/");
    });

    if (!isAllowed) {
      invalid.push({
        path: inputPath,
        reason: `resolves to ${resolved} which is outside allowed directories`,
      });
      continue;
    }

    valid.push(resolved);
  }

  return { valid, invalid };
}

// ---------------------------------------------------------------------------
// bwrap argument builder
// ---------------------------------------------------------------------------

/**
 * Build the full bwrap argument array for a sandbox invocation.
 * CRITICAL: Sensitive file masks MUST come AFTER the CWD bind.
 * bwrap processes mounts sequentially — later mounts overlay earlier ones.
 */
export function buildBwrapArgs(opts: BwrapOpts): string[] {
  const interps = resolveInterpreters();
  const interpPath = interps[opts.language];
  if (!interpPath) {
    throw new Error(`No interpreter available for ${opts.language}`);
  }

  const args: string[] = [];

  // System mounts (read-only)
  args.push("--ro-bind", "/usr", "/usr");
  args.push("--ro-bind", "/lib", "/lib");
  if (existsSync("/lib64")) {
    args.push("--ro-bind", "/lib64", "/lib64");
  }
  args.push("--symlink", "usr/bin", "/bin");
  args.push("--proc", "/proc");
  args.push("--dev", "/dev");
  args.push("--tmpfs", "/tmp");

  // Bun runtime mount (needed for JS/TS)
  if (opts.language === "javascript" || opts.language === "typescript") {
    const bunDir = dirname(dirname(interpPath)); // ~/.bun/bin/bun → ~/.bun
    args.push("--ro-bind", bunDir, bunDir);
  }

  // Script mount
  args.push("--ro-bind", opts.scriptPath, `/sandbox/script${getExtension(opts.language)}`);

  // Output mount (writable)
  args.push("--bind", opts.scratchDir, "/output");

  // Input mounts (read-only) — detect duplicate basenames
  if (opts.inputs && opts.inputs.length > 0) {
    const usedNames = new Set<string>();
    for (const inputPath of opts.inputs) {
      let name = basename(inputPath);
      if (usedNames.has(name)) {
        // Suffix with index to avoid shadowing
        let i = 2;
        const ext = name.includes(".") ? name.slice(name.lastIndexOf(".")) : "";
        const stem = name.includes(".") ? name.slice(0, name.lastIndexOf(".")) : name;
        while (usedNames.has(`${stem}_${i}${ext}`)) i++;
        name = `${stem}_${i}${ext}`;
      }
      usedNames.add(name);
      args.push("--ro-bind", inputPath, `/input/${name}`);
    }
    args.push("--chdir", "/sandbox");
  } else if (opts.cwd) {
    // CWD fallback: mount project directory read-only at /workspace
    args.push("--ro-bind", opts.cwd, "/workspace");

    // Sensitive file masks — MUST come AFTER the CWD bind
    for (const pattern of SENSITIVE_PATTERNS) {
      const fullPath = join(opts.cwd, pattern);
      if (existsSync(fullPath)) {
        args.push("--ro-bind", "/dev/null", `/workspace/${pattern}`);
      }
    }

    args.push("--chdir", "/workspace");
  } else {
    args.push("--chdir", "/sandbox");
  }

  // Isolation flags
  args.push("--die-with-parent");
  args.push("--new-session");
  args.push("--cap-drop", "ALL");

  // Interpreter + script
  args.push("--");
  if (opts.language === "javascript" || opts.language === "typescript") {
    args.push(interpPath, "run", `/sandbox/script${getExtension(opts.language)}`);
  } else {
    args.push(interpPath, `/sandbox/script${getExtension(opts.language)}`);
  }

  return args;
}

/**
 * Common header for any systemd-run scope invocation.
 *
 * Uses `--user --scope` exclusively — on user-lingered sessions this talks
 * to the user manager and bypasses the system-bus polkit gate. Without a
 * usable user manager we return [] (skip cgroup limits, best-effort) rather
 * than fall back to system-mode `--scope`, which would polkit-prompt the
 * operator for every transient scope. The bwrap namespace sandbox always
 * applies regardless; cgroup limits are the only thing skipped here.
 *
 * Returns [] when systemd-run isn't installed OR when --user mode probe
 * failed — both cases collapse to "no cgroup limits" (best-effort).
 */
function systemdRunHeader(): string[] {
  if (!systemdRunAvailable || !systemdRunUserMode) return [];
  return ["systemd-run", "--user", "--scope", "--quiet"];
}

/**
 * Build systemd-run prefix for memory limiting (best-effort).
 * Returns empty array when systemd-run is not available.
 */
export function buildSystemdRunPrefix(memoryLimitMb: number): string[] {
  const header = systemdRunHeader();
  if (header.length === 0) return [];
  return [...header, "-p", `MemoryMax=${memoryLimitMb}M`];
}

// ---------------------------------------------------------------------------
// exec_profile — bwrap profile + cgroup limits for exec_command/exec_script
// ---------------------------------------------------------------------------

/**
 * Default cgroup limits applied to commands routed through `runShell` /
 * `runAsUserSandboxed`. MemoryHigh triggers reclaim, not OOM-kill, so a
 * legitimate `bun install` won't be hard-killed at the boundary.
 *
 * CPUQuota=200% allows 2 cores; TasksMax=256 prevents fork bombs while
 * tolerating typical tool subprocesses (git+ssh+gpg, npm worker pools).
 */
export const EXEC_PROFILE_DEFAULTS = {
  memoryHighMb: 1024,
  cpuQuotaPct: 200,
  tasksMax: 256,
} as const;

/**
 * Allowlisted paths under $HOME exposed read-only to the sandbox.
 * Everything else under $HOME is invisible (tmpfs HOME). This is an
 * allowlist (not a blocklist) so credential paths are blocked by absence
 * — adding a new ~/.foo-credentials file does not require updating any
 * mask list to be safe.
 */
export const EXEC_HOME_ALLOWLIST = [
  ".gitconfig",
  ".bun",
  ".config/bun",
] as const;

export interface ExecProfileLimits {
  memoryHighMb: number;
  cpuQuotaPct: number;
  tasksMax: number;
}

/**
 * Build systemd-run prefix for the exec_profile cgroup scope.
 * Generalises buildSystemdRunPrefix with CPU quota, task count, and a
 * soft memory ceiling instead of a hard kill.
 *
 * Returns empty array when systemd-run is not available — the bwrap
 * sandbox still applies; only the cgroup ceiling is best-effort.
 */
export function buildSystemdRunPrefixExec(limits: ExecProfileLimits = EXEC_PROFILE_DEFAULTS): string[] {
  const header = systemdRunHeader();
  if (header.length === 0) return [];
  return [
    ...header,
    "-p", `MemoryHigh=${limits.memoryHighMb}M`,
    "-p", `CPUQuota=${limits.cpuQuotaPct}%`,
    "-p", `TasksMax=${limits.tasksMax}`,
  ];
}

export interface ExecBwrapOpts {
  /** Project working directory — rw-bound at the same path inside the sandbox. */
  cwd: string;
  /** Network access. Default true (most exec_command/script invocations need git/curl/apt). */
  network?: boolean;
  /** Override $HOME used for allowlist resolution. Defaults to process.env.HOME. */
  home?: string;
}

/**
 * Build the bwrap argument array for the exec_profile sandbox used by
 * `exec_command`, `exec_script`, and the projects script-runner.
 *
 * Mount strategy (allowlist, not blocklist):
 *  - $HOME is a fresh tmpfs — every dotfile is invisible by default.
 *  - cwd is rw-bound at its real path so tools that resolve paths see the truth.
 *  - Three explicit ro-binds: $HOME/.gitconfig, $HOME/.bun, $HOME/.config/bun
 *    so git, bun, and node tools work without leaking creds or other state.
 *  - In-cwd .env files and .auth-token are masked AFTER the cwd bind (load-bearing order).
 *
 * **CRITICAL ORDERING:** bwrap processes mounts sequentially. Late mounts
 * overlay earlier ones. The cwd bind must come AFTER the tmpfs $HOME (when
 * cwd is under HOME), and sensitive masks must come AFTER both binds.
 *
 * Isolation:
 *  - --unshare-user/pid/ipc/uts always.
 *  - --unshare-net only when `network: false`.
 *  - --cap-drop ALL (incompatible with sudo — caller must route sudo via runAsUser).
 *  - --die-with-parent so the sandbox cannot outlive the bonobo-terminal process.
 */
export function buildExecBwrapArgs(opts: ExecBwrapOpts): string[] {
  const home = opts.home ?? process.env.HOME ?? "";
  const network = opts.network ?? true;

  const args: string[] = [];

  // System mounts (read-only)
  args.push("--ro-bind", "/usr", "/usr");
  args.push("--ro-bind", "/lib", "/lib");
  if (existsSync("/lib64")) {
    args.push("--ro-bind", "/lib64", "/lib64");
  }
  args.push("--ro-bind", "/etc", "/etc");
  args.push("--symlink", "usr/bin", "/bin");
  args.push("--proc", "/proc");
  args.push("--dev", "/dev");
  args.push("--tmpfs", "/tmp");

  // tmpfs $HOME — every dotfile invisible by default
  if (home) {
    args.push("--tmpfs", home);
  }

  // Allowlisted home paths (ro overlays on top of tmpfs HOME)
  if (home) {
    for (const rel of EXEC_HOME_ALLOWLIST) {
      const full = join(home, rel);
      if (existsSync(full)) {
        args.push("--ro-bind", full, full);
      }
    }
  }

  // cwd rw-bind at real path — overlays HOME's tmpfs view of cwd back to writable
  // when cwd is under HOME. When cwd is outside HOME, this is a standalone bind.
  args.push("--bind", opts.cwd, opts.cwd);

  // Mask in-cwd sensitive files AFTER cwd bind (existing pattern from buildBwrapArgs)
  for (const pattern of SENSITIVE_PATTERNS) {
    const fullPath = join(opts.cwd, pattern);
    if (existsSync(fullPath)) {
      args.push("--ro-bind", "/dev/null", fullPath);
    }
  }

  args.push("--chdir", opts.cwd);

  // Isolation flags
  args.push("--unshare-user");
  args.push("--unshare-pid");
  args.push("--unshare-ipc");
  args.push("--unshare-uts");
  if (!network) {
    args.push("--unshare-net");
  }
  args.push("--die-with-parent");
  args.push("--new-session");
  args.push("--cap-drop", "ALL");

  return args;
}

// ---------------------------------------------------------------------------
// Resource limit clamping
// ---------------------------------------------------------------------------

export interface ClampedLimits {
  timeout_s: number;
  max_output: number;
  memory_mb: number;
}

export function clampLimits(opts: {
  timeout_s?: number;
  max_output?: number;
}): ClampedLimits {
  const timeout_s = Math.max(1, Math.min(300, opts.timeout_s ?? 60));
  const max_output = Math.max(1000, Math.min(100_000, opts.max_output ?? 20_000));
  return { timeout_s, max_output, memory_mb: 256 };
}
