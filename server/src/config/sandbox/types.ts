/**
 * Shared types and constants for the sandbox policy modules.
 *
 * No runtime side effects. Importing this file does not spawn processes or
 * read the filesystem.
 */

export type Language = "python" | "bash" | "javascript" | "typescript";

export const LANGUAGE_EXTENSIONS: Record<Language, string> = {
  python: ".py",
  bash: ".sh",
  javascript: ".js",
  typescript: ".ts",
};

// ---------------------------------------------------------------------------
// run_code bwrap options
// ---------------------------------------------------------------------------

export interface BwrapOpts {
  language: Language;
  scriptPath: string;
  scratchDir: string;
  inputs?: string[];
  cwd?: string;
  // The cgroup memory cap for run_code is enforced via systemd-run on the
  // launcher (see SandboxBackendOpts.memoryLimitMb and buildSystemdRunPrefix),
  // not via a bwrap flag — so no field belongs here.
}

// ---------------------------------------------------------------------------
// exec_profile bwrap options + cgroup limits
// ---------------------------------------------------------------------------

export interface ExecBwrapOpts {
  /** Project working directory — rw-bound at the same path inside the sandbox. */
  cwd: string;
  /** Network access. Default true (most exec_command/script invocations need git/curl/apt). */
  network?: boolean;
  /** Override $HOME used for allowlist resolution. Defaults to process.env.HOME. */
  home?: string;
}

export interface ExecProfileLimits {
  memoryHighMb: number;
  cpuQuotaPct: number;
  tasksMax: number;
}

/**
 * Default cgroup limits applied to commands routed through `runShell` /
 * `runAsUserSandboxed`. MemoryHigh triggers reclaim, not OOM-kill, so a
 * legitimate `bun install` won't be hard-killed at the boundary.
 *
 * CPUQuota=200% allows 2 cores; TasksMax=256 prevents fork bombs while
 * tolerating typical tool subprocesses (git+ssh+gpg, npm worker pools).
 */
export const EXEC_PROFILE_DEFAULTS: ExecProfileLimits = {
  memoryHighMb: 1024,
  cpuQuotaPct: 200,
  tasksMax: 256,
};

/**
 * Default cgroup limits applied to project dev-server runners (the
 * `dev_server` sandbox profile). Looser than `EXEC_PROFILE_DEFAULTS`
 * because dev servers fork heavily — node workers, python multiprocess,
 * webpack/vite, bundlers — so a 256-task cap and 2-core CPU quota would
 * starve real workloads.
 *
 * Wrapped via `systemd-run --user --scope`; emitted as `-p MemoryHigh=4096M
 * -p CPUQuota=400% -p TasksMax=2048`. Reuses the same `ExecProfileLimits`
 * shape so `buildSystemdRunPrefixExec` can consume it interchangeably.
 */
export const DEV_SERVER_DEFAULTS: ExecProfileLimits = {
  memoryHighMb: 4096,
  cpuQuotaPct: 400,
  tasksMax: 2048,
};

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

// ---------------------------------------------------------------------------
// Path validation
// ---------------------------------------------------------------------------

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
