/**
 * Shared bwrap argument builders for the run_code and exec_profile sandboxes.
 *
 * The two profiles previously duplicated ~40% of their bodies — system mounts,
 * sensitive-file masking, and isolation flags. This module is the single source
 * of truth; both `buildBwrapArgs` (run_code) and `buildExecBwrapArgs` (exec)
 * compose from these helpers.
 *
 * Pure functions. Zero side effects on import. The only filesystem touch is
 * `existsSync()` to gate optional mounts — same as before, just centralised.
 */

import { existsSync } from "fs";
import { join } from "path";

// ---------------------------------------------------------------------------
// System mount helpers
// ---------------------------------------------------------------------------

export interface SystemReadonlyOptions {
  /** Mount /etc read-only. Required by exec_profile so curl/git see resolv.conf
   *  and ca-certificates; run_code keeps /etc out to minimise leak surface. */
  includeEtc?: boolean;
}

/**
 * Read-only system binds + the /bin → usr/bin symlink.
 * Used by run_code, exec_profile, and the bwrap capability probe.
 *
 * /lib64 is conditional — Alpine/NixOS only use /usr/lib for glibc.
 */
export function systemReadonlyBinds(opts: SystemReadonlyOptions = {}): string[] {
  const args: string[] = [];
  args.push("--ro-bind", "/usr", "/usr");
  args.push("--ro-bind", "/lib", "/lib");
  if (existsSync("/lib64")) {
    args.push("--ro-bind", "/lib64", "/lib64");
  }
  if (opts.includeEtc) {
    args.push("--ro-bind", "/etc", "/etc");
  }
  args.push("--symlink", "usr/bin", "/bin");
  return args;
}

/**
 * Runtime pseudo-filesystems: /proc, /dev, /tmp.
 * Probe omits these — it doesn't run code that needs them.
 */
export function systemRuntimeMounts(): string[] {
  return ["--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp"];
}

// ---------------------------------------------------------------------------
// Sensitive file masking
// ---------------------------------------------------------------------------

/**
 * For each pattern in `patterns` that exists under `cwd`, emit a
 * `--ro-bind /dev/null <destDir>/<pattern>` overlay.
 *
 * CRITICAL: caller MUST emit these args AFTER the cwd bind. bwrap processes
 * mounts sequentially — a mask emitted before the bind would be overwritten.
 *
 * `destDir` differs between profiles:
 *  - run_code uses "/workspace" (cwd is ro-bound at /workspace inside the chroot)
 *  - exec_profile uses the real cwd (cwd is rw-bound at its actual path)
 */
export function sensitiveMaskArgs(
  cwd: string,
  destDir: string,
  patterns: readonly string[],
): string[] {
  const args: string[] = [];
  for (const pattern of patterns) {
    const fullPath = join(cwd, pattern);
    if (existsSync(fullPath)) {
      args.push("--ro-bind", "/dev/null", `${destDir}/${pattern}`);
    }
  }
  return args;
}

// ---------------------------------------------------------------------------
// Isolation flags
// ---------------------------------------------------------------------------

export type UnshareNamespace = "user" | "pid" | "ipc" | "uts" | "net" | "cgroup";

export interface BaseIsolationOptions {
  /** Namespaces to unshare. Order is stable: emitted in array order. */
  unshare?: readonly UnshareNamespace[];
}

/**
 * The tail of any bwrap invocation: optional `--unshare-*` flags followed by
 * the universal trio (`--die-with-parent`, `--new-session`, `--cap-drop ALL`).
 *
 * run_code passes no `unshare` (chroot+cap-drop is sufficient for untrusted
 * code in a fresh tmpdir); exec_profile unshares user/pid/ipc/uts and
 * optionally net.
 */
export function baseIsolationArgs(opts: BaseIsolationOptions = {}): string[] {
  const args: string[] = [];
  for (const ns of opts.unshare ?? []) {
    args.push(`--unshare-${ns}`);
  }
  args.push("--die-with-parent");
  args.push("--new-session");
  args.push("--cap-drop", "ALL");
  return args;
}
