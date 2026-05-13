/**
 * Builder pattern for bwrap argument arrays.
 *
 * The previous builders relied on load-bearing comments ("masks MUST come
 * AFTER cwd bind") to enforce mount ordering — bwrap processes mounts
 * sequentially, so a later mount overlays an earlier one. Get the order
 * wrong and a sensitive-file mask is silently overwritten by a later cwd
 * bind, exposing the file.
 *
 * `BwrapArgsBuilder` makes that ordering an invariant of the TYPE, not a
 * comment. Each `withX()` populates a named slot; `build()` always emits
 * slots in canonical order, regardless of the order `with*` was called.
 *
 *   builder
 *     .withSensitiveMasks(...)   // safe — slot order is fixed
 *     .withCwdBind(...)          // even when called first, masks emit later
 *
 * Calling the same `withX()` twice replaces the slot (idempotent setter).
 * Slots that aren't set emit nothing.
 *
 * Sections (canonical order):
 *   1. system          — read-only system binds + /bin symlink
 *   2. runtime         — /proc, /dev, /tmpfs /tmp
 *   3. bunRuntime      — optional ~/.bun ro-bind for JS/TS scripts
 *   4. tmpfsHome       — tmpfs $HOME (exec_profile)
 *   5. homeAllowlist   — ro-bind for each existing allowlisted dotfile/dir
 *   6. scriptMount     — script ro-bind into chroot (run_code)
 *   7. outputMount     — scratch dir rw-bind (run_code)
 *   8. inputMounts     — input file ro-binds (run_code)
 *   9. cwdBind         — cwd bind (ro or rw) — MUST precede sensitiveMasks
 *  10. sensitiveMasks  — /dev/null overlays on in-cwd secret files
 *  11. chdir           — --chdir <path>
 *  12. isolation       — --unshare-*, --die-with-parent, --new-session, --cap-drop ALL
 *  13. command         — `--` separator + interpreter + args
 */

import { existsSync } from "fs";
import {
  systemReadonlyBinds,
  systemRuntimeMounts,
  sensitiveMaskArgs,
  baseIsolationArgs,
  type SystemReadonlyOptions,
  type BaseIsolationOptions,
} from "../bwrapCommon.js";
import { basename, join } from "path";

type Section =
  | "system"
  | "runtime"
  | "bunRuntime"
  | "tmpfsHome"
  | "homeAllowlist"
  | "scriptMount"
  | "outputMount"
  | "inputMounts"
  | "cwdBind"
  | "sensitiveMasks"
  | "chdir"
  | "isolation"
  | "command";

const SECTION_ORDER: readonly Section[] = [
  "system",
  "runtime",
  "bunRuntime",
  "tmpfsHome",
  "homeAllowlist",
  "scriptMount",
  "outputMount",
  "inputMounts",
  "cwdBind",
  "sensitiveMasks",
  "chdir",
  "isolation",
  "command",
];

export class BwrapArgsBuilder {
  private slots: Partial<Record<Section, string[]>> = {};

  withSystem(opts?: SystemReadonlyOptions): this {
    this.slots.system = systemReadonlyBinds(opts);
    return this;
  }

  withRuntime(): this {
    this.slots.runtime = systemRuntimeMounts();
    return this;
  }

  /** Bind the Bun installation directory read-only (JS/TS scripts only). */
  withBunRuntime(bunDir: string): this {
    this.slots.bunRuntime = ["--ro-bind", bunDir, bunDir];
    return this;
  }

  /** Replace $HOME with a fresh tmpfs (exec_profile). */
  withTmpfsHome(home: string): this {
    this.slots.tmpfsHome = home ? ["--tmpfs", home] : [];
    return this;
  }

  /** ro-bind each existing allowlisted path under $HOME back into the sandbox. */
  withHomeAllowlist(home: string, allowlist: readonly string[]): this {
    const args: string[] = [];
    if (home) {
      for (const rel of allowlist) {
        const full = join(home, rel);
        if (existsSync(full)) {
          args.push("--ro-bind", full, full);
        }
      }
    }
    this.slots.homeAllowlist = args;
    return this;
  }

  withScriptMount(scriptPath: string, sandboxPath: string): this {
    this.slots.scriptMount = ["--ro-bind", scriptPath, sandboxPath];
    return this;
  }

  withOutputMount(scratchDir: string, sandboxPath: string): this {
    this.slots.outputMount = ["--bind", scratchDir, sandboxPath];
    return this;
  }

  /**
   * Mount inputs into `<destBase>/<basename>`. On duplicate basenames the
   * suffix `_2`, `_3`, ... is appended (preserving extension if any) to
   * prevent shadowing.
   */
  withInputMounts(inputs: readonly string[], destBase: string): this {
    const args: string[] = [];
    const usedNames = new Set<string>();
    for (const inputPath of inputs) {
      let name = basename(inputPath);
      if (usedNames.has(name)) {
        let i = 2;
        const ext = name.includes(".") ? name.slice(name.lastIndexOf(".")) : "";
        const stem = name.includes(".") ? name.slice(0, name.lastIndexOf(".")) : name;
        while (usedNames.has(`${stem}_${i}${ext}`)) i++;
        name = `${stem}_${i}${ext}`;
      }
      usedNames.add(name);
      args.push("--ro-bind", inputPath, `${destBase}/${name}`);
    }
    this.slots.inputMounts = args;
    return this;
  }

  withCwdBind(opts: { cwd: string; dest: string; mode: "ro" | "rw" }): this {
    const flag = opts.mode === "ro" ? "--ro-bind" : "--bind";
    this.slots.cwdBind = [flag, opts.cwd, opts.dest];
    return this;
  }

  /**
   * Emit `--ro-bind /dev/null` overlays for sensitive files that exist in
   * `cwd`. Always lands in the canonical slot AFTER `cwdBind` regardless of
   * call order — the load-bearing ordering is enforced by `build()`, not
   * by the caller.
   */
  withSensitiveMasks(opts: { cwd: string; destDir: string; patterns: readonly string[] }): this {
    this.slots.sensitiveMasks = sensitiveMaskArgs(opts.cwd, opts.destDir, opts.patterns);
    return this;
  }

  withChdir(path: string): this {
    this.slots.chdir = ["--chdir", path];
    return this;
  }

  withIsolation(opts?: BaseIsolationOptions): this {
    this.slots.isolation = baseIsolationArgs(opts);
    return this;
  }

  /**
   * Append `--`, the interpreter path, and any extra args. Use for run_code
   * where the bwrap invocation includes the command; exec_profile leaves
   * this slot empty because the caller appends the command separately.
   */
  withCommand(interpPath: string, extraArgs: readonly string[] = []): this {
    this.slots.command = ["--", interpPath, ...extraArgs];
    return this;
  }

  build(): string[] {
    const out: string[] = [];
    for (const section of SECTION_ORDER) {
      const slot = this.slots[section];
      if (slot && slot.length > 0) out.push(...slot);
    }
    return out;
  }
}
