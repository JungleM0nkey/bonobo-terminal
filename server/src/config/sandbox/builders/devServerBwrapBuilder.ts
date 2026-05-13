/**
 * bwrap args for the long-lived dev_server sandbox profile.
 *
 * Differences from exec_profile:
 *  - .env files are NOT masked (dev servers need them)
 *  - ~/.bun, ~/.npm, ~/.cache/pip rw-bound so installs reuse host cache
 *  - network namespace NOT unshared (loopback proxy must reach the child)
 *  - no wall-clock timeout (caller layers systemd-run cgroup caps instead)
 */
import { homedir } from "os";
import { join } from "path";

export interface DevServerBwrapOpts {
  cwd: string;
}

export function buildDevServerBwrap({ cwd }: DevServerBwrapOpts): string[] {
  const home = homedir();
  return [
    "--unshare-user",
    "--unshare-pid",
    "--unshare-ipc",
    "--unshare-uts",
    "--die-with-parent",
    "--cap-drop", "ALL",
    "--ro-bind", "/usr", "/usr",
    "--ro-bind", "/etc", "/etc",
    "--symlink", "usr/bin", "/bin",
    "--symlink", "usr/lib", "/lib",
    "--symlink", "usr/lib64", "/lib64",
    "--proc", "/proc",
    "--dev", "/dev",
    "--tmpfs", home,
    "--bind", cwd, cwd,
    "--bind", join(home, ".bun"), join(home, ".bun"),
    "--bind", join(home, ".npm"), join(home, ".npm"),
    "--bind", join(home, ".cache", "pip"), join(home, ".cache", "pip"),
    "--chdir", cwd,
    "--setenv", "HOME", home,
  ];
}
