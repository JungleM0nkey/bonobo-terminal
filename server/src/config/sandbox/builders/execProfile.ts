/**
 * bwrap argument builder for the exec_profile sandbox used by
 * `exec_command`, `exec_script`, and the projects script-runner.
 *
 * Mount strategy (allowlist, not blocklist):
 *  - $HOME is a fresh tmpfs — every dotfile is invisible by default.
 *  - cwd is rw-bound at its real path so tools that resolve paths see the truth.
 *  - Three explicit ro-binds: $HOME/.gitconfig, $HOME/.bun, $HOME/.config/bun
 *    so git, bun, and node tools work without leaking creds or other state.
 *  - In-cwd .env files and .auth-token are masked AFTER the cwd bind.
 *
 * The "masks AFTER cwd bind" / "cwd bind AFTER tmpfs HOME" invariants are
 * enforced by `BwrapArgsBuilder.build()`'s canonical section order rather
 * than by call order. The caller cannot accidentally emit them in the wrong
 * order.
 *
 * Isolation:
 *  - --unshare-user/pid/ipc/uts always.
 *  - --unshare-net only when `network: false`.
 *  - --cap-drop ALL (incompatible with sudo — caller must route sudo via runAsUser).
 *  - --die-with-parent so the sandbox cannot outlive the bonobo-terminal process.
 */

import {
  EXEC_HOME_ALLOWLIST,
  SENSITIVE_PATTERNS,
  type ExecBwrapOpts,
} from "../types.js";
import { BwrapArgsBuilder } from "./bwrapArgsBuilder.js";

export function buildExecBwrapArgs(opts: ExecBwrapOpts): string[] {
  const home = opts.home ?? process.env.HOME ?? "";
  const network = opts.network ?? true;

  return new BwrapArgsBuilder()
    .withSystem({ includeEtc: true })
    .withRuntime()
    .withTmpfsHome(home)
    .withHomeAllowlist(home, EXEC_HOME_ALLOWLIST)
    .withCwdBind({ cwd: opts.cwd, dest: opts.cwd, mode: "rw" })
    .withSensitiveMasks({ cwd: opts.cwd, destDir: opts.cwd, patterns: SENSITIVE_PATTERNS })
    .withChdir(opts.cwd)
    .withIsolation({
      unshare: network
        ? ["user", "pid", "ipc", "uts"]
        : ["user", "pid", "ipc", "uts", "net"],
    })
    .build();
}
